/** Browser check for silent payment addresses, in the real app over stand-in
 * wallets: the Send field and its review, a code with both addresses, Payment
 * details, a saved contact, an Auto-Transfer rule, the receipt, a later
 * version and a phone without a Spark wallet. Nothing is paid.
 * Start `npx quasar dev --port 9560` first (or set SP_BASE_URL). Screenshots
 * go to output/silent-payments/. SP_LANGUAGE picks the app's language: then
 * only the pictures are taken, the words are checked in English. */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { SILENT_ADDRESS, SILENT_ADDRESS_LATER } from './fixtures/silentPayments.mjs';

const base = process.env.SP_BASE_URL || 'http://localhost:9560';
const language = process.env.SP_LANGUAGE || 'en-US';
const output = process.env.SP_OUTPUT || new URL('../output/silent-payments', import.meta.url).pathname;
await mkdir(output, { recursive: true });

const BTC = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const WALLETS = [
  { id: 'personal', type: 'spark', name: 'Personal', balance: 184_250 },
  { id: 'savings', type: 'spark', name: 'Savings', balance: 1_250_000 },
  { id: 'ark', type: 'arkade', name: 'Arkade', balance: 90_000 },
];
const MARIA = { id: 'maria', name: 'Maria', address: SILENT_ADDRESS, addressType: 'silent_payment', color: '#3B82F6' };
const now = Math.floor(Date.now() / 1000);
const PAID = {
  id: 'paid-1', type: 'send', amount: 21_440, fee: 440, status: 'completed', timestamp: now - 7200, description: '',
  rawType: 'WITHDRAWAL', onchainTxId: 'e'.repeat(64), destinationAddress: SILENT_ADDRESS,
};
const inEnglish = language === 'en-US';
const same = (...args) => { if (inEnglish) assert.equal(...args); };
const matches = (...args) => { if (inEnglish) assert.match(...args); };

const browser = await chromium.launch({ headless: true });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function open({ wallets = WALLETS, contacts = [MARIA] } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: language });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', (error) => { if (!/reading 'send'/.test(error.message)) errors.push(error.message); });
  page.on('console', (m) => { if (m.type() === 'error' && /Vue warn|is not a function|Cannot read/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === base || ['fonts.googleapis.com', 'fonts.gstatic.com', 'api.iconify.design'].includes(url.hostname) ? route.continue() : route.abort();
  });
  await page.routeWebSocket('**', (socket) => { if (new URL(socket.url()).host === new URL(base).host) socket.connectToServer(); else socket.close(); });
  await page.addInitScript((language) => {
    window.__AUDIT__ = { theme: 'light', noExitMonitor: true };
    localStorage.setItem('buhoGO_language', language);
  }, language);
  await page.goto(`${base}/#/wallet`);
  await page.waitForFunction(() => window.__audit?.app?.config?.globalProperties?.$pinia, null, { timeout: 90_000 });
  await page.evaluate(async ({ wallets, contacts, paid }) => {
    const pinia = window.__audit.app.config.globalProperties.$pinia;
    const store = pinia._s.get('wallet');
    store.$patch({ savedStateLoaded: true, isInitialized: true, useBip177Format: true, preferredFiatCurrency: 'USD', hasBackedUp: true });
    store.exchangeRates = { ...store.exchangeRates, usd: 85_000 };
    store.wallets = wallets.map(({ id, type, name }, i) => ({ id, type, name, metadata: {}, createdAt: i + 1, lastUsed: 10 - i }));
    store.activeWalletId = wallets[0].id;
    window.__sent = [];
    const quote = (id) => Object.fromEntries([['slow', 440], ['medium', 610], ['fast', 1180]].map(([speed, totalFee]) => [speed, { feeQuoteId: id, serviceFee: 200, networkFee: totalFee - 200, totalFee }]));
    for (const wallet of wallets) {
      store.connectionStates[wallet.id] = { connected: true, error: null };
      store.balanceStates[wallet.id] = { value: wallet.balance, known: true, source: 'sync', verifiedAt: Date.now(), updatedAt: Date.now() };
      store.providers[wallet.id] = {
        isConnected: true,
        getBalance: async () => ({ balance: wallet.balance }),
        getTransactions: async () => (wallet.id === 'personal' ? [paid] : []),
        getTransaction: async () => paid,
        getSparkAddress: async () => '',
        getWithdrawalFeeQuote: async (amount, address) => { window.__sent.push(['quote', address, amount]); return quote(`q-${wallet.id}`); },
        getBitcoinSendFeeEstimate: async ({ amount }) => ({ amount, fee: 130, total: amount + 130 }),
        withdrawToL1: async () => { throw new Error('this check never pays'); },
      };
    }
    const provider = async (id) => store.providers[id || store.activeWalletId];
    Object.assign(store, { ensureSparkConnected: provider, ensureArkadeConnected: provider, ensureWalletConnectedForTransfer: provider, refreshBalance: async () => {}, refreshWalletData: async () => {}, connectAllSparkWallets: async () => {} });
    const { useAutoWithdrawStore } = await import('/src/stores/autoWithdraw.js');
    await useAutoWithdrawStore().initialize({ wallets: store.wallets });
    useAutoWithdrawStore().checkAndExecute = async () => {};
    const { useAddressBookStore } = await import('/src/stores/addressBook.js');
    const book = useAddressBookStore();
    await book.initialize();
    book.entries = contacts;
    const { useTransactionMetadataStore } = await import('/src/stores/transactionMetadata.js');
    const metadata = useTransactionMetadataStore();
    await metadata.initialize();
    await metadata.setPayAgainForTransaction(paid.id, 'personal', { address: paid.destinationAddress, addressType: 'silent_payment', amountSats: 21_000 });
    if (contacts.length) await metadata.setContactForTransaction(paid.id, 'personal', contacts[0].id);
  }, { wallets, contacts, paid: PAID });
  await pause(500);
  const go = async (path) => { await page.evaluate((p) => window.__audit.app.config.globalProperties.$router.push(p), path); await pause(1200); };
  const shot = async (name) => {
    for (const dark of [false, true]) {
      await page.evaluate((value) => window.__audit.setDark(value), dark);
      await pause(300);
      await page.screenshot({ path: `${output}/${name}-${dark ? 'dark' : 'light'}${inEnglish ? '' : `-${language}`}.png` });
    }
    await page.evaluate(() => window.__audit.setDark(false));
  };
  const review = page.locator('.sheet-card:visible');
  const fits = async (label) => assert.deepEqual(await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll('.q-dialog *, .q-page *')].filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width && rect.height && node.checkVisibility() && !node.closest('svg') && (rect.right > width + 1 || rect.left < -1);
    }).map((node) => String(node.className)).slice(0, 5);
  }), [], `${label}: nothing runs off the screen`);
  /** Type a destination in Send and open its review. */
  const send = async (text) => {
    await page.locator('[data-audit="fab-send"]').click();
    await page.locator('[data-audit="send-input"]').fill(text);
    await pause(400);
    await review.waitFor();
    await pause(500);
  };
  const closeReview = async () => { await review.locator('.top-btn').first().click(); await review.waitFor({ state: 'hidden' }); await pause(400); };
  return { context, page, errors, go, shot, review, fits, send, closeReview };
}

