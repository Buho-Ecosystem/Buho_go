/**
 * A retried payment never goes out twice (#552): the real ledger
 * (stores/openSends), the real flow (services/trackedSend) and the real
 * lookups (services/openSendLookup), with stand-ins only for the wallets.
 *
 * The Spark stand-in behaves as the pinned SDK was measured to on regtest:
 * a payment's id is its key, the same key returns the first payment whatever
 * the request says, and a key it never saw pays.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadOpenSends, trackedSendsFor } from '../../stores/__tests__/openSendsHarness.js';
import { createTrackedSend, SEEN } from '../trackedSend.js';
import { createOpenSendLookup } from '../openSendLookup.js';
import { OPEN_SEND_WINDOW_MS, describeSend, newSendId, sendFingerprint, sendTargetOf } from '../../utils/openSends.js';
import { unconfirmedPayment, isUnconfirmedPayment, PAYMENT_FAILED } from '../../utils/paymentOutcome.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH = 'a'.repeat(64);

/** The Spark SDK as measured: one payment per key. */
function sparkWallet() {
  const payments = new Map();
  return {
    payments,
    // `drop` stands for the answer never arriving after the payment left.
    async send(key, amount, { drop = false, fail = false } = {}) {
      if (!payments.has(key)) payments.set(key, { id: key, amount, status: fail ? 'failed' : 'completed' });
      if (drop) throw unconfirmedPayment('no answer');
      const payment = payments.get(key);
      if (payment.status === 'failed') throw Object.assign(new Error('failed'), { code: PAYMENT_FAILED });
      return payment;
    },
    async sendStatusByKey(key) { return payments.get(key)?.status || null; },
  };
}

const toAnn = (over = {}) => describeSend({ payment: { lightningAddress: 'Ann@Example.com' }, walletId: 'w1', walletType: 'spark', amountSats: 1000, ...over });
/** A running app: a ledger over `storage`, and the tracked send wired to the real lookups. */
function app(storage, wallets, { now, review } = {}) {
  const ledger = loadOpenSends(storage);
  const walletStore = {
    ensureSparkConnected: async () => wallets.spark,
    ensureLNBitsConnected: async () => wallets.lnbits,
    ensureLndConnected: async () => wallets.lnd,
    nwcConnection: async () => wallets.nwc,
  };
  return { ledger, ...createTrackedSend({ ledger, review, lookup: createOpenSendLookup(walletStore, { waitMs: 200, now }) }) };
}

test('the payment is written down before the wallet is asked, under a key the wallet accepts', async () => {
  const storage = new Map();
  const { ledger, trackedSend } = app(storage, { spark: sparkWallet() });
  let seenInside = null;
  await trackedSend(toAnn(), async ({ key }) => {
    seenInside = { key, saved: JSON.parse(storage.get('buhoGO_open_sends_v1')).sends.map((s) => s.id), open: ledger.find(toAnn())?.id };
    return { id: key };
  });
  assert.match(seenInside.key, UUID);
  assert.deepEqual(seenInside.saved, [seenInside.key], 'saved before the wallet was asked');
  assert.equal(seenInside.open, seenInside.key);
  assert.equal(ledger.live.length, 0, 'the wallet answered: the record goes');
  // What is saved recognises the payment and nothing more.
  const record = loadOpenSends(new Map()).begin(toAnn());
  assert.deepEqual(Object.keys(record).sort(), ['amountSats', 'context', 'createdAt', 'expiresAt', 'fingerprint', 'id', 'payoutKey', 'paymentHash', 'state', 'target', 'walletId', 'walletType'].sort());
});

test('Spark: a retry after the app was closed mid-send reuses the key, and the wallet returns the first payment', async () => {
  const storage = new Map();
  const spark = sparkWallet();
  const first = app(storage, { spark });
  let firstKey;
  await assert.rejects(first.trackedSend(toAnn(), ({ key }) => { firstKey = key; return spark.send(key, 1000, { drop: true }); }), isUnconfirmedPayment);
  assert.equal(spark.payments.size, 1, 'the payment left');

  // A new launch: nothing in memory, only what was saved.
  const relaunched = app(storage, { spark });
  let secondKey;
  const result = await relaunched.trackedSend(toAnn(), ({ key }) => { secondKey = key; return spark.send(key, 1000); });
  assert.equal(secondKey, firstKey);
  assert.equal(result.id, firstKey, 'the first payment, not a second one');
  assert.equal(spark.payments.size, 1, 'paid once');
  assert.equal(relaunched.ledger.live.length, 0);
});

