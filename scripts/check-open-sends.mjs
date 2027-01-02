// A retried payment never goes out twice (#552), in the real Vue app.
// Wallets are stand-ins and the network is closed: nothing is paid.
// Start `BROWSER=none npx quasar dev --port 9552`, then run this file.
//
// The Spark stand-in behaves as the pinned SDK was measured to on regtest: one
// payment per key. The story: a payment leaves, its answer never comes, the
// app is reloaded (nothing in memory survives), and the same payment is tried
// again. It must carry the same key and be paid once.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const base = process.env.OPEN_SENDS_BASE_URL || 'http://localhost:9552';
const SPARK_ADDRESS = 'spark1pgssy7d7vel0nh9m4326qc54e6rskpczn07dktww9rv4nu5ptvt0s9uc489gg2';
const STORAGE = 'buhoGO_open_sends_v1';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
context.setDefaultTimeout(20000);
await context.route('**/*', (route) => {
  const url = new URL(route.request().url());
  if (url.origin === base || url.hostname === 'api.iconify.design') return route.continue();
  if (url.hostname === 'mempool.space' && url.pathname === '/api/v1/prices') return route.fulfill({ contentType: 'application/json', body: '{"EUR":80000,"USD":87000}' });
  return route.abort();
});
await context.routeWebSocket(/.*/, (socket) => (new URL(socket.url()).host === new URL(base).host ? socket.connectToServer() : socket.close()));
await context.addInitScript(() => {
  localStorage.setItem('buhoGO_language', 'en-US');
  if (!localStorage.getItem('buhoGO_wallet_store')) localStorage.setItem('buhoGO_wallet_store', JSON.stringify({ wallets: [], activeWalletId: null, biometricsEnabled: false }));
  window.__AUDIT__ = { noExitMonitor: true };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

/**
 * One app launch: the page loaded fresh, the wallets attached. `mode` is how
 * the Spark stand-in takes a send: it 'answers', pays with 'no-answer', or the
 * request is 'lost' and the wallet never hears of it.
 */
async function launch(mode) {
  await page.goto(`${base}/#/wallet`, { timeout: 180000 });
  await page.reload();
  await page.locator('[data-audit="fab-send"]').waitFor({ timeout: 180000 });
  await page.evaluate(async ({ mode, address }) => {
    const { useWalletStore } = await import('/src/stores/wallet.js');
    const store = useWalletStore(); await store.initialize();
    store.useBip177Format = true; store.preferredFiatCurrency = 'EUR';
    store.wallets = [{ id: 'personal', name: 'Personal', type: 'spark' }]; store.activeWalletId = 'personal';
    store.connectionStates = { personal: { connected: true } };
    // What the "operators" hold survives the reload: one payment per key.
    const paid = JSON.parse(sessionStorage.getItem('paid') || '{}');
    window.__sends = [];
    store.providers = { personal: {
      isConnected: true, getBalance: async () => 150000, getTransactions: async () => [],
      getSparkAddress: async () => address,
      getIdentityPublicKey: async () => '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
      getSparkSendFeeEstimate: async (request) => ({ estimatedFeeSats: 0, isEstimated: false, request }),
      sendStatusByKey: async (key) => (paid[key] ? 'completed' : null),
      transferToSparkAddress: async (to, amount, { idempotencyKey } = {}) => {
        window.__sends.push(idempotencyKey);
        if (mode !== 'lost' && !paid[idempotencyKey]) { paid[idempotencyKey] = amount; sessionStorage.setItem('paid', JSON.stringify(paid)); }
        if (mode !== 'answers') throw Object.assign(new Error('network error'), { code: 'PAYMENT_UNCONFIRMED' });
        return { id: idempotencyKey, status: 'completed', amount, fee: 0 };
      },
    } };
    store.applyBalance('personal', 150000);
    const provider = async () => store.providers.personal;
    store.ensureSparkConnected = provider; store.ensureWalletConnectedForTransfer = provider;
    store.refreshWalletData = async () => {}; store.connectAllSparkWallets = async () => {};
    let component = document.querySelector('.wallet-toolbar').__vueParentComponent;
    while (component && component.type.name !== 'WalletPage') component = component.parent;
    window.__home = component.proxy; window.__home.stopBitcoinDepositPolling(); clearInterval(window.__home.refreshInterval);
  }, { mode, address: 'spark1pgssx0wner0f0the0personal0wallet0000000000000000000000000000000' });
}

/** Type the Spark address, the amount, and confirm as the slide would. */
async function pay(amount) {
  await page.locator('[data-audit="fab-send"]').click();
  await page.locator('[data-audit="send-input"]').fill(SPARK_ADDRESS);
  const proceed = page.locator('[data-audit="send-continue"]:visible');
  if (await proceed.count() && await proceed.isEnabled()) await proceed.click();
  const sheet = page.locator('.sheet-card:visible');
  await sheet.locator('.pay-with-field').waitFor();
  await page.waitForFunction(() => !document.querySelector('.sheet-card .preparation-status'));
  await sheet.locator('.amount-input').fill(String(amount));
  await page.waitForTimeout(600);
  // Not awaited: the send may first ask about an earlier payment (step 4).
  await page.evaluate((sats) => { window.__home.onSendSheetConfirm({ amountSats: sats, comment: '' }); }, amount);
  await page.waitForTimeout(800);
}
const ledger = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{"sends":[]}').sends.map(({ id, state, amountSats, target, context }) => ({ id, state, amountSats, target, context })), STORAGE);
const sends = () => page.evaluate(() => window.__sends);
const paidOnce = () => page.evaluate(() => Object.keys(JSON.parse(sessionStorage.getItem('paid') || '{}')).length);
const step = (name) => console.log(`  ok  ${name}`);

try {
  // 1. The payment leaves; its answer never comes.
  await launch('no-answer');
  await pay(1000);
  const [firstKey] = await sends();
  assert.match(firstKey, /^[0-9a-f-]{36}$/, 'the wallet was handed a key');
  const open = await ledger();
  assert.deepEqual(open, [{ id: firstKey, state: 'unknown', amountSats: 1000, target: { kind: 'spark', value: SPARK_ADDRESS }, context: 'send' }]);
  assert.equal(await page.locator('.sheet-card:visible').count(), 0, 'the sheet closed, as today');
  step('a payment without an answer is written down under the key the wallet was handed');

  // 2. The app is restarted. The same payment is tried again.
  await launch('answers');
  assert.deepEqual((await ledger()).map((record) => record.id), [firstKey], 'the record survived the restart');
  await pay(1000);
  assert.deepEqual(await sends(), [firstKey], 'the same key again');
  assert.equal(await paidOnce(), 1, 'paid once');
  assert.deepEqual(await ledger(), [], 'the wallet answered: the record is gone');
  step('after a restart the same payment carries the same key and is paid once');

  // 3. Paying the same again on purpose, after an answer, is a new payment.
  await page.evaluate(() => window.__home.closeSendSuccess?.());
  await launch('answers');
  await pay(1000);
  const again = await sends();
  assert.notEqual(again[0], firstKey);
  assert.equal(await paidOnce(), 2);
  step('the same payment made again on purpose is a new one');

  // 4. Another amount to the same recipient is never the earlier payment. The
  // earlier one may still arrive, so the app asks before it sends another.
  await launch('lost');
  await pay(700);
  const [otherKey] = await sends();
  await launch('answers');
  await pay(900);
  const receipt = page.locator('[data-audit="payment-receipt"]');
  await receipt.waitFor();
  assert.deepEqual(await sends(), [], 'nothing leaves before the answer');
  await receipt.locator('[data-audit="review-separate-payment"]').click();
  await receipt.locator('[data-audit="approve-separate-payment"]').click();
  await page.waitForFunction(() => window.__sends.length === 1);
  assert.notEqual((await sends())[0], otherKey, 'another amount is another payment');
  await receipt.waitFor({ state: 'detached' });
  step('another amount to the same recipient is asked about, and then sent under its own key');

  assert.deepEqual(errors.filter((message) => !/reading 'send'/.test(message)), [], 'no page errors');
  console.log('\nAll open-sends checks passed.');
} finally {
  await browser.close();
}