/** The review of a payment to an address nobody saved, then Payment details. */
async function sendToAddress() {
  const { context, page, errors, shot, review, fits, send, closeReview } = await open({ contacts: [] });
  await page.locator('[data-audit="fab-send"]').click();
  await page.locator('[data-audit="send-input"]').fill(SILENT_ADDRESS);
  await pause(300);
  if (await page.locator('.detected-pill:visible').count()) same((await page.locator('.detected-pill:visible').innerText()).trim(), 'Bitcoin');
  await shot('01-send-field');
  // A complete address opens its review by itself.
  await review.waitFor();
  await review.locator('.amount-input').fill('21000');
  await review.locator('.onchain-panel .speed-card').first().waitFor();
  await pause(500);
  const words = await review.innerText();
  assert.equal(await review.locator('.amount-destination .recipient-info').count(), 1, 'one tap to the details, as for any Bitcoin address');
  assert.doesNotMatch(words, /silent|sp1q/i, 'the kind and the address stay in Payment details');
  await fits('review');
  await shot('02-review');
  await review.locator('.recipient-info').click();
  await page.locator('.payment-details-view').waitFor();
  await pause(300);
  const details = await page.locator('.payment-details-view').innerText();
  matches(details, /Network\s+Bitcoin[\s\S]*Silent payment address/);
  assert.ok(details.replace(/\s/g, '').includes(SILENT_ADDRESS), 'the whole address, to compare');
  await fits('details');
  await shot('03-payment-details');
  await review.locator('.top-btn').first().click();
  await pause(300);
  await closeReview();

  // A code with both: the silent address is quoted, for the code's own amount.
  await page.evaluate(() => { window.__sent = []; });
  await send(`bitcoin:${BTC}?amount=0.0005&sp=${SILENT_ADDRESS.toUpperCase()}`);
  assert.equal((await review.locator('.amount-input').inputValue()).replace(/\D/g, ''), '50000');
  await review.locator('.onchain-panel .speed-card').first().waitFor();
  const quoted = await page.evaluate(() => window.__sent);
  assert.ok(quoted.length > 0 && quoted.every(([, address]) => address === SILENT_ADDRESS), `quoted: ${JSON.stringify(quoted)}`);
  await closeReview();
  assert.deepEqual(errors, []);
  await context.close();
}

