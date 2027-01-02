import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReceiptLedger, receiptFromPayment, receiptDelivery, catchUpReceipts, CHECKPOINT_SLACK_S } from '../paymentReceipts.js';
import { nwcTransactionRow } from '../../utils/nwcWallet.js';
import { normalizeTx } from '../txNormalizer.js';
import { mapBreezPaymentToTx } from '../../utils/breezPayments.js';

function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
}

const T0 = 1_790_000_000; // unix s
function clock(start = T0) {
  let t = start * 1000;
  return { now: () => t, advance: (s) => { t += s * 1000; }, s: () => Math.floor(t / 1000) };
}
const receive = (id, amount, ts, status = 'completed') => ({ id, paymentType: 'receive', status, amount: BigInt(amount), fees: 0n, timestamp: ts });
const send = (id, amount, ts, status = 'completed') => ({ id, paymentType: 'send', status, amount: BigInt(amount), fees: 0n, timestamp: ts });

test('a receive overlapping a send is still detected, with its own amount', () => {
  // 1,000 + 200 - 300 = 900: the balance went down, a receipt still happened.
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('A', []);
  c.advance(10);
  assert.equal(ledger.ingest('A', send('s1', 300, c.s())), null);
  const r = ledger.ingest('A', receive('r1', 200, c.s()));
  assert.equal(r.amountSats, 200);
  assert.equal(r.walletId, 'A');
});

test('each wallet is detected independently of the other and of selection', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('Business', []); ledger.prime('Personal', []);
  c.advance(5);
  assert.ok(ledger.ingest('Business', receive('p', 50, c.s())));
  // The same payment id in another wallet is another wallet's receipt.
  assert.ok(ledger.ingest('Personal', receive('p', 70, c.s())));
  assert.equal(ledger.ingest('Business', receive('p', 50, c.s())), null);
});

test('event replay, catch-up and restart announce a payment at most once', () => {
  const c = clock();
  const storage = memory();
  let ledger = createReceiptLedger({ storage, now: c.now });
  ledger.prime('A', []);
  c.advance(30);
  const p = receive('r1', 1000, c.s());
  assert.ok(ledger.ingest('A', p, { origin: 'event' }));
  assert.equal(ledger.ingest('A', p, { origin: 'event' }), null, 'replayed event');
  assert.equal(ledger.ingest('A', p, { origin: 'catchup' }), null, 'history catch-up');
  ledger = createReceiptLedger({ storage, now: c.now }); // app restart
  assert.equal(ledger.ingest('A', p, { origin: 'catchup' }), null, 'after restart');
});

test('initial history is a silent baseline, never "you received your balance"', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  const history = [receive('old1', 5000, T0 - 86400), receive('old2', 25000, T0 - 3600)];
  ledger.prime('A', history);
  for (const p of history) assert.equal(ledger.ingest('A', p, { origin: 'catchup' }), null);
  // Older history paged in later is still old.
  assert.equal(ledger.ingest('A', receive('older', 1, T0 - 7 * 86400), { origin: 'catchup' }), null);
});

test('missed events are caught up from history, including one older than a later live event', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('A', []);
  ledger.markCaughtUp('A', c.s());
  c.advance(600); // app in background, stream dead
  const missedEarly = receive('m1', 100, c.s());
  c.advance(600);
  const live = receive('m2', 200, c.s());
  assert.ok(ledger.ingest('A', live, { origin: 'event' }));
  const caught = ledger.ingest('A', missedEarly, { origin: 'catchup' });
  assert.ok(caught, 'a later live event must not hide an earlier missed payment');
  assert.equal(caught.amountSats, 100);
  assert.equal(caught.origin, 'catchup');
});

test('outgoing, failed and pending payments are never completed receipts', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('A', []);
  c.advance(1);
  assert.equal(ledger.ingest('A', send('s', 10, c.s())), null);
  assert.equal(ledger.ingest('A', receive('f', 10, c.s(), 'failed')), null);
  assert.equal(ledger.ingest('A', receive('p', 10, c.s(), 'pending')), null);
  // The pending receive completing later is announced then, once.
  assert.ok(ledger.ingest('A', receive('p', 10, c.s(), 'completed')));
  assert.equal(ledger.ingest('A', receive('p', 10, c.s(), 'completed')), null);
  assert.equal(ledger.isDecided('A', send('s', 10, c.s())), true, 'settled sends count as decided activity');
  assert.equal(ledger.isSeen('A', 's'), false, 'and never as a decided receive of that id');
});

