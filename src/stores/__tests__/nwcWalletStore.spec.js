/**
 * The wallet store's NWC rules: whether a wallet answered is recorded
 * apart from whether its connection is set up, and a spending limit whose
 * period has ended no longer holds a payment back.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHarness, decrypt } from './sparkWalletHarness.js';
import { withStandInSecret } from '../../utils/nwcAtRest.js';
import * as internalTransferDetails from '../../utils/internalTransferDetails.js';
import * as userErrors from '../../utils/userErrors.js';

const URL_A = `nostr+walletconnect://${'a1'.repeat(32)}?relay=wss%3A%2F%2Frelay.example&secret=${'5e'.repeat(32)}`;
const timeout = () => Object.assign(new Error('reply timeout: event abc'), { code: 'INTERNAL' });

function nwcWallet(store, client) {
  store.wallets = [{ id: 'hub', type: 'nwc', name: 'Hub', nwcUrl: URL_A, metadata: { methods: ['pay_invoice', 'get_info', 'get_budget'] } }];
  store.connectionStates.hub = { connected: true, nwcInstance: { client }, error: null };
  store._schedulePersist = () => {};
}

test('a wallet that misses one reply stays connected; its status says it was silent', async () => {
  const { store } = createHarness();
  nwcWallet(store, { getInfo: async () => { throw timeout(); } });
  assert.equal(await store.refreshNwcDetails('hub'), 'no-answer');
  assert.equal(store.nwcStatus.hub, 'no-answer');
  assert.equal(store.connectionStates.hub.connected, true, 'still offered for payments, which wait longer');
  assert.equal(store.connectionStates.hub.error, null);
});

test('an answer refreshes the name, the grants and the limit', async () => {
  const { store } = createHarness();
  nwcWallet(store, {
    getInfo: async () => ({ alias: 'Alby Hub', pubkey: `02${'ab'.repeat(32)}`, methods: ['pay_invoice', 'make_invoice', 'get_budget'] }),
    getBudget: async () => ({ total_budget: 10_000_000, used_budget: 4_000_000, renews_at: 4_000_000_000 }),
  });
  assert.equal(await store.refreshNwcDetails('hub'), 'answering');
  assert.equal(store.wallets[0].metadata.alias, 'Alby Hub');
  assert.deepEqual(store.wallets[0].metadata.methods, ['pay_invoice', 'make_invoice', 'get_budget']);
  assert.equal(store.nwcLimitFor('hub').remainingSats, 6000);
});

test('a details refresh keeps the wallet\'s name and address only as they can be shown', async () => {
  const { store } = createHarness();
  nwcWallet(store, { getInfo: async () => ({ alias: '\u202EbuH', pubkey: '', methods: ['pay_invoice'], lud16: 'a\u2066b@getalby.com' }) });
  store.wallets[0].metadata.lud16 = 'x\u202E@getalby.com'; // saved before addresses were checked
  await store.refreshNwcDetails('hub');
  assert.equal(store.wallets[0].metadata.alias, 'buH');
  assert.equal(store.wallets[0].metadata.lud16, null);
});

test('a placeholder key a wallet answers is not saved as its key', async () => {
  const { store } = createHarness();
  nwcWallet(store, { getInfo: async () => ({ alias: 'N/A', pubkey: 'N/A', methods: ['pay_invoice'] }) });
  store.wallets[0].metadata.pubkey = 'N/A'; // saved by an earlier version
  await store.refreshNwcDetails('hub');
  assert.equal(store.wallets[0].metadata.pubkey, '');
});

test('a payment refused over a limit the wallet keeps to itself is remembered for Settings', async () => {
  const { store } = createHarness();
  nwcWallet(store, { getBudget: async () => assert.fail('not granted') });
  store.wallets[0].metadata.methods = ['pay_invoice', 'get_info'];
  const options = store.nwcPayOptions('hub');
  assert.equal(options.limit, null);
  options.onLimitRefused({ amountSats: 300 });
  assert.equal(store.nwcLimitRefusals.hub.amountSats, 300);
  options.onSpent({ amountSats: 120 });
  assert.equal(store.nwcLimitRefusals.hub.amountSats, 300, 'a smaller payment says nothing about it');
  options.onSpent({ amountSats: 300 });
  assert.equal(store.nwcLimitRefusals.hub, undefined, 'as much went through: no longer known to be lower');
});

test('after a payment the shared limit is read again', async () => {
  const { store } = createHarness();
  let used = 4_000_000;
  nwcWallet(store, { getBudget: async () => ({ total_budget: 10_000_000, used_budget: used }) });
  await store.refreshNwcLimit('hub');
  assert.equal(store.nwcLimitFor('hub').remainingSats, 6000);
  used = 9_000_000;
  store.nwcPayOptions('hub').onSpent({ amountSats: 5000 });
  await new Promise((r) => setImmediate(r));
  assert.equal(store.nwcLimitFor('hub').remainingSats, 1000);
});

test('a wallet that lists get_budget but will not run it is not asked again', async () => {
  const { store } = createHarness();
  let asked = 0;
  nwcWallet(store, { getBudget: async () => { asked += 1; throw Object.assign(new Error('not allowed'), { code: 'RESTRICTED' }); } });
  store.wallets[0].metadata.methods = ['pay_invoice', 'get_budget'];
  assert.equal(await store.refreshNwcLimit('hub'), null);
  store.nwcPayOptions('hub').onSpent({ amountSats: 5 });
  await store.refreshNwcLimit('hub');
  assert.equal(asked, 1);
});

test('a limit whose period has ended no longer holds a payment back', () => {
  const { store } = createHarness();
  store.nwcLimits.hub = { totalSats: 10_000, usedSats: 10_000, remainingSats: 0, renewsAt: Date.now() - 1000, period: 'monthly' };
  assert.equal(store.nwcLimitFor('hub'), null);
  store.nwcLimits.hub = { ...store.nwcLimits.hub, renewsAt: Date.now() + 60_000 };
  assert.equal(store.nwcLimitFor('hub').remainingSats, 0);
  store.nwcLimits.hub = { ...store.nwcLimits.hub, renewsAt: null };
  assert.equal(store.nwcLimitFor('hub').remainingSats, 0, 'a limit that never renews keeps holding');
});

// ── Receiving into an NWC wallet (#392) ───────────────────────────────────

const RECEIVE_URL = `nostr+walletconnect://${'b2'.repeat(32)}?relay=wss%3A%2F%2Frelay.example&secret=${'5e'.repeat(32)}`;

/** An NWC wallet whose connection lives where the store keeps NWC: connectionStates. */
function receivingStore({ methods = ['pay_invoice', 'make_invoice'] } = {}) {
  const harness = createHarness({ deps: {
    '../utils/internalTransferDetails.js': internalTransferDetails,
    '../utils/userErrors': userErrors,
    './transactionMetadata': { useTransactionMetadataStore: () => ({
      async setLabelForTransaction() {}, async setSourceForTransaction() {}, async enqueuePendingContactLink() {},
    }) },
  } });
  const { store } = harness;
  const asked = [];
  const looked = [];
  // The connection's NIP-47 client, as the SDK's NostrWebLNProvider holds it.
  const nwc = { client: {
    async makeInvoice(args) { asked.push(args); return { invoice: 'lnbc210n1nwc', payment_hash: 'ab'.repeat(32), expires_at: 1_900_000_000 }; },
    async lookupInvoice(args) { looked.push(args); return { state: 'settled', settled_at: 1, amount: 21000 }; },
  } };
  store.wallets = [
    { id: 'hub', type: 'nwc', name: 'Hub', nwcUrl: RECEIVE_URL, metadata: { methods } },
    { id: 'kitty', type: 'lnbits', name: 'Kitty', metadata: {} },
  ];
  store.connectionStates.hub = { connected: true, nwcInstance: nwc, error: null };
  assert.equal(store.providers.hub, undefined, 'NWC wallets never get a `providers` entry');
  return { store, asked, looked, setBalance: harness.setBalance };
}

