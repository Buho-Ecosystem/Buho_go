// The support log in the real Vue app (#551): it is filled without anyone
// asking, a secret handed to console.warn never reaches the storage, and
// what was written is still there after the page is loaded afresh (nothing
// in memory survives that, as after a crash or a forced restart).
// The network is closed: nothing is sent anywhere.
// Start `BROWSER=none npx quasar dev --port 9551`, then run this file.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const base = process.env.SUPPORT_LOG_BASE_URL || 'http://localhost:9551';
const PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const INVOICE = 'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgq';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
context.setDefaultTimeout(20000);
await context.route('**/*', (route) => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
await context.routeWebSocket(/.*/, (socket) => (new URL(socket.url()).host === new URL(base).host ? socket.connectToServer() : socket.close()));
await context.addInitScript(() => { localStorage.setItem('buhoGO_language', 'en-US'); });
const page = await context.newPage();

const stored = () => page.evaluate(async () => {
  const { supportLog } = await import('/src/services/supportLog.js');
  await supportLog().flush();
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('buhoGO-support');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('segments');
      const values = tx.objectStore('segments').getAll();
      tx.oncomplete = () => { db.close(); resolve(values.result.join('\n')); };
      tx.onabort = () => reject(tx.error);
    };
  });
});

try {
  await page.goto(`${base}/#/`, { timeout: 180000 });
  await page.waitForSelector('#q-app .q-page', { timeout: 180000 });

  // The app's own trouble, with secrets in it, as a careless line of code might write it.
  await page.evaluate(({ phrase, invoice }) => {
    console.warn('restore failed for', phrase);
    console.error('could not pay', invoice, { code: 'NO_ROUTE', memo: 'Rent for Anna' });
    Promise.reject(new Error(`unhandled with ${invoice}`));
  }, { phrase: PHRASE, invoice: INVOICE });
  await page.waitForTimeout(300);

  const before = await stored();
  assert.match(before, /\tinfo\tapp\tstarted /, 'the launch is recorded');
  assert.match(before, /\twarn\tapp\trestore failed for \[removed words\]/, 'the warning is there, written at once');
  assert.match(before, /\terror\tapp\tcould not pay lnbc…\(\d+ chars\) \{code=NO_ROUTE\}/, 'the error is there, with its code');
  assert.match(before, /\tcritical\tapp\tunhandled Error: unhandled with lnbc…/, 'and what nothing caught');
  for (const secret of ['sausage', 'winner thank', INVOICE.slice(0, 30), INVOICE.slice(-30), 'Anna', 'Rent']) {
    assert.equal(before.includes(secret), false, `"${secret}" reached the storage`);
  }

  // Loaded afresh: nothing in memory survives.
  await page.reload();
  await page.waitForSelector('#q-app .q-page', { timeout: 180000 });
  await page.waitForTimeout(300);
  // The protected snapshot intentionally duplicates some physical rows.
  const after = await page.evaluate(async () => {
    const { supportLog } = await import('/src/services/supportLog.js');
    return supportLog().read().map(e => ['' , e.level, e.source, e.text].join('\t')).join('\n');
  });
  assert.ok(after.includes('restore failed for [removed words]'), 'the log is still there after a restart');
  assert.equal((after.match(/\tinfo\tapp\tstarted /g) || []).length, 2, 'and the second launch was added to it');

  // The same lines reach the sheet through the log's own reader.
  const read = await page.evaluate(async () => {
    const { supportLog } = await import('/src/services/supportLog.js');
    return supportLog().read().map((entry) => `${entry.level} ${entry.source} ${entry.text}`);
  });
  assert.ok(read.some((line) => line.startsWith('warn app restore failed for [removed words]')));
  console.log(`support log: ${read.length} lines kept across a restart, no secret in the storage`);
} catch (error) {
  console.error('FAILED', error.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
