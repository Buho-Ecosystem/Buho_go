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
const slider = (page, index) => sheet(page).getByRole('switch').nth(index);
const close = async page => {
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await sheet(page).waitFor({ state: 'detached' });
};
const shot = async (page, name, theme) => {
  await page.waitForTimeout(380);
  await page.screenshot({ path: output + '/' + name + '-' + theme + '.png' });
};

async function checkRecovery(page, label) {
  const guide = page.locator('.pin-recovery');
  const help = page.locator('.wallet-pin .form-sheet-cancel');
  const back = guide.locator('header button');
  const primary = guide.locator('footer .form-sheet-primary');
  const secondary = guide.locator('footer .secondary');
  const check = async (view, shotName) => {
    await guide.locator('h2:focus').waitFor();
    assert.equal(await guide.getAttribute('data-view'), view);
    assert.equal(await guide.locator('input, textarea, .pin-key').count(), 0);
    assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth));
    if (shotName) await shot(page, shotName, label);
  };
  await help.click();
  await check('start', 'help');
  await primary.click();
  await check('restore', 'restore');
  if (['light', 'dark'].includes(label)) {
    assert.match(await guide.innerText(), /More ways to start.*Restore from backup/s);
  }
  await back.click();
  await check('start');
  await secondary.click();
  await check('missing', 'missing');
  await guide.locator('summary').click();
  await guide.locator('details[open] p').first().waitFor();
  await primary.click();
  await check('restore');
  await primary.click();
  await help.waitFor();
  assert.ok(await help.evaluate(el => document.activeElement === el));
  assert.equal(await page.locator('.pin-dot-filled').count(), 0);
}