test('internal transfers between own wallets are recorded, not announced', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('B', []);
  c.advance(1);
  assert.equal(ledger.ingest('B', receive('t', 500, c.s()), { internal: true }), null);
  assert.equal(ledger.ingest('B', receive('t', 500, c.s())), null, 'and not re-announced later');
});

test('catch-up tolerates small clock skew but not old history', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('A', []);
  ledger.markCaughtUp('A', c.s());
  assert.ok(ledger.ingest('A', receive('skew', 1, c.s() - CHECKPOINT_SLACK_S + 5), { origin: 'catchup' }));
  assert.equal(ledger.ingest('A', receive('old', 1, c.s() - CHECKPOINT_SLACK_S - 60), { origin: 'catchup' }), null);
});

test('the seen set is bounded per wallet', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now, maxSeen: 5 });
  ledger.prime('A', []);
  for (let i = 0; i < 20; i++) ledger.ingest('A', receive(`r${i}`, 1, c.s()));
  assert.equal(ledger.isSeen('A', 'r19'), true);
  assert.equal(ledger.isSeen('A', 'r0'), false);
});

test('mapped history rows normalize to the received (net) amount', () => {
  const row = { id: 'x', type: 'receive', amount: 1005, fee: 5, status: 'completed', timestamp: T0 };
  assert.equal(receiptFromPayment(row).amountSats, 1000);
  assert.equal(receiptFromPayment(receive('y', 42, T0)).amountSats, 42);
});

test('NWC receipt credit and completed receive agree on the already-net amount with fee metadata', () => {
  const row = nwcTransactionRow({ payment_hash: 'nwc', type: 'incoming', amount: 2100, fees_paid: 5, state: 'settled', settled_at: T0 });
  assert.equal(receiptFromPayment(row).amountSats, 2100);
  assert.equal(normalizeTx(row, { walletType: 'nwc' }).recipientSats, 2100);
  assert.equal(receiptFromPayment(row).settlementKnown, true);
  const withoutSettlementTime = nwcTransactionRow({ payment_hash: 'old-invoice', type: 'incoming', amount: 2100, state: 'settled', created_at: T0 - 3600 });
  assert.equal(receiptFromPayment(withoutSettlementTime).settlementKnown, false);
});

test('delivery: settled while hidden is posted even after returning; on screen is not', () => {
  const receipt = { timestamp: T0 + 100 };
  assert.deepEqual(receiptDelivery(receipt, { hiddenNow: true }), { system: true });
  assert.deepEqual(receiptDelivery(receipt, { hiddenNow: false, hiddenIntervals: [[T0, T0 + 200]] }), { system: true });
  assert.deepEqual(receiptDelivery(receipt, { hiddenNow: false, hiddenIntervals: [[T0 + 300, null]] }), { system: false });
  assert.deepEqual(receiptDelivery(receipt, { hiddenNow: false, hiddenIntervals: [] }), { system: false });
});

test('token transfers are never announced as sats (#297 review)', () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('A', []);
  c.advance(1);
  assert.equal(ledger.ingest('A', { ...receive('tok', 5_000_000, c.s()), method: 'token' }), null);
  assert.equal(ledger.ingest('A', { ...receive('tok2', 5, c.s()), details: { type: 'token' } }), null);
});

test('a receive pending at baseline or before a restart is announced when it settles', () => {
  const c = clock();
  const storage = memory();
  let ledger = createReceiptLedger({ storage, now: c.now });
  const created = c.s();
  ledger.prime('A', [receive('slow', 700, created, 'pending')]);
  ledger.markCaughtUp('A', c.s());
  c.advance(3600); // settles an hour later, after a restart
  ledger = createReceiptLedger({ storage, now: c.now });
  assert.deepEqual(ledger.pendingIds('A'), ['slow']);
  ledger.markCaughtUp('A', c.s());
  const r = ledger.ingest('A', receive('slow', 700, created), { origin: 'catchup' });
  assert.ok(r, 'old creation time, but it was pending: still news');
  assert.equal(r.amountSats, 700);
  assert.deepEqual(ledger.pendingIds('A'), []);
});

// ---- catchUpReceipts: the one catch-up every wallet type uses ----------

/** A wallet's mapped history rows (LNbits, NWC, Arkade shape), newest first. */
const row = (id, sats, ts, extra = {}) => ({ id, type: 'receive', status: 'completed', amount: sats, fee: 0, timestamp: ts, ...extra });
const pager = (rows) => { const reads = []; return { reads, readPage: async (offset, limit) => { reads.push([offset, limit]); return rows.slice(offset, offset + limit); } }; };

