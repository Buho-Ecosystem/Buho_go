/** Controlled UI check for what a payment link says it is for: paid from the Send field, then read on Home, in History
 * and in Transaction Details. Start `npx quasar dev --port 9117` first (or set DESCRIPTION_BASE_URL). The wallet's
 * server and the payment service are stand-ins and every other request is blocked: no keys, invoices or money are used.
 * Screenshots go to DESCRIPTION_OUTPUT. */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { bech32 } from 'bech32';
import { invoiceFor } from '../src/utils/__tests__/lnurlPayFixtures.js';

const base = process.env.DESCRIPTION_BASE_URL || 'http://localhost:9117';
const output = process.env.DESCRIPTION_OUTPUT || '/private/tmp/payment-description-review';
await mkdir(output, { recursive: true });

const TEXT = 'ESP32-ORANGE🟠';
const METADATA = String.raw`[["text/plain", "ESP32-ORANGE\ud83d\udfe0"]]`;
const WEB_TEXT = `Order 42: https://shop.example/orders/${'a1b2c3d4'.repeat(8)}?ref=buhogo`;
const lnurlOf = (url) => bech32.encode('lnurl', bech32.toWords(new TextEncoder().encode(url)), 16384);
const hashOf = (n) => n.toString(16).padStart(2, '0').repeat(32);

/** A fixture invoice with its own payment hash, so each payment is its own (`p` is the first field after the time). */
function invoiceWithHash(sats, hash) {
  const { prefix, words } = bech32.decode(invoiceFor(sats), 4096);
  const own = bech32.toWords(Uint8Array.from(hash.match(/../g), (byte) => parseInt(byte, 16)));
  return bech32.encode(prefix, [...words.slice(0, 10), ...own, ...words.slice(10 + own.length)], 4096);
}

const now = Math.floor(Date.now() / 1000);
const record = (hash, sats, memo, time, bolt11 = null) => ({
  payment_hash: hash, checking_id: hash, amount: sats * 1000, fee: 0, memo, time, created_at: time,
  bolt11, preimage: null, status: 'success', pending: false, extra: {},
});
// What the wallet already lists, newest first.
const payments = [record(hashOf(0x31), 12500, 'Dinner split', now - 7200), record(hashOf(0x32), -4200, 'Flowers', now - 14400)];
// The invoice carries only a hash of the text, or the metadata itself; the last link may be kept and paid again.
const LINKS = {
  hash: { sats: 210, hash: hashOf(0x41), memo: '', metadata: METADATA },
  raw: { sats: 210, hash: hashOf(0x42), memo: METADATA, metadata: METADATA },
  reusable: { sats: 350, hash: hashOf(0x43), memo: '', metadata: '[["text/plain","Corner Coffee"]]', disposable: false },
  web: { sats: 420, hash: hashOf(0x44), memo: '', metadata: JSON.stringify([['text/plain', WEB_TEXT]]) },
};
const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: JSON.stringify(body) });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const errors = [];
page.on('pageerror', (error) => { if (!/reading 'send'/.test(error.message)) errors.push(error.message); });
await page.route('**/*', (route) => {
  const request = route.request();
  const url = new URL(request.url());
  if (request.method() === 'OPTIONS') return json(route, {});
  if (url.hostname === 'pay.example') {
    const link = LINKS[url.searchParams.get('link')];
    if (url.pathname === '/cb') return json(route, { pr: invoiceWithHash(link.sats, link.hash), routes: [], disposable: link.disposable });
    return json(route, { tag: 'payRequest', callback: `https://pay.example/cb?link=${url.searchParams.get('link')}`, minSendable: link.sats * 1000, maxSendable: link.sats * 1000, metadata: link.metadata });
  }
  if (url.hostname === 'lnbits.example') {
    if (url.pathname === '/api/v1/wallet') return json(route, { id: 'shop', name: 'Main', balance: 184250000 });
    if (url.pathname === '/api/v1/payments' && request.method() === 'POST') {
      const { bolt11 } = request.postDataJSON();
      const link = Object.values(LINKS).find(({ sats, hash }) => invoiceWithHash(sats, hash) === bolt11);
      const paid = record(link.hash, -link.sats, link.memo, Math.floor(Date.now() / 1000), bolt11);
      payments.unshift(paid);
      return json(route, paid);
    }
    if (url.pathname === '/api/v1/payments') return json(route, url.searchParams.get('offset') > 0 ? [] : payments);
    const found = payments.find(({ payment_hash: hash }) => url.pathname === `/api/v1/payments/${hash}`);
    return found ? json(route, { paid: true, preimage: null, details: found }) : json(route, { fee_reserve: 0 });
  }
  return url.origin === base || ['fonts.googleapis.com', 'fonts.gstatic.com', 'api.iconify.design'].includes(url.hostname) ? route.continue() : route.abort();
});
await page.routeWebSocket('**', (socket) => { if (new URL(socket.url()).host === new URL(base).host) socket.connectToServer(); else socket.close(); });
await page.addInitScript(() => {
  window.__AUDIT__ = { theme: 'light', noExitMonitor: true };
  if (localStorage.getItem('buhoGO_language')) return;
  localStorage.setItem('buhoGO_language', 'en-US');
  localStorage.setItem('buhoGO_wallet_store', JSON.stringify({
    wallets: [{ id: 'main', type: 'lnbits', name: 'Main', createdAt: 1, lastUsed: 1, connectionData: { serverUrl: 'https://lnbits.example', adminKey: 'not-a-key', walletId: 'shop' }, metadata: {} }],
    activeWalletId: 'main', biometricsEnabled: false, preferredFiatCurrency: 'USD',
  }));
  localStorage.setItem('buhoGO_wallet_state', JSON.stringify({ activeWalletId: 'main', preferredFiatCurrency: 'USD', connectedWallets: [{ id: 'main', type: 'lnbits', name: 'Main' }] }));
});