test('the Social Bucket can ask an NWC wallet for an invoice, with its memo', async () => {
  const { store, asked } = receivingStore();
  assert.equal(await store.createInvoiceOnWallet('hub', 21, 'Social Bucket'), 'lnbc210n1nwc');
  // NIP-47 make_invoice: millisats, and the memo as `description`.
  assert.deepEqual(asked, [{ amount: 21000, description: 'Social Bucket' }]);
});

test('a connection without make_invoice is refused before the wallet is asked', async () => {
  const { store, asked } = receivingStore({ methods: ['pay_invoice'] });
  await assert.rejects(store.createInvoiceOnWallet('hub', 21, 'Social Bucket'), (e) => e.code === 'NWC_RECEIVE_NOT_ALLOWED');
  assert.equal(asked.length, 0);
});

test('an internal transfer into an NWC wallet takes the same path', async () => {
  const { store, asked, setBalance } = receivingStore();
  const paid = [];
  const lnbits = { payInvoice: async ({ invoice }) => { paid.push(invoice); return { payment_hash: 'h' }; } };
  setBalance('kitty', 5000);
  store.ensureWalletConnectedForTransfer = async (id) => (id === 'kitty' ? lnbits : store.connectionStates[id].nwcInstance);
  store.refreshWalletData = async () => {};
  const result = await store.transferBetweenWallets('kitty', 'hub', 21, 'Rent');
  assert.equal(result.success, true);
  assert.deepEqual(asked, [{ amount: 21000, description: 'Rent' }]);
  assert.deepEqual(paid, ['lnbc210n1nwc']);
});