test('catch-up: the first read only sets the baseline, later ones announce what is new', async () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  const delivered = [];
  const history = [row('old-1', 10, c.s() - 100), row('old-2', 20, c.s() - 200)];
  const { readPage } = pager(history);
  const first = await catchUpReceipts({ ledger, walletId: 'W', readPage, deliver: (r) => delivered.push(r), now: c.now });
  assert.deepEqual(first, { primed: true, announced: 0, unseen: 0 });
  assert.equal(delivered.length, 0, 'what was there before is not news');
  c.advance(30);
  history.unshift(row('new', 500, c.s()));
  const second = await catchUpReceipts({ ledger, walletId: 'W', readPage, deliver: (r) => delivered.push(r), now: c.now });
  assert.deepEqual([second.announced, second.unseen], [1, 1]);
  assert.equal(delivered[0].id, 'new');
  assert.equal(delivered[0].amountSats, 500);
  const third = await catchUpReceipts({ ledger, walletId: 'W', readPage, deliver: (r) => delivered.push(r), now: c.now });
  assert.equal(third.announced, 0, 'read again: nothing twice');
});

test('catch-up: pages back with offset and limit until the checkpoint is covered, bounded', async () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('W', []);
  c.advance(3600);
  const rows = Array.from({ length: 120 }, (_, i) => row(`p${i}`, 1, c.s() - i));
  const { readPage, reads } = pager(rows);
  const delivered = [];
  await catchUpReceipts({ ledger, walletId: 'W', readPage, deliver: (r) => delivered.push(r), now: c.now });
  assert.deepEqual(reads, [[0, 50], [50, 50], [100, 50]]);
  assert.equal(delivered.length, 120, 'nothing beyond the first page is lost');
  const capped = pager(Array.from({ length: 900 }, (_, i) => row(`q${i}`, 1, c.s())));
  await catchUpReceipts({ ledger, walletId: 'W2', readPage: capped.readPage, now: c.now }); // primes
  await catchUpReceipts({ ledger, walletId: 'W2', readPage: capped.readPage, maxPages: 3, now: c.now });
  assert.equal(capped.reads.length, 1 + 3, 'a baseline reads one page, a catch-up at most maxPages');
});

test('catch-up: a wallet removed mid-read decides nothing', async () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('W', []);
  c.advance(10);
  let current = true;
  const result = await catchUpReceipts({
    ledger, walletId: 'W', now: c.now,
    readPage: async () => { current = false; return [row('x', 1, c.s())]; },
    isCurrent: () => current,
    deliver: () => assert.fail('a removed wallet announces nothing'),
  });
  assert.equal(result, null);
  assert.equal(ledger.isSeen('W', 'x'), false);
});

test('catch-up: the user\'s own transfer is recorded, never announced', async () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('W', []);
  c.advance(10);
  const result = await catchUpReceipts({
    ledger, walletId: 'W', now: c.now,
    readPage: async () => [row('mine', 300, c.s(), { paymentHash: 'h1' })],
    isInternal: (p) => p.paymentHash === 'h1',
    deliver: () => assert.fail('an internal transfer is not money arriving'),
  });
  assert.equal(result.announced, 0);
  assert.equal(ledger.isSeen('W', 'mine'), true);
});

test('an invoice created long ago and paid now counts from when it was paid', async () => {
  // LNbits lists a payment by when its invoice was made; settled_at says when money arrived.
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('W', []);
  c.advance(7200);
  ledger.markCaughtUp('W', c.s() - 60); // the app read this wallet a minute ago
  const late = row('late', 40, c.s() - 7000, { settled_at: c.s() });
  assert.ok(ledger.ingest('W', late, { origin: 'catchup' }), 'paid just now: news');
  const replay = row('replay', 40, c.s() - 7000, { settled_at: c.s() - 7000 });
  assert.equal(ledger.ingest('W', replay, { origin: 'catchup' }), null, 'paid long before the checkpoint: history, not news');
});

test('a wallet paying its own invoice: the send does not hide the receipt under the same hash', async () => {
  // LNbits lists both halves of a self-payment under one payment hash.
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('W', []);
  c.advance(10);
  const result = await catchUpReceipts({
    ledger, walletId: 'W', now: c.now,
    readPage: async () => [row('h1', 21, c.s(), { type: 'send' }), row('h1', 21, c.s())],
  });
  assert.deepEqual([result.announced, result.unseen], [1, 2]);
  assert.equal(ledger.isSeen('W', 'h1'), true, 'the receipt is decided under its plain id');
  const again = await catchUpReceipts({ ledger, walletId: 'W', now: c.now, readPage: async () => [row('h1', 21, c.s(), { type: 'send' }), row('h1', 21, c.s())] });
  assert.deepEqual([again.announced, again.unseen], [0, 0], 'both halves stay decided');
});