test('Spark: the same happens with no relaunch, when the answer simply never came', async () => {
  const spark = sparkWallet();
  const { trackedSend } = app(new Map(), { spark });
  const keys = [];
  await assert.rejects(trackedSend(toAnn(), ({ key }) => { keys.push(key); return spark.send(key, 1000, { drop: true }); }));
  await trackedSend(toAnn(), ({ key }) => { keys.push(key); return spark.send(key, 1000); });
  assert.equal(keys[0], keys[1]);
  assert.equal(spark.payments.size, 1);
});

test('a key is only ever reused for exactly the same payment', async () => {
  const spark = sparkWallet();
  const { trackedSend } = app(new Map(), { spark }, { review: async () => true });
  // A deliberately different payment is allowed only after confirmation and
  // a last check that the original is still unresolved.
  spark.sendStatusByKey = async () => null;
  const keyOf = async (send, options) => {
    let used;
    await trackedSend(send, ({ key }) => { used = key; return spark.send(key, send.amountSats, options); }).catch(() => {});
    assert.ok(used);
    return used;
  };
  const open = await keyOf(toAnn(), { drop: true });
  assert.ok(open);
  // The wallet would return the old payment for the old key: another amount, recipient, payout or wallet is another payment.
  assert.notEqual(await keyOf(toAnn({ amountSats: 2000 })), open);
  assert.notEqual(await keyOf(toAnn({ payment: { lightningAddress: 'bob@example.com' } })), open);
  assert.notEqual(await keyOf(toAnn({ payout: { code: 'KES', amount: 5000 } })), open);
  assert.notEqual(await keyOf(toAnn({ walletId: 'w2' })), open);
  // Written another way, it is still the same recipient.
  assert.equal(await keyOf(toAnn({ payment: { lightningAddress: ' ann@example.com ' } })), open);
});

test('a payment the wallet answered is closed: paying the same again on purpose is a new payment', async () => {
  const spark = sparkWallet();
  const { trackedSend } = app(new Map(), { spark });
  const a = await trackedSend(toAnn(), ({ key }) => spark.send(key, 1000));
  const b = await trackedSend(toAnn(), ({ key }) => spark.send(key, 1000));
  assert.notEqual(a.id, b.id);
  assert.equal(spark.payments.size, 2);
});

test('a refusal keeps the key on a wallet that knows keys, and closes the record on one that knows none', async () => {
  const spark = sparkWallet();
  const { ledger, trackedSend } = app(new Map(), { spark });
  const keys = [];
  await assert.rejects(trackedSend(toAnn(), async ({ key }) => { keys.push(key); throw new Error('Fee quote expired'); }));
  assert.deepEqual(ledger.live.map((record) => record.state), ['refused']);
  assert.equal(ledger.hasOpen('w1', 'send'), false, 'nothing that may have been made');
  // The same payment again: its one key, without asking the wallet about a payment that never was.
  await trackedSend(toAnn(), ({ key }) => { keys.push(key); return spark.send(key, 1000); });
  assert.equal(keys[0], keys[1]);
  assert.equal(ledger.live.length, 0);

  const lnbits = toAnn({ walletType: 'lnbits' });
  await assert.rejects(trackedSend(lnbits, async () => { throw new Error('Insufficient balance.'); }));
  assert.equal(ledger.find(lnbits), null, 'turned down by its server: the next try simply pays');
});

test('a replay that did not leave keeps an unconfirmed payment unconfirmed, under its one key', async () => {
  const spark = sparkWallet();
  const { ledger, trackedSend } = app(new Map(), { spark });
  const keys = [];
  await assert.rejects(trackedSend(toAnn(), async ({ key }) => { keys.push(key); throw unconfirmedPayment('no answer'); }), isUnconfirmedPayment);
  // The first try may still hold the balance: "nothing was sent" would only speak for this one.
  await assert.rejects(
    trackedSend(toAnn(), async ({ key }) => { keys.push(key); throw Object.assign(new Error('Failed to select leaves'), { code: 'PAYMENT_BALANCE_NOT_READY', neverSent: true }); }),
    (error) => isUnconfirmedPayment(error) && error.sendId === keys[0],
  );
  assert.equal(keys[0], keys[1]);
  assert.deepEqual(ledger.live.map((record) => record.state), ['unknown']);
});