test('an LND transfer passes the approved amount and routing ceiling to its payer', async () => {
  const {invoiceFor} = await import('../../utils/__tests__/lnurlPayFixtures.js');
  const hash = 'ab'.repeat(32);
  const invoice = invoiceFor(21, {paymentHash: hash});
  const {store, setBalance} = receivingStore();
  store.connectionStates.hub.nwcInstance.client.makeInvoice = async () => ({invoice, payment_hash: hash});
  const wallet = store.wallets.find(w => w.id === 'kitty');
  wallet.type = 'lnd';
  const posted = [];
  const payer = {payInvoice: async request => {
    posted.push(request);
    return {paymentHash: hash, status: 'completed'};
  }};
  setBalance(wallet.id, 5000);
  store.ensureWalletConnectedForTransfer = async id => id === wallet.id ? payer : store.connectionStates[id].nwcInstance;
  store.refreshWalletData = async () => {};
  await store.transferBetweenWallets(wallet.id, 'hub', 21, 'Rent');
  assert.deepEqual(posted, [{invoice, amountSats: 21, feeLimitSats: 3}]);
});

test('a transfer that fails keeps its code and says its amounts, so the dialog and Auto-Transfer know why', async () => {
  const { store, setBalance } = receivingStore();
  const lnbits = { payInvoice: async () => {
    throw Object.assign(new Error('Lightning payment failed: fee 21 sats exceeds the 10 sats limit'), { code: 'LIGHTNING_FEE_ABOVE_LIMIT', feeSats: 21, limitSats: 10, origin: 'counterparty' });
  } };
  setBalance('kitty', 5000);
  store.wallets.find((w) => w.id === 'kitty').name = 'Kitty';
  store.ensureWalletConnectedForTransfer = async (id) => (id === 'kitty' ? lnbits : store.connectionStates[id].nwcInstance);
  store.refreshWalletData = async () => {};
  const quiet = console.error;
  console.error = () => {};
  try {
    const error = await store.transferBetweenWallets('kitty', 'hub', 21, 'Rent').catch((e) => e);
    assert.equal(error.message, 'The network fee would be ₿\u00a021, more than the ₿\u00a010 limit. Nothing was sent. Try again later. (Kitty → Hub)');
    assert.deepEqual([error.code, error.feeSats, error.limitSats], ['LIGHTNING_FEE_ABOVE_LIMIT', 21, 10]);
    assert.equal(error.origin, undefined, 'our words now, not a service\'s');
  } finally {
    console.error = quiet;
  }
});

test('wallet lists say what each wallet may do: receive-only and send-only connections', () => {
  const { store } = createHarness();
  store.wallets = [
    { id: 'spark', type: 'spark', name: 'Spark', metadata: {} },
    { id: 'tips', type: 'nwc', name: 'Tips', nwcUrl: RECEIVE_URL, metadata: { methods: ['make_invoice', 'get_balance'] } },
    { id: 'hub', type: 'nwc', name: 'Hub', nwcUrl: RECEIVE_URL, metadata: { methods: ['pay_invoice', 'get_balance'] } },
    { id: 'old', type: 'nwc', name: 'Old', nwcUrl: RECEIVE_URL, metadata: {} },
    { id: 'peek', type: 'nwc', name: 'Peek', nwcUrl: RECEIVE_URL, metadata: { methods: ['get_balance', 'list_transactions'] } },
    { id: 'ark', type: 'arkade', name: 'Ark', metadata: {} },
  ];
  for (const w of store.wallets) store.connectionStates[w.id] = { connected: true };
  store.balanceStates = Object.fromEntries(store.wallets.map((w) => [w.id, { value: 500 }]));
  const flags = Object.fromEntries(store.getTransferableWallets().map((w) => [w.id, [w.canSend, w.canReceive, w.receiveOnly]]));
  assert.deepEqual(flags, {
    spark: [true, true, false],
    tips: [false, true, true],   // may not pay: never a source
    hub: [true, false, false],   // may not create invoices: never a destination
    old: [true, true, false],    // saved before grants were stored: as before
    peek: [false, false, false], // read only: not "receive only", it cannot receive either
  }, 'Arkade stays out while its Lightning is paused');
});

