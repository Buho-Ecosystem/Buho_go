/** Controlled browser check for money that took a detour over the Bitcoin network (services/movedFunds).
 * Start `npx quasar dev -m spa -p 9570` first, or set MOVED_FUNDS_BASE_URL. The app's own driver,
 * stores and screens run; the wallet and the network are stand-ins, nothing is broadcast.
 * One page per story, side by side. MOVED_FUNDS_ONLY=German runs the stories with that word in their name. */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const base = process.env.MOVED_FUNDS_BASE_URL || 'http://localhost:9570';
const output = process.env.MOVED_FUNDS_OUTPUT || new URL('../output/moved-funds', import.meta.url).pathname;
await mkdir(output, { recursive: true });

// Published BIP-39 all-zero test vector sealed with a fixed test-only key (see check-emergency-exit.mjs).
const KEY = 'DRQbIikwNz5FTFNaYWhvdn2Ei5KZoKeutbzDytHY3+Y=';
const SEED = 'AQIDBAUGBwgJCgsM5oeZavUf7bRrnLvfrRnjlmYhzZU1ngV33uyJHLa6BRi0XiXABbXW2piRbwX6+3otDTRGQaMsYbx7QIHyaSfxKE7Qpac/6BPd+mj7Cl3m4ODzaCnB384XShC+E5DD5KnMaTm2DzlNtXmT8dL23g==';
const WALLET = 'spark-personal-1';
const BALANCE = 163_840;
const FEE_AT_4 = 2_954;
const CLAIM_FEE = 99;

const browser = await chromium.launch({ headless: true });