test('sends saved before they had their own key are still decided after an upgrade', async () => {
  const c = clock();
  const storage = memory();
  // What an earlier version saved: the send under its plain id.
  storage.setItem('buhoGO_payment_receipts_v1', JSON.stringify({ W: { primedAt: c.s(), checkpoint: c.s(), seen: ['s-old'], pending: [] } }));
  const ledger = createReceiptLedger({ storage, now: c.now });
  c.advance(30);
  const result = await catchUpReceipts({ ledger, walletId: 'W', now: c.now, readPage: async () => [row('s-old', 5, c.s() - 40, { type: 'send' })] });
  assert.equal(result.unseen, 0, 'no missed activity, so no needless refresh after the upgrade');
});

test('an Arkade deposit seen first under its commitment id is not announced again under its lasting id', async () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('A', []);
  c.advance(60);
  const delivered = [];
  // The chain has not caught up: the SDK lists the boarded output as a batch receipt.
  await catchUpReceipts({ ledger, walletId: 'A', now: c.now, deliver: (r) => delivered.push(r.id),
    readPage: async () => [row('commit-1', 5000, c.s()), row('board-1', 5000, c.s() - 30, { status: 'pending' })] });
  c.advance(60);
  // Now it has: one deposit row, settled, that names the commitment as its earlier id.
  await catchUpReceipts({ ledger, walletId: 'A', now: c.now, deliver: (r) => delivered.push(r.id),
    readPage: async () => [row('board-1', 5000, c.s() - 90, { aliases: ['commit-1'] })] });
  assert.deepEqual(delivered, ['commit-1'], 'once');
  assert.equal(ledger.isSeen('A', 'board-1'), true, 'decided under its lasting id too');
});

test('a transfer note is only asked about for a payment that could be announced', async () => {
  const c = clock();
  const ledger = createReceiptLedger({ storage: memory(), now: c.now });
  ledger.prime('W', []);
  c.advance(10);
  const asked = [];
  const isInternal = (p) => { asked.push(p.id); return p.paymentHash === 'mine'; };
  // The transfer's invoice, still unpaid: no question, so the note stays.
  await catchUpReceipts({ ledger, walletId: 'W', now: c.now, isInternal,
    readPage: async () => [row('t1', 900, c.s(), { status: 'pending', paymentHash: 'mine' }), row('old', 1, c.s() - 5000, { type: 'send' })] });
  assert.deepEqual(asked, []);
  c.advance(10);
  const result = await catchUpReceipts({ ledger, walletId: 'W', now: c.now, isInternal,
    deliver: () => assert.fail('the user\'s own transfer is not announced'),
    readPage: async () => [row('t1', 900, c.s(), { paymentHash: 'mine' })] });
  assert.deepEqual(asked, ['t1']);
  assert.equal(result.announced, 0);
});

test('a payment the Receive sheet confirmed is never announced by a later read, also after a restart', async () => {
  const c = clock();
  const storage = memory();
  let ledger = createReceiptLedger({ storage, now: c.now });
  ledger.prime('W', []);
  c.advance(10);
  ledger.markSeen('W', 'h-sheet');
  ledger = createReceiptLedger({ storage, now: c.now }); // restarted
  c.advance(600);
  const result = await catchUpReceipts({ ledger, walletId: 'W', now: c.now,
    deliver: () => assert.fail('the sheet already said so'),
    readPage: async () => [row('h-sheet', 210, c.s() - 590)] });
  assert.equal(result.announced, 0);
});

test('a deposit names the transaction that brought it, from the SDK\'s payment and from a history row alike', () => {
  const payment = { id: 'p', paymentType: 'receive', method: 'deposit', status: 'completed', amount: 5000n, fees: 99n, timestamp: 1_900_000_000, details: { type: 'deposit', txId: 'chain-tx', vout: 0 } };
  assert.equal(receiptFromPayment(payment).onchainTxId, 'chain-tx');
  assert.equal(receiptFromPayment(mapBreezPaymentToTx(payment)).onchainTxId, 'chain-tx');
  assert.equal(receiptFromPayment({ ...payment, method: 'spark', details: { type: 'spark' } }).onchainTxId, null);
});
