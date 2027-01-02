/**
 * "Share BuhoGO" in a browser (issue #499): the sheet from the menu through
 * every way of sending, and the page behind its QR code. Start
 * `npx quasar dev --port 9499`, then run this file. The phone's side
 * (services/nearbyShare.js) is replaced: what the phone can do, and when a
 * download moves, arrives or breaks, is set here. Everything else is the real
 * app; other web addresses are blocked. Pictures land in output/share-app.
 */
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { buildNearbyPage } from '../src/utils/nearbyPage.js';
import english from '../src/i18n/en-US/index.js';

const base = process.env.SHARE_BASE_URL || 'http://localhost:9499';
const output = process.env.SHARE_OUTPUT || new URL('../output/share-app', import.meta.url).pathname;
await mkdir(output, { recursive: true });

/** Stands in for the phone. Each sending waits until the check lets it go on. */
const PHONE = `
const phone = window.__phone;
const later = (name) => new Promise((resolve, reject) => { phone[name] = { resolve, reject }; });
export const nearbyWays = async () => phone.ways;
export const sendWith = (way) => { phone.calls.push(way); return later('sending'); };
export const openDirectWifi = async (site, events) => {
  phone.calls.push('wifi');
  phone.events = events;
  if (phone.wifiError) throw Object.assign(new Error('no'), { code: phone.wifiError });
  return { joinCode: 'WIFI:T:WPA;S:AndroidShare_4821;P:k7m2x9qpw4t8r3n;;', name: 'AndroidShare_4821', password: 'k7m2x9qpw4t8r3n',
    pageUrl: 'http://10.100.109.77:8080', stop: () => phone.calls.push('wifi closed') };
};
export const cancelDirectWifi = () => phone.calls.push('wifi cancelled');
export const openAppSettings = async () => { phone.calls.push('settings'); };
`;

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';

const browser = await chromium.launch({ headless: true });
const errors = [];
const pass = (name) => console.log(`  ✓ ${name}`);

async function launch({ ways = [], theme = 'light', locale = 'en-US', width = 390, height = 844, userAgent, path = '/#/wallet', wifiError = '', reducedMotion = 'no-preference' } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, userAgent, reducedMotion });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/src/services/nearbyShare.js') return route.fulfill({ contentType: 'application/javascript', body: PHONE });
    return route.continue();
  });
  await page.routeWebSocket('**', (socket) => {
    if (new URL(socket.url()).host === new URL(base).host) socket.connectToServer(); else socket.close();
  });
  await page.addInitScript(({ theme, locale, ways, wifiError }) => {
    window.__AUDIT__ = { theme, noExitMonitor: true };
    window.__phone = { ways, wifiError, calls: [] };
    localStorage.setItem('buhoGO_language', locale);
    localStorage.setItem('buho-theme-mode', theme);
    const wallets = [{ id: 'main', name: 'Main', type: 'spark', connectionData: { accountNumber: 0, network: 'MAINNET', encryptedMnemonic: 'x' }, metadata: { cachedBalance: 412000, hasBackedUp: true } }];
    localStorage.setItem('buhoGO_wallet_store', JSON.stringify({ wallets, activeWalletId: 'main', sparkModelVersion: 2, preferredFiatCurrency: 'EUR' }));
  }, { theme, locale, ways, wifiError });
  await page.goto(base + path, { timeout: 60000 });

  const sheet = page.locator('.share-app');
  const at = (step) => sheet.locator(`[data-step="${step}"]`).waitFor();
  return {
    page, sheet, at,
    shot: (name) => page.screenshot({ path: `${output}/${name}.png` }),
    tap: (name) => sheet.getByRole('button', { name }).click(),
    phone: (run, arg) => page.evaluate(run, arg),
    calls: () => page.evaluate(() => window.__phone.calls),
    /** The whole step fits above the fold: nothing to scroll to. */
    fits: () => sheet.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    async open() {
      await page.locator('[aria-expanded="false"]').first().click();
      await page.locator('.menu-door').filter({ hasText: /buhogo/i }).click();
      await at('code');
      await page.locator('.menu-surface').waitFor({ state: 'detached' });
      await page.waitForTimeout(300);
    },
  };
}

