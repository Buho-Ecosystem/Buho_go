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
    if (url.origin === base && url.pathname === '/src/utils/inAppBrowser.js') {
      return route.fulfill({ contentType: 'application/javascript', body:
        'export const openInAppBrowser = url => window.opened.push(url);' });
    }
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
    window.opened = [];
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
  await page.screenshot({
    path: output + '/' + name + '-' + theme + '.png',
    // Never publish the words, even for these synthetic test wallets.
    style: '.recovery-word-tile > span:last-child { -webkit-text-security: disc !important; }',
  });
};

async function requireBackup(page, multiple = false) {
  await page.evaluate(multiple => {
    window.wallet.wallets[0].metadata.hasBackedUp = false;
    if (multiple) window.wallet.wallets.push({
      id: 'other', type: 'arkade', name: 'Other',
      connectionData: { encryptedMnemonic: 'x' }, metadata: { hasBackedUp: false },
    });
    window.wallet.getMnemonicForWallet = async () =>
      Array.from({ length: 12 }, (_, i) => 'demo' + String(i + 1).padStart(2, '0')).join(' ');
  }, multiple);
}

async function checkBackup(page, theme, expectedWallet = 'Spark') {
  const card = page.locator('.pin-backup');
  const action = card.locator('.recovery-primary');
  await card.waitFor();
  assert.ok(await action.isDisabled());
  await card.locator('.recovery-acknowledgement').click();
  await shot(page, 'backup', theme);
  await action.click();
  await card.locator('.recovery-words').waitFor();
  assert.equal(await card.locator('.recovery-word-tile').count(), 12);
  assert.ok((await card.locator('.recovery-paper-label').innerText()).includes(expectedWallet));
  await shot(page, 'write', theme);
  await action.click();
  const word = i => card.getByRole('button', { name: 'demo' + String(i).padStart(2, '0'), exact: true });
  await word(2).click();
  await card.locator('.chip-error').waitFor();
  assert.equal(await card.locator('.chip-selected').count(), 0);
  for (let i = 1; i <= 12; i++) {
    assert.ok(await action.isDisabled());
    await word(i).click();
    if (i === 4) await shot(page, 'check', theme);
  }
  assert.equal(await page.locator('.wallet-pin').count(), 0);
  await action.click();
  await card.locator('.recovery-body--done').waitFor();
  assert.equal(await card.locator('.recovery-word-tile').count(), 0);
  assert.ok(!(await saved(page)).walletPinId);
  await shot(page, 'verified', theme);
  await action.click();
}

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
  assert.ok(await guide.evaluate(el => el.scrollHeight <= el.clientHeight), 'Restore choices fit without scrolling');
  const choices = guide.locator('.route-choice');
  const steps = guide.locator('.steps:visible');
  assert.equal(await choices.count(), 3);
  assert.equal(await steps.count(), 0);
  for (const [index, name] of ['web', 'phone', 'recover'].entries()) {
    await choices.nth(index).click();
    assert.equal(await steps.count(), 1);
    assert.equal(await steps.getAttribute('id'), 'steps-' + name);
    if (['light', 'dark'].includes(label)) {
      if (name === 'recover') assert.match(await steps.innerText(), /Spark funds/);
      else assert.match(await steps.innerText(), /More ways to start.*Restore from backup/s);
    }
    assert.ok(await steps.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight + 1));
    await shot(page, name, label);
    if (name !== 'phone') await steps.locator('button').click();
    else assert.equal(await steps.locator('button').count(), 0);
  }
  assert.deepEqual(await page.evaluate(() => window.opened), ['https://go.mybuho.de/', 'https://recover.mybuho.de/']);
  await choices.last().click();
  assert.equal(await steps.count(), 0);
  await back.click();
  await check('start');
  await secondary.click();
  await guide.locator('#missing-words').waitFor();
  assert.equal(await secondary.getAttribute('aria-expanded'), 'true');
  assert.equal(await guide.getAttribute('data-view'), 'start');
  await shot(page, 'missing', label);
  await guide.locator('summary').click();
  await guide.locator('details[open] p').first().waitFor();
  await secondary.click();
  assert.equal(await guide.locator('#missing-words:visible').count(), 0);
  await primary.click();
  await check('restore');
  assert.equal(await steps.count(), 0);
  await secondary.click();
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
    await page.evaluate(() => { window.canUnlock = false; });
    await requireBackup(page);
    await row(page).click();
    await slider(page, 0).click();
    await page.locator('.recovery-nav').click();
    await page.locator('.recovery-card').waitFor({ state: 'detached' });
    assert.ok(!(await saved(page)).walletPinId);
    assert.equal(await page.evaluate(() => window.wallet.wallets[0].metadata.hasBackedUp), false);
    await sheet(page).getByRole('radio').nth(1).click();
    await checkBackup(page, theme);
    assert.equal((await saved(page)).wallets[0].metadata.hasBackedUp, true);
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
    // Both independent phrases must be checked before the phone lock can be replaced.
    await requireBackup(page, true);
    await sheet(page).locator('.settings-row').last().click();
    await sheet(page).locator('.settings-row').nth(1).click();
    const pin = page.locator('.wallet-pin');
    await checkBackup(page, locale);
    await page.locator('.pin-backup .recovery-acknowledgement').waitFor();
    assert.equal(await pin.count(), 0);
    assert.deepEqual((await saved(page)).wallets.map(w => w.metadata.hasBackedUp), [true, false]);
    await checkBackup(page, locale + '-arkade', 'Arkade');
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