try {
  for (const theme of ['light', 'dark']) {
    const page = await openSettings(theme);
    assert.match(await row(page).innerText(), /Off/);
    await row(page).click();
    await shot(page, 'off', theme);
    await slider(page, 0).click();
    await sheet(page).getByText('Phone lock').waitFor();
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    const methods = sheet(page).getByRole('radio');
    assert.equal(await methods.count(), 2);
    assert.equal(await sheet(page).getByRole('radio', { checked: true }).count(), 0);
    await methods.first().click();
    await slider(page, 0).waitFor();
    assert.equal(await slider(page, 0).getAttribute('aria-checked'), 'true');
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    assert.equal((await saved(page)).biometricsEnabled, false);
    await shot(page, 'choose', theme);
    await sheet(page).getByText('Verify with').click();
    assert.equal(await sheet(page).getByRole('radio', { checked: true }).count(), 1);
    assert.equal(await methods.first().getAttribute('aria-checked'), 'true');
    await shot(page, 'method', theme);
    await close(page);
    assert.match(await row(page).innerText(), /When sending/);
    await page.evaluate(() => window.scrollBy(0, 144));
    await shot(page, 'settings', theme);

    await row(page).click();
    await page.evaluate(() => { window.approve = false; });
    await slider(page, 0).click();
    await sheet(page).getByRole('alert').waitFor();
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    await page.evaluate(() => { window.canUnlock = false; });
    await slider(page, 0).click();
    await sheet(page).getByText(/Check your phone/).waitFor();
    assert.equal(await slider(page, 0).getAttribute('aria-checked'), 'true');
    assert.equal(await page.evaluate(() => window.requests.length), 2);

    await page.evaluate(() => { window.canUnlock = window.approve = true; });
    await slider(page, 1).click();
    assert.equal((await saved(page)).biometricsEnabled, true);
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    assert.match(await row(page).innerText(), /App & payments/);
    await slider(page, 0).click();
    await close(page);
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
    await row(page).click();
    await slider(page, 0).click();
    assert.match(await save.innerText(), /Check recovery words/);
    await shot(page, 'backup', theme);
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
    await slider(page, 0).waitFor();
    await close(page);
    const first = (await saved(page)).walletPinId;
    assert.ok(first);
    assert.equal(JSON.stringify(await saved(page)).includes('083912'), false);
    await page.evaluate(() => { window.payment = window.wallet.authorizeSpending(undefined, '₿ 2,500 to Anna from Main'); });
    await pin.getByText('Confirm payment').waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: output + '/pay-' + theme + '.png' });
    await enter('08');
    await checkRecovery(page, theme);
    assert.equal((await saved(page)).walletPinId, first);
    await pin.getByText('Enter your BuhoGO PIN').waitFor();
    assert.equal(await pin.locator('.pin-dot-filled').count(), 0);
    await pin.locator('.sheet-nav-icon').click();
    assert.equal(await page.evaluate(() => window.payment), false);
    await row(page).click();
    await sheet(page).getByText('Verify with').click();
    assert.equal(await sheet(page).getByRole('radio', { checked: true }).count(), 1);
    assert.equal(await sheet(page).getByRole('radio').nth(1).getAttribute('aria-checked'), 'true');
    await sheet(page).getByText('Change PIN').click();
    await enter('083912');
    await pin.getByText('Choose a 6-digit PIN').waitFor();
    await enter('610382');
    await enter('610382');
    await slider(page, 0).waitFor();
    assert.notEqual((await saved(page)).walletPinId, first);
    await slider(page, 1).click();
    await enter('610382');
    await pin.waitFor({ state: 'detached' });
    await close(page);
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
    await row(page).click();
    await slider(page, 1).click();
    await enter('610382');
    await pin.waitFor({ state: 'detached' });
    assert.ok((await saved(page)).walletPinId);
    await slider(page, 0).click();
    await enter('083912');
    await pin.getByText('Incorrect PIN').waitFor();
    await enter('610382');
    await pin.waitFor({ state: 'detached' });
    await close(page);
    assert.ok(!(await saved(page)).walletPinId);
    assert.equal((await saved(page)).spendingCheckEnabled, false);
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    await page.close();
  }

  for (const locale of ['de', 'es']) {
    const page = await openSettings('dark', locale, 320, 568);
    await row(page).click();
    await slider(page, 0).click();
    assert.ok(await sheet(page).evaluate(el => el.scrollWidth <= el.clientWidth));
    await sheet(page).locator('.settings-row').first().click();
    await slider(page, 0).waitFor();
    assert.ok(await sheet(page).evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal((await saved(page)).spendingCheckEnabled, true);
    await shot(page, 'choose', locale);
    // Pick the private method even with a working phone lock.
    await sheet(page).locator('.settings-row').last().click();
    await sheet(page).locator('.settings-row').nth(1).click();
    const pin = page.locator('.wallet-pin');
    for (const digit of '010203010203') await pin.getByRole('button', { name: digit, exact: true }).click();
    await slider(page, 0).waitFor();
    await sheet(page).locator('.sheet-nav-icon').click();
    await sheet(page).waitFor({ state: 'detached' });
    await page.evaluate(() => { window.payment = window.wallet.authorizeSpending(); });
    await checkRecovery(page, locale);
    await pin.locator('.sheet-nav-icon').click();
    assert.equal(await page.evaluate(() => window.payment), false);

    // Replacing a PIN with the phone lock only takes effect if both checks succeed.
    await row(page).click();
    await sheet(page).locator('.settings-row').last().click();
    const methods = sheet(page).getByRole('radio');
    const active = sheet(page).getByRole('radio', { checked: true });
    assert.equal(await active.count(), 1);
    assert.equal(await methods.nth(1).getAttribute('aria-checked'), 'true');
    for (const approve of [false, true]) {
      await page.evaluate(value => { window.approve = value; }, approve);
      await methods.first().click();
      for (const digit of '010203') await pin.getByRole('button', { name: digit, exact: true }).click();
      await pin.waitFor({ state: 'detached' });
      if (approve) {
        await slider(page, 0).waitFor();
        await sheet(page).locator('.settings-row').last().click();
      } else {
        await sheet(page).getByRole('alert').waitFor();
      }
      assert.equal(await active.count(), 1);
      assert.equal(await methods.first().getAttribute('aria-checked'), String(approve));
      assert.equal(!!(await saved(page)).walletPinId, !approve);
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('Wallet protection passed in both themes and on narrow screens in German and Spanish.');
} finally {
  await browser.close();
}