/** Maria's address as a contact: added, listed, paid from her page. */
async function contact() {
  const { context, page, errors, go, shot, review, fits } = await open();
  await go('/address-book');
  await fits('contacts');
  assert.doesNotMatch(await page.locator('.q-page').innerText(), /sp1q/i);
  await go('/address-book/maria');
  await fits('contact');
  await shot('04-contact');
  // Paying her opens the review in place, with her name on it.
  await page.locator('.q-page button').filter({ hasText: 'Maria' }).last().click();
  await review.locator('.recipient-name').waitFor();
  await review.locator('.amount-input').fill('21000');
  await review.locator('.onchain-panel .speed-card').first().waitFor();
  await pause(500);
  assert.equal(await review.locator('.recipient-name').innerText(), 'Maria');
  assert.doesNotMatch(await review.innerText(), /silent|sp1q/i);
  await fits('contact review');
  await shot('10-contact-review');
  assert.deepEqual(errors, []);
  await context.close();
}

/** A rule that sends to the address: chosen by paste, with its speed, then its page. */
async function autoTransfer() {
  const { context, page, errors, go, shot, fits } = await open({ contacts: [] });
  await go('/auto-transfer');
  await page.locator('.at-empty button, .at-empty .btn-primary').first().click();
  const sheet = page.locator('.at-sheet');
  await sheet.waitFor();
  const vm = await page.evaluateHandle(() => {
    for (let c = document.querySelector('.at-sheet').__vueParentComponent; c; c = c.parent) if (c.type?.name === 'AutoTransferSheet') return c.proxy;
  });
  await vm.evaluate(async (vm, address) => { vm.draft.threshold = { sats: 150_000 }; vm.openDestination(); await vm.takeText(address); }, SILENT_ADDRESS.toUpperCase());
  await pause(600);
  assert.deepEqual(await vm.evaluate((vm) => ({ ...vm.draft.destination })), { kind: 'silent_payment', address: SILENT_ADDRESS });
  const words = await sheet.innerText();
  matches(words, /Bitcoin address/);
  matches(words, /Arrives\s*About 30 minutes/);
  // 184,250 less the quoted network fee.
  matches(words, /so about ₿\s183,640 moves once it is on/);
  assert.doesNotMatch(words, /silent|sp1q/i);
  assert.equal(await sheet.locator('.at-primary').isEnabled(), true);
  await fits('rule sheet');
  await shot('05-auto-transfer-rule');
  await sheet.locator('.at-primary').click();
  await page.waitForFunction(() => location.hash.startsWith('#/auto-transfer/personal'));
  await pause(900);
  await fits('rule page');
  await shot('06-auto-transfer-page');
  assert.deepEqual(errors, []);
  await context.close();
}

/** The receipt says who was paid and where the money went. */
async function receipt() {
  const { context, page, errors, go, shot, fits } = await open();
  await go(`/transaction/${PAID.id}?wallet=personal`);
  await page.locator('.hero-card').first().waitFor();
  await pause(800);
  const words = await page.locator('.q-page').innerText();
  matches(words, /To\s+Maria\s+Check address/);
  assert.equal(await page.locator('.hero-card').first().innerText().then((text) => /sp1q/i.test(text)), false);
  await fits('receipt');
  await shot('07-receipt');
  assert.deepEqual(errors, []);
  await context.close();
}

/** What cannot be paid is said, and nothing opens. */
async function refusals() {
  const later = await open({ contacts: [] });
  await later.page.locator('[data-audit="fab-send"]').click();
  await later.page.locator('[data-audit="send-input"]').fill(SILENT_ADDRESS_LATER);
  await pause(300);
  const proceed = later.page.locator('[data-audit="send-continue"]:visible');
  if (await proceed.count() && await proceed.isEnabled()) await proceed.click();
  await pause(800);
  matches(await later.page.locator('body').innerText(), /newer kind of silent payment address/);
  assert.equal(await later.review.count(), 0);
  assert.deepEqual(later.errors, []);
  await later.shot('08-later-version');
  await later.context.close();

  const other = await open({ wallets: WALLETS.filter((wallet) => wallet.type !== 'spark'), contacts: [] });
  await other.page.locator('[data-audit="fab-send"]').click();
  await other.page.locator('[data-audit="send-input"]').fill(SILENT_ADDRESS);
  await pause(500);
  matches(await other.page.locator('body').innerText(), /This payment needs a different wallet\./);
  assert.equal(await other.review.count(), 0);
  await other.shot('09-other-wallet');
  assert.deepEqual(other.errors, []);
  await other.context.close();
}

const checks = { sendToAddress, contact, autoTransfer, receipt, refusals };
const only = process.env.SP_CASE;
const results = await Promise.allSettled(Object.entries(checks).filter(([name]) => !only || name === only).map(async ([name, run]) => {
  try { await run(); console.log(`✓ ${name}`); } catch (error) { console.log(`✗ ${name}: ${error.message.slice(0, 900)}`); throw error; }
}));
await browser.close();
if (results.some(({ status }) => status === 'rejected')) process.exit(1);