const go = (path) => page.evaluate((p) => window.__audit.app.config.globalProperties.$router.push(p), path);
const shot = async (name) => {
  for (const theme of ['light', 'dark']) {
    await page.evaluate((dark) => window.__audit.setDark(dark), theme === 'dark');
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${output}/${name}-${theme}.png` });
  }
  await page.evaluate(() => window.__audit.setDark(false));
};

/** Every form a payment link comes in. */
const FORMS = {
  hash: (url) => lnurlOf(url).toUpperCase(),
  raw: (url) => `lightning:${lnurlOf(url)}`,
  reusable: (url) => url.replace('https:', 'lnurlp:'),
  web: (url) => `lnurl:${lnurlOf(url)}`,
};
/** Pay a link from the Send field: the review opens, and confirming it sends. */
async function pay(name) {
  await page.locator('[data-audit="fab-send"]').click();
  await page.locator('[data-audit="send-input"]').fill(FORMS[name](`https://pay.example/p?link=${name}`));
  const proceed = page.locator('[data-audit="send-continue"]:visible');
  if (await proceed.count() && await proceed.isEnabled()) await proceed.click();
  // A browser confirms with a button, a phone with the slide.
  const send = page.locator('.sheet-card').getByRole('button', { name: 'Send', exact: true });
  await send.waitFor();
  await page.waitForTimeout(500);
  await send.click();
  await page.locator('.confirmation-backdrop').waitFor();
  await page.waitForTimeout(1200);
  await page.locator('.confirmation-backdrop').click({ position: { x: 20, y: 20 } });
  await page.locator('.confirmation-backdrop').waitFor({ state: 'detached' });
  await go('/settings');
  await page.waitForTimeout(500);
  await go('/wallet');
  await page.locator('[data-audit="fab-send"]').waitFor();
  await page.waitForTimeout(900);
}

try {
  await page.goto(`${base}/#/wallet`);
  await page.waitForFunction(() => window.__audit?.app?.config?.globalProperties?.$pinia, null, { timeout: 120000 });
  await page.locator('[data-audit="fab-send"]').waitFor();
  await page.waitForTimeout(1200);

  for (const [name, text] of [['hash', TEXT], ['raw', TEXT], ['reusable', 'Corner Coffee'], ['web', WEB_TEXT]]) {
    const { hash } = LINKS[name];
    await pay(name);
    assert.equal(payments[0].payment_hash, hash, `${name}: paid once, through the wallet`);
    assert.ok((await page.locator('body').innerText()).includes(text), `${name}: Home says what was paid`);
    await shot(`home-${name}`);
    await go(`/transaction/${hash}?wallet=main&direction=outgoing`);
    await page.locator('.hero-amount').waitFor();
    await page.waitForTimeout(500);
    assert.equal((await page.locator('.tx-message-text').innerText()).trim(), `“${text}”`, `${name}: the message in Transaction Details`);
    assert.equal(await page.locator('.tx-message-text a').count(), 0, 'a service\'s words are never a link to tap');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: nothing runs off the screen`);
    await shot(`details-${name}`);
    await go('/wallet');
    await page.locator('[data-audit="fab-send"]').waitFor();
  }

  await go('/transactions');
  await page.locator('.tx-row-title').nth(5).waitFor();
  await page.waitForTimeout(800);
  const titles = (await page.locator('.tx-row-title').allInnerTexts()).map((title) => title.trim());
  assert.deepEqual(titles, [`“${WEB_TEXT}”`, 'Corner Coffee', `“${TEXT}”`, `“${TEXT}”`, '“Dinner split”', '“Flowers”']);
  const list = await page.locator('body').innerText();
  assert.equal(list.split('Corner Coffee').length, 2, 'a name is not repeated as the message under it');
  await shot('history');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('buhoGO_transaction_metadata')));
  for (const name of ['hash', 'raw', 'web']) assert.ok(!/lnurl|pay\.example/i.test(JSON.stringify(saved[`main::${LINKS[name].hash}`])), 'a single-use link is never kept');
  assert.ok(saved[`main::${LINKS.reusable.hash}`].payLink, 'a reusable one still is');
  assert.deepEqual(errors, []);
  console.log(`✓ screenshots: ${output}`);
} catch (error) {
  await page.screenshot({ path: `${output}/failed.png` });
  throw error;
} finally { await browser.close(); }