test('only the wallet\'s own word makes an earlier try failed, and then the next try is a new payment', async () => {
  const spark = sparkWallet();
  const { ledger, trackedSend } = app(new Map(), { spark });
  // The first try reached the wallet and failed there; its answer never came.
  let firstKey;
  await assert.rejects(trackedSend(toAnn(), async ({ key }) => { firstKey = key; await spark.send(key, 1000, { fail: true }).catch(() => {}); throw unconfirmedPayment('no answer'); }));
  // The wallet says failed: the old key would only return that failure, so this try pays under a new one.
  const result = await trackedSend(toAnn(), ({ key }) => spark.send(key, 1000));
  assert.notEqual(result.id, firstKey);
  assert.equal(result.status, 'completed');
  // A failure the wallet answers with at once closes the record the same way.
  await assert.rejects(trackedSend(toAnn({ amountSats: 5 }), ({ key }) => spark.send(key, 5, { fail: true })), { code: PAYMENT_FAILED });
  assert.equal(ledger.live.length, 0);
});

test('a wallet without keys is asked how the earlier try ended: made ends this try, failed pays, anything else sends nothing', async () => {
  const send = toAnn({ walletType: 'lnbits' });
  for (const [status, expected] of [['completed', 'made'], ['failed', 'pays'], ['pending', 'held']]) {
    const storage = new Map();
    const lnbits = { outgoingPayment: async (hash) => { assert.equal(hash, HASH); return { status, preimage: 'p', fee: 2 }; } };
    const first = app(storage, { lnbits });
    await assert.rejects(first.trackedSend(send, async ({ key, noteInvoice }) => {
      assert.equal(key, null, 'no key for a wallet that knows none');
      noteInvoice({ paymentHash: HASH });
      throw unconfirmedPayment('no answer');
    }));
    const relaunched = app(storage, { lnbits });
    let paid = 0;
    const retry = relaunched.trackedSend(send, async () => { paid += 1; return { status: 'completed', paymentHash: 'new' }; });
    if (expected === 'made') {
      assert.deepEqual(await retry, { preimage: 'p', fee: 2, status: 'completed', paymentHash: HASH }, 'this try ends with the earlier payment');
      assert.equal(paid, 0);
      assert.equal(relaunched.ledger.live.length, 0);
    } else if (expected === 'pays') {
      assert.equal((await retry).paymentHash, 'new');
      assert.equal(paid, 1);
    } else {
      const error = await retry.then(() => null, (reason) => reason);
      assert.equal(isUnconfirmedPayment(error), true, 'unknown, never "failed"');
      assert.equal(error.paymentHash, HASH);
      assert.equal(paid, 0, 'paying now could pay twice');
      assert.equal(relaunched.ledger.live.length, 1, 'still open');
    }
  }
});