// ── The kiosk's two questions (#397) ─────────────────────────────────────

test('an NWC invoice comes with its hash and expiry, and its payment is seen', async () => {
  const { store, looked } = receivingStore({ methods: ['make_invoice', 'lookup_invoice'] });
  assert.deepEqual(await store.createInvoiceDetailsOnWallet('hub', 21, 'Kiosk Payment'), {
    paymentRequest: 'lnbc210n1nwc', paymentHash: 'ab'.repeat(32), expiresAt: 1_900_000_000,
  });
  assert.deepEqual(await store.lookupInvoiceOnWallet('hub', 'ab'.repeat(32)), { paid: true, preimage: undefined, amount: 21 });
  assert.deepEqual(looked, [{ payment_hash: 'ab'.repeat(32) }]);
});

test('other wallets keep their own invoice fields, with a hash decoded when missing', async () => {
  const { store } = receivingStore();
  const lnbits = {
    async createInvoice() { return { paymentRequest: 'lnbc-kitty', paymentHash: 'cd'.repeat(32), expiresAt: null, checkingId: 'k1' }; },
    async lookupInvoice(hash) { return { paid: hash === 'cd'.repeat(32) }; },
  };
  store.ensureWalletConnectedForTransfer = async () => lnbits;
  assert.deepEqual(await store.createInvoiceDetailsOnWallet('kitty', 5, 'Kiosk Payment'), {
    paymentRequest: 'lnbc-kitty', paymentHash: 'cd'.repeat(32), expiresAt: null, checkingId: 'k1',
  });
  assert.deepEqual(await store.lookupInvoiceOnWallet('kitty', 'cd'.repeat(32)), { paid: true });
});

// ── One relay connection per NWC wallet (#395) ─────────────────────────────

/** A store whose SDK stand-in counts the connections it builds and closes. */
function connectionHarness() {
  const built = [];
  class FakeNWC {
    constructor({ nostrWalletConnectUrl }) { this.url = nostrWalletConnectUrl; this.closed = false; built.push(this); }
    async enable() {}
    close() { this.closed = true; }
  }
  const { store } = createHarness({ deps: { '../services/nwcClient.js': { createNwcProvider: (url) => new FakeNWC({ nostrWalletConnectUrl: url }) } } });
  store.wallets = [{ id: 'hub', type: 'nwc', name: 'Hub', nwcUrl: URL_A, metadata: {} }];
  store.refreshWalletData = async () => {};
  store._schedulePersist = () => {};
  return { store, built, open: () => built.filter((nwc) => !nwc.closed) };
}

test('every asker gets the wallet\'s one connection, also while it is still being made', async () => {
  const { store, built } = connectionHarness();
  const [a, b] = await Promise.all([store.nwcConnection('hub'), store.nwcConnection('hub')]);
  assert.equal(a, b);
  assert.equal(await store.nwcConnection('hub'), a, 'later askers get the live one');
  assert.equal(await store.ensureWalletConnectedForTransfer('hub'), a, 'transfers too');
  assert.equal(built.length, 1);
});

test('connecting again replaces the connection and closes the old one', async () => {
  const { store, open } = connectionHarness();
  const first = await store.nwcConnection('hub');
  const second = await store.connectWallet('hub');
  assert.notEqual(second, first);
  assert.equal(first.closed, true);
  assert.deepEqual(open(), [second]);
});