async function quickShare() {
  const app = await launch({ ways: ['quickShare', 'localSend', 'wifi'] });
  await app.open();
  assert.match(await app.sheet.innerText(), /go\.mybuho\.de\/get/);
  assert.ok(await app.fits(), 'the first screen needs no scrolling');
  await app.shot('01-share');
  await app.tap(/Send BuhoGO nearby/);
  await app.at('ways');
  await app.page.waitForTimeout(2200); // the logo lifts once and waits
  await app.shot('02-ways');
  pass('the sheet opens on the code, and nearby starts with Quick Share');

  await app.tap('Send with Quick Share');
  await app.at('handoff');
  await app.shot('03-handoff');
  await app.phone(() => window.__phone.sending.resolve());
  await app.at('ask');
  await app.page.waitForTimeout(500);
  await app.shot('04-ask');
  await app.tap('No, send it another way');
  await app.at('ways');
  await app.sheet.getByRole('button', { name: 'Send with LocalSend' }).waitFor();
  assert.match(await app.sheet.locator('.share-app__others').innerText(), /Direct Wi\u2011Fi[\s\S]*Quick Share/, 'a way that failed moves to the end');
  await app.page.waitForTimeout(1900);
  await app.shot('05-another-way');
  pass('Quick Share ends on a question, and a way that failed moves to the end');

  await app.tap('Send with LocalSend');
  await app.phone(() => window.__phone.sending.resolve());
  await app.at('ask');
  await app.tap('Yes, it arrived');
  await app.at('arrived');
  await app.page.waitForTimeout(1300);
  await app.shot('06-arrived');
  await app.tap("It doesn't install");
  await app.at('installHelp');
  await app.shot('07-install-help');
  await app.tap('Show the QR code instead');
  await app.at('code');
  await app.tap(/Send BuhoGO nearby/);
  await app.tap(/Direct/);
  await app.at('join');
  assert.deepEqual(await app.calls(), ['quickShare', 'localSend', 'wifi']);
  pass('LocalSend, the install help and the way back to the code');
  await app.page.close();
}

async function withoutGoogle() {
  const app = await launch({ ways: ['wifi'] });
  await app.open();
  await app.tap(/Send BuhoGO nearby/);
  await app.at('ways');
  assert.doesNotMatch(await app.sheet.innerText(), /Quick Share|LocalSend/);
  await app.page.waitForTimeout(2200);
  await app.shot('10-without-google');
  for (const step of ['ways', 'code']) {
    await app.tap('Done');
    await app.sheet.waitFor({ state: 'detached' });
    await app.open();
    if (step === 'ways') continue;
    await app.tap(/Send BuhoGO nearby/);
    await app.at('ways');
  }
  pass('the sheet closes from any screen and opens on the code again');
  await app.tap('Connect the phones');
  await app.at('join');
  assert.ok(await app.fits());
  await app.page.waitForTimeout(300);
  await app.shot('11-join');
  await app.page.mouse.click(195, 30);
  await app.page.waitForTimeout(300);
  await app.at('join');
  await app.tap('Next');
  await app.at('page');
  await app.page.waitForTimeout(300);
  await app.shot('12-page');
  await app.tap("It doesn't open");
  await app.at('pageHelp');
  assert.match(await app.sheet.innerText(), /AndroidShare_4821[\s\S]*k7m2x9qpw4t8r3n[\s\S]*10\.100\.109\.77:8080/);
  await app.shot('13-page-help');
  pass('a phone without Google goes straight to Direct Wi-Fi, and a stray tap does not end it');

  await app.phone(() => window.__phone.events.onProgress(0.2, 9.4e6, 47e6));
  await app.at('sending');
  await app.phone(() => window.__phone.events.onInterrupted());
  await app.phone(() => window.__phone.events.onProgress(0.44, 20.7e6, 47e6));
  await app.page.waitForTimeout(2300);
  assert.match(await app.sheet.innerText(), /44%[\s\S]*21 of 47 MB/, 'a browser that restarts its download shows no interruption');
  await app.shot('14-sending');
  await app.phone(() => window.__phone.events.onInterrupted());
  await app.at('page');
  assert.match(await app.sheet.innerText(), /The download stopped/);
  await app.shot('15-interrupted');
  await app.phone(() => { window.__phone.events.onProgress(1, 47e6, 47e6); window.__phone.events.onArrived(); });
  await app.at('arrived');
  assert.deepEqual(await app.calls(), ['wifi', 'wifi closed'], 'the Wi-Fi ends once the app has arrived');
  await app.tap('Done');
  await app.sheet.waitFor({ state: 'detached' });
  pass('real progress, a broken download and the arrival');
  await app.page.close();
}

async function refusals() {
  for (const [code, text] of [['PERMISSION', /needs your permission/], ['BUSY', /hotspot/], ['LOCATION_OFF', /Switch on Location/], ['FAILED', /Try another way/]]) {
    const app = await launch({ ways: ['wifi'], wifiError: code });
    await app.open();
    await app.tap(/Send BuhoGO nearby/);
    await app.tap('Connect the phones');
    await app.sheet.getByRole('alert').filter({ hasText: text }).waitFor();
    if (code === 'PERMISSION') {
      await app.shot('16-permission');
      await app.tap('Open settings');
      assert.deepEqual(await app.calls(), ['wifi', 'settings']);
    }
    await app.page.close();
  }
  pass('a Wi-Fi that does not open says what to do');
}