/** A wallet from which the operators moved `leaves` (sats), at Home, with the driver's first look done. */
async function open(name, { leaves, theme = 'light', lang = 'en-US', width = 390, addsByItself = true, hidden = false, medium = 4 }) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2, locale: { de: 'de-DE', es: 'es-ES' }[lang] || 'en-US' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const problems = [], broadcasts = [];
  page.on('pageerror', error => problems.push(error.message));
  // `_zapMemo`: History's row memo, which Vue only mentions in development.
  page.on('console', message => { if (!message.text().includes('_zapMemo') && /Vue warn|Not found '/.test(message.text())) problems.push(message.text().slice(0, 300)); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'mempool.space') {
      if (url.pathname.endsWith('/prices')) return route.fulfill({ json: { USD: 95000, EUR: 85000 } });
      if (url.pathname.endsWith('/fees/recommended')) return route.fulfill({ json: { fastestFee: medium + 2, halfHourFee: medium, hourFee: 1, economyFee: 1, minimumFee: 1 } });
      if (url.pathname.endsWith('/tx')) { broadcasts.push(route.request().postData()); return route.fulfill({ body: 'txid' }); }
      return route.fulfill({ status: 404, body: '' });
    }
    return url.origin === base || /fonts\.g/.test(url.hostname) ? route.continue() : route.abort();
  });
  await page.routeWebSocket('**', socket => {
    if (new URL(socket.url()).host === new URL(base).host) socket.connectToServer();
    else socket.close();
  });
  await page.addInitScript(({ key, seed, theme, lang, walletId, addsByItself, hidden }) => {
    window.__AUDIT__ = { theme, noExitMonitor: true };
    localStorage.setItem('buhoGO_language', lang);
    localStorage.setItem('buho-theme-mode', theme);
    localStorage.setItem('buhoGO_device_key', key);
    localStorage.setItem('buhoGO_bitcoin_preferences', JSON.stringify({ autoAddIncomingBitcoin: addsByItself }));
    localStorage.setItem('buhoGO_wallet_store', JSON.stringify({
      wallets: [{ id: walletId, name: 'Personal', type: 'spark', balance: 0, metadata: { hasBackedUp: true, sparkAddress: 'spark1personaltestaddress' }, connectionData: { accountNumber: 2, network: 'MAINNET', encryptedMnemonic: seed } }],
      activeWalletId: walletId, preferredFiatCurrency: 'EUR', defaultDisplayCurrency: 'sats', denominationCurrency: 'sats', useBip177Format: true, balanceHidden: hidden,
      exchangeRates: { EUR: 85000 }, exchangeRatesAvailable: true, exchangeRatesLastUpdate: Date.now(), hasBackedUp: true, biometricsEnabled: false,
    }));
  }, { key: KEY, seed: SEED, theme, lang, walletId: WALLET, addsByItself, hidden });
  await page.goto(`${base}/#/wallet`, { timeout: 60000 });
  await page.waitForFunction(() => !!window.__audit?.app?._instance, null, { timeout: 120000 });
  await page.locator('.balance-section, .amount-number').first().waitFor({ timeout: 60000 });
  await page.evaluate(async ({ id, balance, leaves, feePerVb, claimFee }) => {
    const store = window.__audit.app.config.globalProperties.$pinia._s.get('wallet');
    const world = window.__world = { leaves, deposits: [], claimed: [], payments: [], balance, claimFee };
    const provider = {
      isConnected: true, walletId: id,
      getMovedFundsSatsLocal: async () => Object.values(world.leaves).reduce((sum, value) => sum + value, 0),
      getL1DepositAddress: async () => 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
      quoteMovedFunds: async ({ feeRateSatPerVbyte, exceptLeafIds }) => Object.entries(world.leaves).filter(([leafId]) => !exceptLeafIds.includes(leafId))
        .map(([leafId, amountSat]) => { const feeSat = Math.round(feeRateSatPerVbyte * feePerVb); return { leafId, amountSat, feeSat, arrivesSat: amountSat - feeSat, prepared: { leafId } }; }),
      signMovedFunds: async ({ leafId }) => { if (world.unreachable) throw Object.assign(new Error('operators away'), { code: 'SPARK_UNAVAILABLE' }); return { txid: `tx-${leafId}`, txHex: `hex-${leafId}`, recovery: leafId }; },
      getPendingDeposits: async () => world.deposits.map(deposit => ({ ...deposit })),
      classifyConfirmedDeposit: async (deposit) => ({ category: world.claimTooDear ? 'needs_approval' : 'eligible', feeSats: world.claimFee, quote: { feeSats: world.claimFee, creditAmountSats: deposit.amount - world.claimFee }, classifiedAt: Date.now() }),
      claimDeposit: async (txId) => { world.claimed.push(txId); world.deposits = world.deposits.filter(deposit => deposit.txId !== txId); return { amount: 1 }; },
      getTransactions: async () => world.payments,
      getInfo: async () => ({}), getBalance: async () => ({ balance: world.balance }), getBalanceSatsLocal: async () => world.balance,
      onPaymentReceived: () => () => {}, onExitDataChanged: () => () => {},
      exportUnilateralExitState: async () => 'x', importUnilateralExitState: async () => {},
    };
    store.providers[id] = provider;
    store.ensureSparkConnected = store.connectSparkWallet = async () => provider;
    store.reconcileSpark = async () => {};
    store.$patch({ connectionStates: { [id]: { connected: true } } });
    store.applyBalance(id, balance, { source: 'sync', at: Date.now() });
    const { movedFundsDriver } = await import('/src/services/movedFunds.js');
    window.__look = () => movedFundsDriver().look(id);
    await window.__look();
  }, { id: WALLET, balance: BALANCE, leaves, feePerVb: FEE_AT_4 / 4, claimFee: CLAIM_FEE });

  let n = 0;
  return {
    page, broadcasts,
    line: page.locator('[data-audit="moved-funds-line"]'),
    chip: page.locator('.btc-chip'),
    sheet: page.locator('.moved-sheet'),
    shot: async (what) => { await page.waitForTimeout(500); await page.screenshot({ path: `${output}/${name}-${String(++n).padStart(2, '0')}-${what}.png` }); },
    go: path => page.evaluate(p => window.__audit.app.config.globalProperties.$router.push(p), path),
    /** Its transaction arrived at the wallet's own address, `confirmations` deep. */
    deposit: (txId, amount, confirmations) => page.evaluate(async ({ id, txId, amount, confirmations }) => {
      window.__world.deposits = [{ txId, outputIndex: 0, amount, confirmations, confirmed: confirmations >= 3 }];
      window.__audit.app.config.globalProperties.$pinia._s.get('wallet').signalDepositsRefresh(id);
      await new Promise(resolve => setTimeout(resolve, 300));
    }, { id: WALLET, txId, amount, confirmations }),
    /** The credit is in the balance: the same delivery a real payment takes. */
    credit: (txId, amountSats) => page.evaluate(async ({ id, txId, amountSats }) => {
      const at = Math.floor(Date.now() / 1000);
      window.__world.balance += amountSats;
      window.__world.payments = [{ id: `payment-${txId}`, type: 'receive', amount: amountSats, fee: 0, status: 'completed', timestamp: at, settled_at: at, rawType: 'STATIC_DEPOSIT', sparkTransfer: false, onchainTxId: txId }];
      window.__audit.app.config.globalProperties.$pinia._s.get('wallet').applyBalance(id, window.__world.balance, { source: 'sync', at: Date.now() });
      const { deliverReceipt } = await import('/src/services/paymentReceiptsApp.js');
      await deliverReceipt({ walletId: id, id: `payment-${txId}`, amountSats, timestamp: at, onchainTxId: txId, aliases: [] });
    }, { id: WALLET, txId, amountSats }),
    claimed: () => page.evaluate(() => window.__world.claimed),
    fits: async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name}: nothing runs off the side`),
    close: async () => { assert.deepEqual(problems, [], `${name}: no errors on the page`); await context.close(); },
  };
}

/** The fee is small: nobody is asked, Home says it is on its way, and the receipt says it is back. */
async function comesBackByItself(theme) {
  const app = await open(`by-itself-${theme}`, { leaves: { big: 65_536 }, theme });
  const arrives = 65_536 - FEE_AT_4;
  await app.line.waitFor();
  assert.match(await app.line.innerText(), /^About ₿\s?62,600 is coming back$/);
  assert.deepEqual(app.broadcasts, ['hex-big'], 'sent once');
  await app.deposit('tx-big', arrives, 1);
  assert.equal(await app.chip.count(), 0, 'one thing said once: no "Incoming" beside the line');
  await app.shot('home');
  await app.line.click();
  await app.sheet.getByText('Your Bitcoin is coming back', { exact: true }).waitFor();
  assert.equal(await app.sheet.getByRole('button', { name: 'Get it back' }).count(), 0);
  await app.shot('sheet');
  await app.sheet.getByRole('button', { name: 'What happened?' }).click();
  for (const figure of ['65,536', '2,954', '62,582']) await app.sheet.getByText(figure).first().waitFor();
  await app.shot('what-happened');
  await app.sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await app.sheet.waitFor({ state: 'detached' });

  await app.go('/transactions');
  await app.page.getByText('Your Bitcoin is coming back', { exact: true }).waitFor();
  await app.shot('history-on-its-way');
  await app.go('/wallet');
  await app.line.waitFor();
  await app.deposit('tx-big', arrives, 3);
  assert.deepEqual(await app.claimed(), ['tx-big'], 'added to the balance without a question');
  assert.equal(await app.line.count(), 1, 'until it is in the balance it is still on its way');
  await app.credit('tx-big', arrives - CLAIM_FEE);
  const receipt = app.page.locator('.payment-confirmation');
  await receipt.getByText('Back in your balance', { exact: true }).waitFor();
  await receipt.getByText('Your Bitcoin took a detour. Now it is back.', { exact: true }).waitFor();
  await app.page.waitForTimeout(900);
  await app.shot('back');
  await receipt.locator('.confirmation-backdrop').click();
  await receipt.waitFor({ state: 'detached' });
  assert.equal(await app.line.count(), 0, 'nothing left to say');
  await app.page.locator('.last-tx-title').getByText('Back in your balance', { exact: true }).waitFor({ timeout: 20000 });
  await app.shot('home-after');
  await app.go('/transactions');
  const title = app.page.locator('.tx-row').getByText('Back in your balance', { exact: true });
  await title.waitFor();
  assert.equal(await title.evaluate(element => element.scrollWidth <= element.clientWidth), true, 'the row says it in full');
  await app.shot('history-after');
  await app.close();
}

/** The fee is not small: the person decides, and one tap is all it takes, also when deposits wait for a tap. */
async function asksWhenTheFeeIsNotSmall(theme) {
  const app = await open(`asks-${theme}`, { leaves: { piece: 20_480 }, theme, addsByItself: theme === 'light' });
  await app.line.waitFor();
  assert.match(await app.line.innerText(), /^Get about ₿\s?17,500 back$/);
  assert.deepEqual(app.broadcasts, [], 'nothing moves without the person');
  await app.shot('home');
  await app.line.click();
  await app.sheet.getByText('This Bitcoin is yours', { exact: true }).waitFor();
  await app.sheet.getByText(/after ₿\s?2,954 in network fees/).waitFor();
  await app.shot('sheet');
  await app.page.evaluate(() => { window.__world.unreachable = true; });
  await app.sheet.getByRole('button', { name: 'Get it back' }).click();
  await app.sheet.getByRole('alert').waitFor();
  assert.deepEqual(app.broadcasts, []);
  await app.shot('not-reached');
  await app.page.evaluate(() => { window.__world.unreachable = false; });
  await app.sheet.getByRole('button', { name: 'Get it back' }).click();
  await app.sheet.getByText('Your Bitcoin is coming back', { exact: true }).waitFor();
  assert.equal(await app.sheet.getByRole('alert').count(), 0);
  await app.shot('on-its-way');
  await app.sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await app.sheet.waitFor({ state: 'detached' });
  assert.match(await app.line.innerText(), /is coming back$/);
  assert.deepEqual(app.broadcasts, ['hex-piece']);
  if (theme === 'light') {
    // Adding it costs too much meanwhile: the person decides, in the place every deposit has.
    await app.page.evaluate(() => { window.__world.claimTooDear = true; });
    await app.deposit('tx-piece', 17_526, 3);
    await app.chip.getByText('Ready to claim').waitFor();
    assert.equal(await app.line.count(), 0, 'it no longer comes back by itself');
  } else {
    await app.deposit('tx-piece', 17_526, 3);
    assert.deepEqual(await app.claimed(), ['tx-piece'], 'one tap was enough');
  }
  await app.close();
}

/** Bringing it back costs more than it is worth today: Home says why the balance is lower. */
async function waitsForLowerFees(theme) {
  const app = await open(`waits-${theme}`, { leaves: { small: 8_192, dust: 512 }, theme, medium: 40 });
  await app.line.waitFor();
  assert.match(await app.line.innerText(), /^About ₿\s?8,200 waits for lower fees$/);
  await app.shot('home');
  await app.line.click();
  await app.sheet.getByText(/BuhoGO waits for lower ones/).waitFor();
  assert.equal(await app.sheet.getByRole('button', { name: 'Get it back' }).count(), 0);
  await app.sheet.getByRole('button', { name: 'What happened?' }).click();
  await app.shot('sheet');
  assert.deepEqual(app.broadcasts, []);
  await app.close();
}

/** Nothing worth a word, and a hidden balance stays hidden. */
async function staysQuiet() {
  const dust = await open('dust', { leaves: { dust: 1_024 } });
  assert.equal(await dust.line.count(), 0, 'what is never worth its fee is not promised');
  await dust.close();
  const hidden = await open('hidden', { leaves: { piece: 20_480 }, hidden: true });
  assert.equal((await hidden.line.innerText()).trim(), 'Get your Bitcoin back');
  await hidden.close();
}

/** Longer words on a small phone. */
async function speaks(lang, words) {
  const app = await open(`asks-${lang}`, { leaves: { piece: 20_480 }, lang, width: 320 });
  await app.line.waitFor();
  assert.match(await app.line.innerText(), words.line);
  await app.fits();
  await app.shot('home');
  await app.line.click();
  await app.sheet.getByRole('button', { name: words.button }).waitFor();
  await app.sheet.getByRole('button', { name: words.why }).click();
  await app.fits();
  await app.shot('sheet');
  await app.close();
}

const stories = [
  ['comes back by itself, light', () => comesBackByItself('light')], ['comes back by itself, dark', () => comesBackByItself('dark')],
  ['asks when the fee is not small', () => asksWhenTheFeeIsNotSmall('light')], ['one tap is enough, dark', () => asksWhenTheFeeIsNotSmall('dark')],
  ['waits for lower fees, light', () => waitsForLowerFees('light')], ['waits for lower fees, dark', () => waitsForLowerFees('dark')],
  ['stays quiet', staysQuiet],
  ['German', () => speaks('de', { line: /^Etwa ₿\s?17\.500 zurückholen$/, button: 'Zurückholen', why: 'Was ist passiert?' })],
  ['Spanish', () => speaks('es', { line: /^Recuperar unos ₿\s?17\.500$/, button: 'Recuperarlo', why: '¿Qué ha pasado?' })],
];
const failed = [];
const queue = stories.filter(([name]) => name.includes(process.env.MOVED_FUNDS_ONLY || ''));
await Promise.all(Array.from({ length: 3 }, async () => {
  while (queue.length) {
    const [name, story] = queue.shift();
    try { await story(); console.log('✓', name); } catch (error) { failed.push(name); console.error('✗', name, '\n', error.stack?.slice(0, 1200)); }
  }
}));
await browser.close();
if (failed.length) process.exit(1);
console.log('Moved funds: all stories pass, pictures in', output);