test('a connect that fails, or outlives a disconnect, leaves nothing open', async () => {
  const failing = connectionHarness();
  failing.store.refreshWalletData = async () => { throw new Error('relay not reachable'); };
  await assert.rejects(failing.store.nwcConnection('hub'));
  assert.deepEqual(failing.open(), []);
  assert.equal(failing.store.connectionStates.hub.nwcInstance, null);

  // Disconnected (or removed) while the connect was still loading its data:
  // the asker gets an error, not a closed connection, and nothing stays open.
  const raced = connectionHarness();
  let release;
  raced.store.refreshWalletData = () => new Promise((resolve) => { release = resolve; });
  const connecting = raced.store.nwcConnection('hub');
  await new Promise((r) => setTimeout(r, 0));
  await raced.store.disconnectWallet('hub');
  release();
  await assert.rejects(connecting, /disconnected/);
  assert.deepEqual(raced.open(), []);
  assert.equal(raced.store.connectionStates.hub.nwcInstance, null);
  assert.equal(raced.store.connectionStates.hub.connected, false);
});

test('disconnecting closes the connection; asking again makes one new one', async () => {
  const { store, built, open } = connectionHarness();
  const first = await store.nwcConnection('hub');
  await store.disconnectWallet('hub');
  assert.equal(first.closed, true);
  assert.deepEqual(open(), []);
  const next = await store.nwcConnection('hub');
  assert.deepEqual(open(), [next]);
  assert.equal(built.length, 2);
});

test('only NWC wallets have an NWC connection', async () => {
  const { store } = connectionHarness();
  store.wallets.push({ id: 'spark', type: 'spark', name: 'Spark' });
  await assert.rejects(store.nwcConnection('spark'), /Not an NWC wallet/);
  await assert.rejects(store.nwcConnection('gone'), /Not an NWC wallet/);
});

test('a connection saved with upper-case hex is stored once in lower case, the only form the SDK opens (#390)', async () => {
  const upper = `nostr+walletconnect://${'A1'.repeat(32)}?relay=wss%3A%2F%2Frelay.example&secret=${'5E'.repeat(32)}`;
  const { store, saved } = createHarness({
    storage: { buhoGO_wallet_store: JSON.stringify({ wallets: [{ id: 'hub', type: 'nwc', name: 'Hub', nwcUrl: upper, metadata: {} }], activeWalletId: 'hub' }) },
  });
  store.connectWallet = async () => null; // no relay in a unit test
  await store.initialize();
  assert.equal(store.wallets[0].nwcUrl, URL_A);
  assert.equal(await decrypt(saved().wallets[0].sealedNwcUrl), URL_A, 'written back, so the next start reads it as it is');
});

// ── Connection strings at rest ────────────────────────────────────────────

test('a legacy connection with an empty kind is sealed on migration and opens on the next start', async () => {
  const plainSave = JSON.stringify({ wallets: [{ id: 'hub', type: '', name: 'Hub', nwcUrl: URL_A, metadata: {} }], activeWalletId: 'hub' });
  const first = createHarness({ validate: true, storage: { buhoGO_wallet_store: plainSave } });
  first.store.connectWallet = async () => null;
  await first.store.initialize();
  assert.equal(first.store.wallets[0].nwcUrl, URL_A, 'plain in memory, for every screen');
  assert.equal(first.saved().wallets[0].type, 'nwc');
  const written = first.local.getItem('buhoGO_wallet_store');
  // The harness's envelope stand-in stays readable; utils/nwcAtRest.spec proves real encryption.
  assert.equal(first.saved().wallets[0].nwcUrl, withStandInSecret(URL_A), 'the string is saved only with a stand-in for its secret');
  assert.equal(await decrypt(first.saved().wallets[0].sealedNwcUrl), URL_A, 'its envelope is');
  const legacy = JSON.parse(first.local.getItem('buhoGO_wallet_state'));
  assert.equal(legacy.connectedWallets[0].nwcString, undefined, 'nor in the copy for old versions');

  const next = createHarness({ validate: true, storage: { buhoGO_wallet_store: written } });
  next.store.connectWallet = async () => null;
  await next.store.initialize();
  assert.equal(next.store.wallets[0].nwcUrl, URL_A);
  assert.equal(next.store.wallets[0].sealedNwcUrl, undefined, 'the envelope stays on disk');
});

test('a wallet set aside for a string that is not quite right is saved sealed too', async () => {
  const odd = URL_A.replace('nostr+walletconnect://', 'walletconnect: ');
  const plain = JSON.stringify({ wallets: [{ id: 'odd', type: 'nwc', name: 'Odd', nwcUrl: odd, metadata: {} }], activeWalletId: 'odd' });
  const { store, saved } = createHarness({ storage: { buhoGO_wallet_store: plain }, validate: true });
  store.connectWallet = async () => null;
  await store.initialize();
  assert.equal(store.wallets.length, 0, 'set aside');
  await store.persistState();
  assert.equal(saved().wallets[0].nwcUrl, withStandInSecret(odd), 'its secret is not saved plain');
  assert.equal(await decrypt(saved().wallets[0].sealedNwcUrl), odd, 'its string can still be reached');
});

