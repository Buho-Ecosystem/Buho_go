// Run against Quasar dev. Device authentication and credential storage are simulated. Never use
// a real wallet or a real payment in this check.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const base = process.env.LOCK_SHEET_BASE_URL || 'http://127.0.0.1:9017';
const output = process.env.LOCK_SHEET_OUTPUT || 'output/wallet-protection';
await mkdir(output, { recursive: true });

const DEVICE_AUTH = `
export const devicePromptActive = () => false;
export const isBiometricAvailable = async () => ({ available: window.canUnlock });
export const verifyDevice = reason => authenticate({ reason });
export async function authenticate({ reason }) {
  window.requests.push(reason);
  return window.approve;
}`;

const browser = await chromium.launch({ headless: true });
const errors = [];

async function openSettings(theme, locale = 'en-US', width = 390, height = 844) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === base && url.pathname === '/src/utils/biometric.js') {
      return route.fulfill({ contentType: 'application/javascript', body: DEVICE_AUTH });
    }
    if (url.origin === base || ['api.iconify.design', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**', socket => {
    if (new URL(socket.url()).host === new URL(base).host) socket.connectToServer(); else socket.close();
  });
  await page.addInitScript(({ theme, locale }) => {
    window.__AUDIT__ = { theme, noExitMonitor: true };
    window.requests = [];
    window.canUnlock = window.approve = true;
    localStorage.setItem('buhoGO_language', locale);
    const wallets = [{ id: 'main', name: 'Main', type: 'spark', connectionData: { accountNumber: 0, network: 'MAINNET', encryptedMnemonic: 'x' }, metadata: { cachedBalance: 412000, hasBackedUp: true } }];
    localStorage.setItem('buhoGO_wallet_store', JSON.stringify({ wallets, activeWalletId: 'main', biometricsEnabled: false, sparkModelVersion: 2, preferredFiatCurrency: 'EUR' }));
  }, { theme, locale });
  await page.goto(base + '/#/settings');
  await page.locator('.settings-page').waitFor();
  await page.evaluate(async () => {
    const { useWalletStore } = await import('/src/stores/wallet.js');
    // Use the real PIN derivation, retry state and dialog with memory-only
    // storage standing in for the native Keychain / Keystore.
    const { walletPinVault, walletPins } = await import('/src/services/walletPin.js');
    const entries = new Map();
    Object.assign(walletPins, walletPinVault({
      setCredentials: async record => entries.set(record.server, record),
      getCredentials: async ({ server }) => entries.get(server),
      deleteCredentials: async ({ server }) => entries.delete(server),
    }));
    window.wallet = useWalletStore();
    window.wallet.connectionStates = { main: { connected: true } };
    window.Capacitor.isNativePlatform = () => true;
    await document.fonts.ready;
  });
  return page;
}

const row = page => page.locator('[data-audit="settings-protection"]');
const sheet = page => page.locator('.protection-card');
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('buhoGO_wallet_store')));
async function pick(page, index) {
  await row(page).click();
  const options = sheet(page).getByRole('radio');
  await options.nth(index).click();
  assert.equal(await options.nth(index).getAttribute('aria-checked'), 'true');
  await page.waitForTimeout(350);
}