async function looks() {
  const dark = await launch({ ways: ['quickShare', 'localSend', 'wifi'], theme: 'dark' });
  await dark.open();
  await dark.shot('20-share-dark');
  await dark.tap(/Send BuhoGO nearby/);
  await dark.page.waitForTimeout(2200);
  await dark.shot('21-ways-dark');
  await dark.tap(/Direct/);
  await dark.at('join');
  await dark.phone(() => window.__phone.events.onProgress(0.62, 29.1e6, 47e6));
  await dark.at('sending');
  await dark.page.waitForTimeout(900);
  await dark.shot('22-sending-dark');
  await dark.page.close();

  for (const locale of ['de', 'es']) {
    const app = await launch({ ways: ['quickShare', 'localSend', 'wifi'], locale, width: 360, height: 740 });
    await app.open();
    await app.shot(`23-share-${locale}`);
    await app.sheet.locator('.share-app__tile').click();
    await app.page.waitForTimeout(2200);
    await app.shot(`24-ways-${locale}`);
    await app.page.close();
  }

  const small = await launch({ ways: ['quickShare', 'wifi'], width: 320, height: 568, reducedMotion: 'reduce' });
  await small.page.locator('[aria-expanded="false"]').first().click();
  await small.page.waitForTimeout(300);
  await small.shot('25-menu-small');
  await small.page.locator('.menu-door').filter({ hasText: /buhogo/i }).click();
  await small.at('code');
  await small.page.waitForTimeout(500);
  await small.shot('26-share-small');
  await small.page.close();
  pass('dark, German, Spanish and the smallest phone');

  const web = await launch();
  await web.open();
  assert.equal(await web.sheet.locator('.share-app__tile').count(), 0, 'nothing nearby where the phone cannot send');
  await web.shot('27-share-iphone-web');
  await web.page.close();
  pass('without a way to send, Share link is the main button');
}

async function downloadPage() {
  const visits = { android: { userAgent: ANDROID }, iphone: { userAgent: IPHONE }, computer: { width: 1100, height: 800 } };
  for (const [name, device] of Object.entries(visits)) {
    const visit = await launch({ ...device, path: '/get' });
    await visit.page.getByRole('heading', { name: 'Get BuhoGO' }).waitFor();
    const text = await visit.page.locator('.get-app').innerText();
    const stores = await visit.page.locator('[data-audit="store-play"]').count();
    assert.equal(stores, name === 'iphone' ? 0 : 1);
    if (name === 'iphone') assert.match(text, /isn't in the App Store yet/);
    if (name === 'android') assert.match(await visit.page.getByRole('link', { name: 'Open BuhoGO' }).getAttribute('href'), /^intent:\/\/open#Intent;scheme=buhogo;package=mybuho\.buhogo;/);
    await visit.shot(`30-get-${name}`);
    await visit.page.close();
  }
  pass('the page behind the code offers what works on each phone');

  // The page a friend gets over Direct Wi-Fi, from a small server like the phone's.
  const { page: html, files } = buildNearbyPage((key, values = {}) => english[key].replace(/\{(\w+)\}/g, (_, name) => values[name]), 'en-US');
  const phone = createServer(async (request, response) => {
    if (request.url === '/') response.setHeader('content-type', 'text/html; charset=utf-8').end(html.replace('{app}', '/BuhoGO-1.11.0.apk'));
    else if (files[request.url]) response.end(await readFile(new URL(`../public${files[request.url]}`, import.meta.url)));
    else response.setHeader('content-disposition', 'attachment').end('app');
  });
  await new Promise((resolve) => { phone.listen(0, '127.0.0.1', resolve); });
  for (const [name, userAgent] of [['android', ANDROID], ['iphone', IPHONE]]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, userAgent });
    page.on('pageerror', (error) => errors.push(error.message));
    const download = name === 'android' ? page.waitForEvent('download', { timeout: 8000 }) : null;
    await page.goto(`http://127.0.0.1:${phone.address().port}/`);
    if (download) assert.equal((await download).suggestedFilename(), 'BuhoGO-1.11.0.apk');
    else await page.getByText('This download is for Android').waitFor();
    await page.screenshot({ path: `${output}/31-friend-${name}.png` });
    await page.close();
  }
  phone.close();
  pass("the friend's page starts the download on Android and explains itself on an iPhone");
}

try {
  await Promise.all([quickShare(), withoutGoogle(), refusals()]);
  await Promise.all([looks(), downloadPage()]);
  assert.deepEqual(errors, []);
  console.log('Share BuhoGO: all checks passed');
} finally {
  await browser.close();
}