test('a connection that cannot be opened stays saved, set aside, never lost', async () => {
  const sealed = JSON.stringify({ wallets: [{ id: 'hub', type: 'nwc', name: 'Hub', sealedNwcUrl: 'not-an-envelope', metadata: {} }], activeWalletId: 'hub' });
  const { store, saved } = createHarness({ storage: { buhoGO_wallet_store: sealed }, validate: true });
  store.connectWallet = async () => null;
  await store.initialize();
  assert.equal(store.wallets.length, 0, 'not offered: it cannot be used');
  await store.persistState();
  assert.equal(saved().wallets[0].sealedNwcUrl, 'not-an-envelope', 'kept as it was read');
});

// ── Connection ended ──────────────────────────────────────────────────────

test('a connection the wallet no longer knows reads as ended, not silent, until it answers again', async () => {
  const { store } = createHarness();
  let answer = Object.assign(new Error('retired'), { code: 'UNAUTHORIZED' });
  nwcWallet(store, {
    getInfo: async () => { if (answer) throw answer; return { alias: 'Hub', methods: ['pay_invoice'] }; },
    getBudget: async () => ({}),
  });
  assert.equal(await store.refreshNwcDetails('hub'), 'ended');
  assert.equal(store.connectionEnded.hub, true);

  // A timeout afterwards says nothing new about the connection.
  answer = timeout();
  assert.equal(await store.refreshNwcDetails('hub'), 'ended');

  answer = null;
  assert.equal(await store.refreshNwcDetails('hub'), 'answering');
  assert.equal(store.connectionEnded.hub, undefined);
});

test('an LNbits wallet its server no longer finds reads as ended', async () => {
  const { store } = createHarness();
  store.wallets = [{ id: 'kitty', type: 'lnbits', name: 'Kitty', metadata: {} }];
  store.connectionStates.kitty = { connected: true, error: null };
  store.persistState = async () => {}; // a balance is saved with the wallets; not under test here
  let fail = Object.assign(new Error('LNBits API error: Wallet not found.'), { status: 404 });
  store.ensureWalletConnectedForTransfer = async () => ({ getBalance: async () => { if (fail) throw fail; return { balance: 21 }; } });

  assert.equal(await store.refreshBalance('kitty'), false);
  assert.equal(store.connectionEnded.kitty, true);

  fail = Object.assign(new Error('Network error: Unable to reach LNBits server'), { isNetworkError: true });
  await store.refreshBalance('kitty');
  assert.equal(store.connectionEnded.kitty, true, 'being offline does not undo it');

  fail = null;
  await store.refreshBalance('kitty');
  assert.equal(store.connectionEnded.kitty, undefined);
});

test('an ended connection seen by a balance read shows in the NWC status too, and an answer clears both', async () => {
  const { store } = createHarness();
  nwcWallet(store, { getInfo: async () => ({ alias: 'Hub', methods: ['pay_invoice'] }), getBudget: async () => ({}) });
  store.wallets[0].metadata.methods.push('get_balance'); // so the balance is read at all
  store.persistState = async () => {};
  store.nwcStatus.hub = 'answering';
  let fail = Object.assign(new Error('retired'), { code: 'UNAUTHORIZED' });
  store.ensureWalletConnectedForTransfer = async () => ({ getBalance: async () => { if (fail) throw fail; return { balance: 5 }; } });

  await store.refreshBalance('hub');
  assert.deepEqual([store.connectionEnded.hub, store.nwcStatus.hub], [true, 'ended']);

  fail = null;
  await store.refreshBalance('hub');
  assert.deepEqual([store.connectionEnded.hub, store.nwcStatus.hub], [undefined, 'answering']);
});

test('a refusal to say who it is proves the wallet still knows the connection', async () => {
  const { store } = createHarness();
  nwcWallet(store, { getInfo: async () => { throw Object.assign(new Error('not allowed'), { code: 'RESTRICTED' }); } });
  store.connectionEnded.hub = true;
  store.nwcStatus.hub = 'ended';
  assert.equal(await store.refreshNwcDetails('hub'), 'answering');
  assert.equal(store.connectionEnded.hub, undefined);
});