try {
  for (const theme of ['light', 'dark']) {
    const page = await openSettings(theme);
    const save = sheet(page).locator('.form-sheet-primary');
    assert.match(await row(page).innerText(), /Off/);
    await pick(page, 1);
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    await page.screenshot({ path: output + '/choose-' + theme + '.png' });
    await save.click();
    await sheet(page).waitFor({ state: 'detached' });
    assert.match(await row(page).innerText(), /When sending/);
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    assert.equal((await saved(page)).biometricsEnabled, false);
    await page.evaluate(() => window.scrollBy(0, 144));
    await page.waitForTimeout(300);
    await page.screenshot({ path: output + '/settings-' + theme + '.png' });

    await pick(page, 0);
    await page.evaluate(() => { window.approve = false; });
    await save.click();
    await sheet(page).getByRole('alert').waitFor();
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    await page.evaluate(() => { window.canUnlock = false; });
    await save.click();
    await sheet(page).getByText(/Check your phone/).waitFor();
    assert.equal(await page.evaluate(() => window.wallet.walletProtection), 'sending');
    await sheet(page).locator('.sheet-nav-icon').click();
    await sheet(page).waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.requests.length), 2);

    await page.evaluate(() => { window.canUnlock = window.approve = true; });
    await pick(page, 2);
    await save.click();
    await sheet(page).waitFor({ state: 'detached' });
    assert.equal((await saved(page)).biometricsEnabled, true);
    assert.equal((await saved(page)).spendingCheckEnabled, false);
    assert.match(await row(page).innerText(), /When opening/);
    await page.close();
  }

  for (const theme of ['light', 'dark']) {
    const page = await openSettings(theme);
    const pin = page.locator('.wallet-pin');
    const enter = async digits => {
      for (const digit of digits) await pin.getByRole('button', { name: digit, exact: true }).click();
    };
    const save = sheet(page).locator('.form-sheet-primary');
    await page.evaluate(() => {
      window.canUnlock = false;
      window.wallet.wallets[0].metadata.hasBackedUp = false;
    });
    await pick(page, 1);
    assert.match(await save.innerText(), /Check recovery words/);
    await page.screenshot({ path: output + '/backup-' + theme + '.png' });
    await save.click();
    await page.locator('.recovery-card').waitFor();
    await page.locator('.recovery-nav').click();
    await page.locator('.recovery-card').waitFor({ state: 'detached' });
    assert.ok(!(await saved(page)).walletPinId);
    await page.evaluate(() => { window.wallet.wallets[0].metadata.hasBackedUp = true; });
    await save.click();
    await pin.getByText('Choose a 6-digit PIN').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: output + '/create-' + theme + '.png' });
    await enter('083912');
    await enter('083911');
    await pin.getByText(/didn’t match/).waitFor();
    await enter('083912');
    await enter('083912');
    await sheet(page).waitFor({ state: 'detached' });
    const first = (await saved(page)).walletPinId;
    assert.ok(first);
    assert.equal(JSON.stringify(await saved(page)).includes('083912'), false);
    await page.evaluate(() => { window.payment = window.wallet.authorizeSpending(undefined, '₿ 2,500 to Anna from Main'); });
    await pin.getByText('Confirm payment').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: output + '/pay-' + theme + '.png' });
    await pin.getByText('Forgot your PIN?').click();
    await pin.getByText('Back to PIN').waitFor();
    await page.screenshot({ path: output + '/help-' + theme + '.png' });
    await pin.locator('.sheet-nav-icon').click();
    assert.equal(await page.evaluate(() => window.payment), false);
    await row(page).click();
    await sheet(page).getByText('Change PIN').click();
    await enter('083912');
    await pin.getByText('Choose a 6-digit PIN').waitFor();
    await enter('610382');
    await enter('610382');
    await sheet(page).waitFor({ state: 'detached' });
    assert.notEqual((await saved(page)).walletPinId, first);
    await pick(page, 2);
    await save.click();
    await enter('610382');
    await sheet(page).waitFor({ state: 'detached' });
    await page.evaluate(() => {
      let instance = document.querySelector('.settings-page').__vueParentComponent;
      while (instance && instance.type.name !== 'App') instance = instance.parent;
      instance.proxy.locked = true;
      instance.proxy.promptUnlock();
    });
    await pin.locator('.sheet-nav-icon').click();
    await page.locator('.biometric-lock-btn').click();
    await enter('610382');
    await page.locator('.biometric-lock').waitFor({ state: 'detached' });
    await pick(page, 0);
    await save.click();
    await enter('083912');
    await pin.getByText('Incorrect PIN').waitFor();
    await enter('610382');
    await sheet(page).waitFor({ state: 'detached' });
    assert.ok(!(await saved(page)).walletPinId);
    assert.equal((await saved(page)).spendingCheckEnabled, false);
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    await page.close();
  }

  for (const locale of ['de', 'es']) {
    const page = await openSettings('dark', locale, 320, 568);
    await pick(page, 1);
    assert.ok(await sheet(page).evaluate(el => el.scrollWidth <= el.clientWidth));
    await sheet(page).locator('.form-sheet-primary').click();
    await sheet(page).waitFor({ state: 'detached' });
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('Wallet protection passed in both themes and on narrow screens in German and Spanish.');
} finally {
  await browser.close();
}