test('NWC: settled by proof or by the wallet\'s record; not found says nothing', async () => {
  const send = toAnn({ walletType: 'nwc' });
  const open = async (storage) => app(storage, {}).trackedSend(send, async ({ noteInvoice }) => { noteInvoice({ paymentHash: HASH }); throw unconfirmedPayment('no answer', { paymentHash: HASH }); }).catch(() => {});
  for (const [answer, paidNow, result] of [
    [async () => ({ state: 'settled', preimage: '' }), 0, { preimage: '', paymentHash: HASH }],
    [async () => { throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' }); }, 0, null],
    [async () => ({ state: 'failed' }), 1, { preimage: 'x' }],
  ]) {
    const storage = new Map();
    await open(storage);
    const { trackedSend } = app(storage, { nwc: { client: { lookupInvoice: answer } } });
    let paid = 0;
    const outcome = await trackedSend(send, async () => { paid += 1; return { preimage: 'x' }; }).then((value) => value, (error) => (isUnconfirmedPayment(error) ? null : Promise.reject(error)));
    assert.equal(paid, paidNow);
    assert.deepEqual(outcome, result);
  }
});

test('Arkade has nothing to be asked with: an open payment is never sent again while its record stands', async () => {
  const send = toAnn({ walletType: 'arkade', payment: { arkadeAddress: 'ark1abc' } });
  const { trackedSend } = app(new Map(), {});
  await trackedSend(send, async () => { throw unconfirmedPayment('no answer'); }).catch(() => {});
  let paid = 0;
  await assert.rejects(trackedSend(send, async () => { paid += 1; }), isUnconfirmedPayment);
  assert.equal(paid, 0);
});

test('only a refusal expires by time alone, including after relaunch', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const spark = sparkWallet();
  const { ledger, trackedSend } = app(new Map(), { spark });
  const drop = (send) => trackedSend(send, ({ key }) => spark.send(key, send.amountSats, { drop: true })).catch(() => {});
  await drop(toAnn());
  // An invoice that is good for a day keeps its record for the day.
  const invoice = describeSend({ payment: { invoice: 'LNBC1...' }, walletId: 'w1', walletType: 'spark', amountSats: 500, invoice: { paymentHash: HASH, expiresAt: (Date.now() + 24 * 3600_000) / 1000 } });
  assert.deepEqual([invoice.target.value, invoice.paymentHash], ['lnbc1...', HASH]);
  await drop(invoice);
  t.mock.timers.tick(OPEN_SEND_WINDOW_MS - 1);
  assert.equal(ledger.live.length, 2);
  t.mock.timers.tick(2);
  t.mock.timers.tick(24 * 3600_000);
  assert.deepEqual(ledger.live.map((record) => record.target.kind), ['address', 'invoice']);
  assert.equal(ledger.find(toAnn()).state, 'unknown');
  const refused = ledger.begin(toAnn({ walletId: 'refused' }));
  ledger.refuse(refused.id);
  t.mock.timers.tick(OPEN_SEND_WINDOW_MS);
  assert.equal(ledger.find(refused), null);
});

test('the quiet check closes what the wallet answers and never sends', async () => {
  const storage = new Map();
  const spark = sparkWallet();
  const first = app(storage, { spark });
  await first.trackedSend(toAnn(), ({ key }) => spark.send(key, 1000, { drop: true })).catch(() => {});
  await first.trackedSend(toAnn({ payment: { lightningAddress: 'bob@example.com' }, amountSats: 7 }), async () => { throw unconfirmedPayment('never reached the wallet'); }).catch(() => {});

  const relaunched = app(storage, { spark });
  const seen = [];
  await relaunched.settle((record, state) => seen.push([record.amountSats, state]));
  assert.deepEqual(seen, [[1000, SEEN.SETTLED]], 'found: told once, so the wallet\'s figures are read again');
  assert.deepEqual(relaunched.ledger.live.map((record) => record.amountSats), [7], 'not found is not failed: it stays');
  assert.equal(spark.payments.size, 1, 'nothing was sent');
});

test('a second hand-over of a payment that is still out is refused, not raced', async () => {
  const { trackedSend } = app(new Map(), { spark: sparkWallet() });
  let release;
  const out = trackedSend(toAnn(), () => new Promise((resolve) => { release = resolve; }));
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(trackedSend(toAnn(), async () => assert.fail('must not reach the wallet')), { code: 'PAYMENT_ALREADY_SENDING' });
  release({ id: 'done' });
  assert.deepEqual(await out, { id: 'done' });
});

test('lookups answer unknown for everything that is not the wallet\'s own word', async () => {
  const lookup = createOpenSendLookup({
    ensureSparkConnected: async () => ({ sendStatusByKey: async (key) => ({ done: 'completed', out: 'pending', bad: 'failed' })[key] || null }),
    ensureLNBitsConnected: async () => { throw new Error('offline'); },
    nwcConnection: async () => ({ client: {} }),
  }, { waitMs: 50 });
  const state = async (record) => (await lookup(record)).state;
  assert.equal(await state({ walletType: 'spark', id: 'done' }), SEEN.SETTLED);
  assert.equal(await state({ walletType: 'spark', id: 'out' }), SEEN.PENDING);
  assert.equal(await state({ walletType: 'spark', id: 'bad' }), SEEN.FAILED);
  assert.equal(await state({ walletType: 'spark', id: 'never-synced' }), SEEN.UNKNOWN, 'not in the storage is not "never sent"');
  assert.equal(await state({ walletType: 'lnbits', paymentHash: HASH }), SEEN.UNKNOWN, 'a wallet that cannot be reached');
  assert.equal(await state({ walletType: 'lnbits', paymentHash: null }), SEEN.UNKNOWN, 'nothing to ask with');
  assert.equal(await state({ walletType: 'nwc', paymentHash: HASH }), SEEN.UNKNOWN, 'a wallet that offers no lookup');
  assert.equal(await state({ walletType: 'arkade' }), SEEN.UNKNOWN);
  const slow = createOpenSendLookup({ ensureSparkConnected: () => new Promise(() => {}) }, { waitMs: 20 });
  assert.equal((await slow({ walletType: 'spark', id: 'x' })).state, SEEN.UNKNOWN, 'a lookup never holds a payment screen');
});

test('what names a payment, and the id it is written down under', () => {
  assert.deepEqual(sendTargetOf({ invoice: 'LNBC1X', lightningAddress: 'a@b.c' }), { kind: 'invoice', value: 'lnbc1x' });
  assert.deepEqual(sendTargetOf({ bitcoinAddress: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' }), { kind: 'bitcoin', value: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' }, 'a Bitcoin address keeps its capitals');
  assert.equal(sendTargetOf({}), null);
  assert.equal(describeSend({ payment: {}, walletId: 'w1', walletType: 'spark', amountSats: 1 }), null);
  assert.throws(() => describeSend({ payment: { lnurl: 'LNURL1' }, walletId: 'w1', amountSats: 1 }), /Unsupported wallet type/);
  assert.equal(sendFingerprint({ walletId: '', target: { kind: 'x', value: 'y' }, amountSats: 1 }), '');
  // Where the platform has no randomUUID, the id is still one the wallet takes.
  assert.match(newSendId({ getRandomValues: (bytes) => bytes.fill(7) }), UUID);
  // The wallet store's own entry pays untracked what names no recipient.
  let untracked;
  trackedSendsFor().trackedSend(null, (hand) => { untracked = hand.key; return Promise.resolve(); });
  assert.equal(untracked, null);
});

test('a node invoice found paid in the background answers a retry with that payment', async () => {
  const hash = 'ad'.repeat(32);
  const storage = new Map(), send = {...toAnn(), walletType:'lnd', target:{kind:'invoice', value:'lnbcrt1ann'}, paymentHash:hash};
  const proof = {status:'completed', paymentHash:hash, amount:send.amountSats};
  let posted = 0;
  let ledger = loadOpenSends(storage);
  let tracker = createTrackedSend({ledger, lookup: async () => ({state:SEEN.SETTLED, result:proof})});
  await assert.rejects(tracker.trackedSend(send, async hand => {
    hand.noteInvoice({paymentHash:hash}); posted++;
    throw unconfirmedPayment('timeout', {paymentHash:hash});
  }));
  await tracker.settle();
  ledger = loadOpenSends(storage);
  tracker = createTrackedSend({ledger, lookup: async () => ({state:SEEN.SETTLED, result:proof})});
  assert.deepEqual(await tracker.trackedSend(send, () => { posted++; }), proof);
  assert.equal(ledger.live.length,0);
  assert.equal(posted,1);
});

test('a new payment to an address never passes off an earlier one as its own: it stops once at the receipt', async () => {
  const storage = new Map(), send = {...toAnn(), walletType:'lnd'};
  const old = 'ad'.repeat(32), fresh = 'bc'.repeat(32);
  const lost = async () => {
    const ledger = loadOpenSends(storage);
    const tracker = createTrackedSend({ledger, lookup: async () => ({state:SEEN.SETTLED, result:{status:'completed', paymentHash:old}})});
    await assert.rejects(tracker.trackedSend(send, async hand => {
      // The invoice's own expiry is long; the reminder is not.
      hand.noteInvoice({paymentHash:old, expiresAt: Date.now() + 24 * 60 * 60 * 1000});
      throw unconfirmedPayment('timeout', {paymentHash:old});
    }));
    await tracker.settle();
    return { ledger, ...tracker };
  };
  const pay = async hand => { hand.noteInvoice({paymentHash:fresh}); return {status:'completed', paymentHash:fresh}; };

  const { ledger, trackedSend } = await lost();
  await assert.rejects(trackedSend(send, () => assert.fail('dispatched')), {code:'PAYMENT_REVIEW_CLOSED', neverSent:true});
  assert.equal(ledger.receipt(ledger.presentation.id).state, 'settled', 'the earlier payment is shown as paid');
  assert.equal((await trackedSend(send, pay)).paymentHash, fresh, 'the next try is a new payment');

  const rule = await lost();
  assert.equal((await rule.trackedSend({...send, context:'auto-transfer'}, pay)).paymentHash, fresh, 'a rule has nobody to tell');
  assert.equal(rule.ledger.presentation, null);

  const later = await lost();
  later.ledger.sends[0].createdAt -= 2 * 60 * 60 * 1000;
  assert.equal((await later.trackedSend(send, pay)).paymentHash, fresh, 'two hours later it is simply a new payment');
});

test('an unread ledger is read again before any wallet is asked, and only a node insists on it', async () => {
  const storage = new Map();
  const prior = loadOpenSends(storage).begin(toAnn());
  const ledger = loadOpenSends(storage);
  Object.assign(ledger, { sends: [], unreadable: true });
  const tracked = createTrackedSend({ledger, lookup: async () => ({state:SEEN.UNKNOWN})});
  await tracked.trackedSend(toAnn(), async hand => { assert.equal(hand.key, prior.id, 'the same payment keeps its key'); return {status:'completed'}; });

  // The phone offers no storage: only a payment that needs its record is held back.
  const blind = loadOpenSends(new Map());
  blind.restoreUnreadLedger = () => { throw Object.assign(new Error('PAYMENT_RECORD_UNAVAILABLE'), {neverSent:true}); };
  const { trackedSend } = createTrackedSend({ledger:blind, lookup: async () => ({state:SEEN.UNKNOWN})});
  assert.equal((await trackedSend(toAnn(), async () => ({status:'completed'}))).status, 'completed');
  await assert.rejects(trackedSend({...toAnn(), walletType:'lnd'}, () => assert.fail('dispatched')), /PAYMENT_RECORD_UNAVAILABLE/);
});

test('a node cannot dispatch after its durable ledger or invoice hash write fails', async () => {
  const send = {...toAnn(), walletType:'lnd'};
  for (const failAt of [1,2]) {
    const storage = new Map();
    let writes = 0, posts = 0;
    storage.set = function(key, value) {
      if (++writes === failAt) throw new Error('device storage unavailable');
      return Map.prototype.set.call(this,key,value);
    };
    const ledger = loadOpenSends(storage);
    const tracked = createTrackedSend({ledger,lookup:async () => ({state:SEEN.UNKNOWN})});
    await assert.rejects(tracked.trackedSend(send, async hand => {
      hand.noteInvoice({paymentHash:'aa'.repeat(32)}); posts++;
    }), /PAYMENT_RECORD_UNAVAILABLE/);
    assert.equal(posts,0);
  }
});

test('an unreadable saved ledger is set aside, never overwritten, and payments go on', async () => {
  const storage = new Map([['buhoGO_open_sends_v1', '{truncated']]);
  const ledger = loadOpenSends(storage);
  assert.equal(storage.get('buhoGO_open_sends_v1_unreadable'), '{truncated');
  const tracker = createTrackedSend({ledger,lookup:async () => ({state:SEEN.UNKNOWN})});
  let posted = 0;
  await tracker.trackedSend({...toAnn(), walletType:'lnd'}, async hand => {
    hand.noteInvoice({paymentHash: HASH}); posted++;
    return {status: 'completed', paymentHash: HASH};
  });
  assert.equal(posted, 1);
  assert.equal(storage.get('buhoGO_open_sends_v1_unreadable'), '{truncated');
});

test('a node payment settled in the background answers a repeat only within its window', async () => {
  const storage = new Map(), send = {...toAnn(), walletType:'lnd'};
  const proof = {status:'completed', paymentHash:HASH, amount:send.amountSats};
  const ledger = loadOpenSends(storage);
  const tracker = createTrackedSend({ledger, lookup: async () => ({state:SEEN.SETTLED, result:proof})});
  await assert.rejects(tracker.trackedSend(send, async hand => {
    hand.noteInvoice({paymentHash:HASH});
    throw unconfirmedPayment('timeout', {paymentHash:HASH});
  }));
  await tracker.settle();
  // Two days later the same amount to the same address is a new payment, and it is paid.
  ledger.sends[0].createdAt -= 2 * 24 * 60 * 60 * 1000;
  const fresh = 'bc'.repeat(32);
  let posted = 0;
  const result = await tracker.trackedSend(send, async hand => {
    hand.noteInvoice({paymentHash:fresh}); posted++;
    return {status:'completed', paymentHash:fresh};
  });
  assert.equal(posted, 1);
  assert.equal(result.paymentHash, fresh);
});


test('a node requires a trackable recipient and invoice hash before dispatch', async () => {
  const send = toAnn({walletType: 'lnd'});
  assert.throws(() => describeSend({...send, payment: {}}), {neverSent: true});
  const ledger = loadOpenSends();
  const tracker = createTrackedSend({ledger, lookup: async () => ({state: SEEN.UNKNOWN})});
  const fixed = {...send, target: {kind: 'invoice', value: 'lnbcrt1...'}, paymentHash: null};
  await assert.rejects(tracker.trackedSend(fixed, () => assert.fail('dispatched')), {neverSent: true});
  await assert.rejects(tracker.trackedSend(send, async hand => {
    hand.noteInvoice({paymentHash: null});
    assert.fail('dispatched');
  }), {neverSent: true});
  assert.equal(ledger.live.length, 0);
  for (const payment of [send, {...fixed, paymentHash: HASH}]) {
    const ledger = loadOpenSends();
    const tracker = createTrackedSend({ledger, lookup: async () => ({state: SEEN.UNKNOWN})});
    await assert.rejects(tracker.trackedSend(payment, async hand => {
      hand.noteInvoice({paymentHash: HASH});
      hand.noteInvoice(null);
      hand.noteInvoice({expiresAt: Date.now() + 1000});
      hand.noteInvoice({paymentHash: 'bb'.repeat(32)});
      assert.fail('dispatched');
    }), isUnconfirmedPayment);
    assert.equal(ledger.find(payment).paymentHash, HASH);
  }
});

test('a payment the wallet accepted but reports as pending stays written down until it settles', async () => {
  const storage = new Map();
  const { ledger, trackedSend } = app(storage, { spark: sparkWallet() });
  const send = describeSend({ payment: { invoice: 'lnbc1' }, walletId: 'w1', walletType: 'lnbits', amountSats: 1000, invoice: { paymentHash: HASH } });
  const result = await trackedSend(send, async () => ({ status: 'pending', paymentHash: HASH }));
  assert.equal(result.status, 'pending');
  const kept = ledger.find(send);
  assert.equal(kept?.paymentHash, HASH, 'a repeat of it is checked first, never paid blind');
  await trackedSend(describeSend({ payment: { invoice: 'lnbc2' }, walletId: 'w1', walletType: 'lnbits', amountSats: 1000 }), async () => ({ status: 'completed' }));
  assert.equal(ledger.find(describeSend({ payment: { invoice: 'lnbc2' }, walletId: 'w1', walletType: 'lnbits', amountSats: 1000 })), null, 'a settled answer closes its record');
});

test('a node that has not started a payment yet may still start it: a retry pays only once it had every chance', async () => {
  const { NODE_NOT_STARTED_AFTER_MS } = await import('../../utils/openSends.js');
  const send = toAnn({ walletType: 'lnd' });
  const storage = new Map();
  const lnd = { outgoingPayment: async (hash) => { assert.equal(hash, HASH); return { status: 'never_sent' }; } };
  const first = app(storage, { lnd });
  await assert.rejects(first.trackedSend(send, async ({ noteInvoice }) => {
    noteInvoice({ paymentHash: HASH });
    throw unconfirmedPayment('no answer');
  }));
  // Slow steps before the handover do not count: the wait starts when the app gave up on the answer.
  const gaveUpAt = first.ledger.live[0].unknownSince;
  let paid = 0;
  const pay = async () => { paid += 1; return { status: 'completed', paymentHash: 'new' }; };

  const soon = app(storage, { lnd }, { now: () => gaveUpAt + NODE_NOT_STARTED_AFTER_MS - 1 });
  const error = await soon.trackedSend(send, pay).then(() => null, (reason) => reason);
  assert.equal(isUnconfirmedPayment(error), true, 'still unknown: the first request may start on the node');
  assert.equal(paid, 0);

  const later = app(storage, { lnd }, { now: () => gaveUpAt + NODE_NOT_STARTED_AFTER_MS });
  assert.equal((await later.trackedSend(send, pay)).paymentHash, 'new');
  assert.equal(paid, 1);
});

test('a removed wallet takes its open payments with it: a node payment no one can ask about is not kept forever', async () => {
  const storage = new Map();
  const { ledger, trackedSend } = app(storage, { lnd: { outgoingPayment: async () => ({ status: 'pending' }) } });
  await assert.rejects(trackedSend(toAnn({ walletType: 'lnd' }), async ({ noteInvoice }) => {
    noteInvoice({ paymentHash: HASH });
    throw unconfirmedPayment('no answer');
  }));
  ledger.begin({ ...toAnn({ walletId: 'other' }), id: 'kept', fingerprint: 'other-fp', createdAt: Date.now(), state: 'sending' });
  const removed = ledger.live.find((record) => record.walletType === 'lnd').walletId;
  ledger.forget(removed);
  assert.deepEqual(loadOpenSends(storage).live.map((record) => record.walletId), ['other'], 'gone after a restart too; other wallets keep theirs');
});

test('a different attempt asks about the original across wallets, amounts, payouts and equivalent LNURLs', async () => {
  const { canonicalLnurl } = await import('../../utils/addressUtils.js');
  const link = canonicalLnurl('https://example.com/.well-known/lnurlp/ann');
  for (const walletType of ['spark', 'nwc', 'lnbits', 'arkade']) {
    const recipient = walletType === 'arkade' ? { arkadeAddress: 'ark1abc' } : { lightningAddress: 'Ann@example.com' };
    const storage = new Map();
    const first = app(storage, {});
    const original = toAnn({ walletType, payment: recipient });
    await assert.rejects(first.trackedSend(original, async () => { throw unconfirmedPayment('no reply'); }));
    const ledger = loadOpenSends(storage);
    const [prior] = ledger.live;
    const { trackedSend } = createTrackedSend({
      ledger, lookup: async () => ({ state: SEEN.UNKNOWN }),
      review: (item, send) => ledger.review(item, send),
    });
    let calls = 0;
    const pay = async () => { calls++; return { status: 'completed' }; };
    for (const delta of [{ amountSats: 1001 }, { walletId: 'other' }, { payout: { code: 'KES', amount: 40 } },
      ...(walletType === 'arkade' ? [] : [{ payment: { lnurl: link } }])]) {
      const draft = toAnn({ payment: recipient, walletType, ...delta });
      const attempt = trackedSend(draft, pay);
      assert.equal(ledger.presentation.id, prior.id);
      assert.equal(ledger.presentation.draft.amountSats, draft.amountSats);
      assert.equal(calls, 0);
      ledger.dismiss();
      await assert.rejects(attempt, { code: 'PAYMENT_REVIEW_CLOSED', neverSent: true });
    }
    await assert.rejects(trackedSend({ ...original, amountSats: 999, context: 'auto-transfer' }, pay), { neverSent: true });
    assert.equal(ledger.presentation, null);
    assert.equal(calls, 0);
    const approved = trackedSend({ ...original, amountSats: 1001 }, pay);
    ledger.dismiss(true);
    await approved;
    assert.equal(calls, 1);
    assert.deepEqual(ledger.live, [prior]);
  }
});

test('the last check stops an approved draft if the wallet has answered or a new handover intervened', async () => {
  for (const state of [SEEN.SETTLED, SEEN.FAILED, SEEN.UNKNOWN]) {
    const ledger = loadOpenSends();
    const prior = ledger.begin(toAnn());
    ledger.keep(prior.id);
    let paid = 0;
    const { trackedSend } = createTrackedSend({
      ledger, review: async () => true,
      lookup: async () => {
        if (state === SEEN.UNKNOWN) ledger.begin(toAnn({ walletId: 'w3' }));
        return { state };
      },
    });
    await assert.rejects(trackedSend(toAnn({ walletId: 'w2' }), async () => { paid++; }), { neverSent: true });
    assert.equal(paid, 0);
    assert.equal(ledger.receipt(prior.id).state, state);
  }
});

test('a saved pay link also protects its own advertised address, never an address on another host', async () => {
  for (const host of ['example.com', 'other.example']) {
    const { ledger, trackedSend } = app(new Map(), {});
    const link = toAnn({ payment: { lnurl: 'lnurlp://' + host + '/pay/8a', serviceMeta: { identifier: 'ann@example.com' } } });
    ledger.keep(ledger.begin(link).id);
    let paid = 0;
    const job = trackedSend(toAnn(), async () => { paid++; });
    if (host === 'example.com') await assert.rejects(job, { neverSent: true });
    else await job;
    assert.equal(paid, host === 'example.com' ? 0 : 1);
  }
});

test('links preserve path case and unrelated recipients at one service do not block one another', async () => {
  const { ledger, trackedSend } = app(new Map(), {});
  const link = name => toAnn({ payment: { lnurl: 'lnurlp://example.com/pay/' + name } });
  await assert.rejects(trackedSend(link('Mia'), async () => { throw unconfirmedPayment('offline'); }));
  let paid = 0;
  await trackedSend(link('mia'), async () => { paid++; });
  await trackedSend(toAnn(), async () => { paid++; });
  assert.equal(paid, 2);
  assert.equal(ledger.live.length, 1);
});

test('an interrupted handover survives relaunch and a simultaneous settlement is delivered once', async () => {
  const storage = new Map();
  const prior = loadOpenSends(storage).begin(toAnn());
  const ledger = loadOpenSends(storage);
  assert.equal(ledger.receipt(prior.id).state, 'unknown');
  // The wait for an answer starts at this launch and not again at the next one.
  assert.equal(JSON.parse(storage.get('buhoGO_open_sends_v1')).sends[0].unknownSince, ledger.receipt(prior.id).unknownSince);
  let updates = 0;
  const { settle } = createTrackedSend({
    ledger, lookup: async () => ({ state: SEEN.SETTLED }), onResolved: () => { updates++; },
  });
  await Promise.all([settle(), settle()]);
  assert.equal(updates, 1);
  assert.equal(ledger.receipt(prior.id).state, 'settled');
  assert.equal(loadOpenSends(storage).live.length, 0);
});
