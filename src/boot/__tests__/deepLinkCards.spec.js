import * as kioskIntake from '../../services/kioskPaymentIntake.js';
/**
 * src/boot/deep-links.js wiring (issue #301).
 *
 * nostr:npub / nostr:nprofile open the card screen, with or without a wallet,
 * instead of the pay sheet or "Please set up a wallet first". Payment links
 * keep their path. A second tap on the same link, later, is handled.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as routing from '../../utils/deepLinkRouting.js';
import * as paymentLink from '../../utils/paymentLink.js';
import * as nwcIntake from '../../services/nwcConnectionIntake.js';
import * as openActionIntake from '../../services/openActionIntake.js';
import { resetAppLock, setAppLocked } from '../../utils/appLock.js';
import { invoiceAppIntent } from '../../utils/publicProfilePayment.js';
import { profileInvoiceFixture } from '../../../scripts/fixtures/profileInvoice.mjs';

const NPUB = 'npub1az708q3kd9zy6z6f44zav5ygvdwelkzspf6mtusttx47lft2z38sghk0w7';
const NPROFILE = 'nprofile1qqsw308nsgmxj3zdpdy663wk2zyx8mulmpgq5ad47g94n2l044dpgnchl3h4r';

function harness({ activeWallet = null, kiosk = false, paymentActive = false, launchUrl = null, isReady } = {}) {
  const listeners = {};
  const pushes = [];
  const notices = [];
  const shortcutsUsed = [];
  let clock = 10_000;
  const walletStore = { activeWallet, kioskEnabled: kiosk, kioskOwnerAccess: false, pendingDeepLink: null };
  const dependencies = {
    '../services/kioskPaymentIntake.js': kioskIntake,
    './i18n': { i18n: { global: { t: (key) => `t:${key}` } } },
    'quasar/wrappers': { boot: (callback) => callback },
    quasar: { Notify: { create: (n) => notices.push(n) } },
    '@capacitor/core': { Capacitor: { isNativePlatform: () => true } },
    '@capacitor/app': { App: {
      addListener: (name, fn) => { listeners[name] = fn; },
      getLaunchUrl: async () => launchUrl ? { url: launchUrl } : null,
    } },
    '../services/addressRequestIntake.js': { offerAddressRequest: () => false },
    '../services/nwcConnectionIntake.js': nwcIntake,
    '../services/openActionIntake.js': openActionIntake,
    '../services/quickAccess.js': { listenForQuickActions: async fn => { listeners.quickAction = fn; }, reportShortcutUsed: (id) => shortcutsUsed.push(id) },
    '../providers/WalletFactory': {
      parsePaymentDestination: (input) => (input.startsWith('lightning:')
        ? { valid: true, type: input.startsWith('lightning:ln') ? 'lightning_invoice' : 'lightning_address', data: input.slice('lightning:'.length) }
        : { valid: false, type: 'unknown' }),
    },
    '../stores/paymentFlow': { usePaymentFlowStore: () => ({ active: paymentActive }) },
    '../stores/wallet': { useWalletStore: () => walletStore },
    '../utils/walletHydration': { triggerWalletStoreHydration: () => {} },
    '../utils/nostrLookup': { classifyIdentifier: () => null },
    '../utils/deepLinkRouting': {
      cardRouteForDeepLink: routing.cardRouteForDeepLink,
      createDeepLinkDeduper: () => routing.createDeepLinkDeduper({ now: () => clock }),
    },
    '../utils/logRedaction': { redactPaymentInput: () => '(redacted)' },
    '../utils/paymentLink': paymentLink,
  };
  const { code } = transformSync(readFileSync(new URL('../deep-links.js', import.meta.url), 'utf8'), {
    format: 'cjs', supported: { 'dynamic-import': false },
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)((name) => {
    assert.ok(name in dependencies, name); return dependencies[name];
  }, module, module.exports);
  const router = {
    currentRoute: { value: { path: '/' } },
    push: (to) => { pushes.push(to); return Promise.resolve(); },
    ...(isReady ? { isReady } : {}),
  };
  return {
    pushes, notices, walletStore, shortcutsUsed,
    start: () => module.exports.default({ router }),
    open: (url) => listeners.appUrlOpen({ url }),
    quickAction: (url, time) => listeners.quickAction(url, time),
    advance: (ms) => { clock += ms; },
  };
}

for (const id of [NPUB, NPROFILE]) {
  test(`nostr:${id.slice(0, 9)}… opens the card, even with no wallet`, async () => {
    const h = harness();
    await h.start();
    h.open(`nostr:${id}`);
    assert.deepEqual(h.pushes, [{ path: `/p/${id}`, query: {} }]);
    assert.equal(h.notices.length, 0, 'no "Please set up a wallet first"');
    assert.equal(h.walletStore.pendingDeepLink, null, 'no pay sheet');
  });
}

test('a repeated tap on the same link is handled once the short window passes', async () => {
  const h = harness();
  await h.start();
  h.open(`nostr:${NPUB}`);
  h.advance(100);
  h.open(`nostr:${NPUB}`); // the same intent delivered twice
  assert.equal(h.pushes.length, 1);
  h.advance(routing.DEEP_LINK_DEDUPE_MS);
  h.open(`nostr:${NPUB}`);
  assert.equal(h.pushes.length, 2);
});

test('a lightning link still goes to the payment path', async () => {
  const h = harness({ activeWallet: { id: 'w' } });
  await h.start();
  h.open('lightning:maria@mybuho.de');
  // The link as it came rides along (rawInput), for the merchant check.
  assert.deepEqual(h.walletStore.pendingDeepLink, { data: 'maria@mybuho.de', type: 'lightning_address', rawInput: 'lightning:maria@mybuho.de' });
  assert.deepEqual(h.pushes, ['/wallet']);
});

for (const cold of [true, false]) {
  test(`shared-profile invoice survives ${cold ? 'cold' : 'warm'} native app handoff`, async () => {
    const invoice = profileInvoiceFixture();
    const uri = invoiceAppIntent(invoice).split('#')[0].replace(/^intent:/, 'lightning:');
    const h = harness({ activeWallet: { id: 'w' }, launchUrl: cold ? uri : null });
    await h.start();
    if (!cold) h.open(uri);
    assert.deepEqual(h.walletStore.pendingDeepLink, { type: 'lightning_invoice', data: invoice, rawInput: uri });
    assert.deepEqual(h.pushes, ['/wallet']);
    assert.equal(h.notices.length, 0);
  });
}

test('a wallet connection link opens the connect sheet, even with no wallet', async () => {
  const connection = `nostr+walletconnect://${'a'.repeat(64)}?relay=wss%3A%2F%2Frelay.getalby.com%2Fv1&secret=${'5e'.repeat(32)}`;
  const h = harness();
  await h.start();
  h.open(connection);
  assert.deepEqual(h.pushes, ['/nwc-setup'], 'the secret is not in the route');
  assert.equal(nwcIntake.takeNwcConnection(), connection);
  assert.equal(h.walletStore.pendingDeepLink, null, 'not a payment');
  assert.equal(h.notices.length, 0);
});

test('kiosk mode blocks wallet connection links', async () => {
  const h = harness({ kiosk: true });
  await h.start();
  h.open(`nostr+walletconnect://${'a'.repeat(64)}?relay=wss%3A%2F%2Fr.example&secret=${'5e'.repeat(32)}`);
  assert.deepEqual(h.pushes, []);
  assert.equal(nwcIntake.takeNwcConnection(), '');
});

test('a Hub return address opens the connect sheet, even with no wallet', async () => {
  const h = harness();
  await h.start();
  h.open(`https://go.mybuho.de/nwc/connected?request=abc123&relay=wss%3A%2F%2Frelay.getalby.com&pubkey=${'a'.repeat(64)}`);
  assert.deepEqual(h.pushes, [{ path: '/nwc/connected', query: { request: 'abc123', relay: 'wss://relay.getalby.com', pubkey: 'a'.repeat(64) } }]);
  assert.equal(h.walletStore.pendingDeepLink, null, 'not a payment');
  assert.equal(h.notices.length, 0);
});

test('a wallet app sending the person back opens the connect sheet', async () => {
  const h = harness();
  await h.start();
  h.open('buhogo://nwc/connected?request=abc123');
  assert.deepEqual(h.pushes, [{ path: '/nwc/connected', query: { request: 'abc123' } }]);
  assert.equal(h.notices.length, 0, "never \"BuhoGO can't open this link\"");
});

test('a cold start link waits for the first navigation, so the start screen cannot replace it', async () => {
  let started;
  const firstNavigation = new Promise((resolve) => { started = resolve; });
  const h = harness({ isReady: () => firstNavigation, launchUrl: `nostr:${NPUB}` });
  await h.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(h.pushes, [], 'held while the router starts');
  started();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(h.pushes, [{ path: `/p/${NPUB}`, query: {} }]);
});

test('a failed first navigation does not hold links back', async () => {
  const h = harness({ isReady: () => Promise.reject(new Error('navigation aborted')), launchUrl: `nostr:${NPUB}` });
  await h.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(h.pushes, [{ path: `/p/${NPUB}`, query: {} }]);
});

test('kiosk mode still blocks card links', async () => {
  const h = harness({ kiosk: true });
  await h.start();
  h.open(`nostr:${NPUB}`);
  assert.equal(h.pushes.length, 0);
});

test('what a link cannot do is said in the person\'s language', async () => {
  const unknown = harness({ activeWallet: { id: 'w' } });
  await unknown.start();
  unknown.open('ftp://example.com/file');
  assert.deepEqual(unknown.notices.map((n) => n.message), ["t:BuhoGO can't open this link"]);

  const noWallet = harness();
  await noWallet.start();
  noWallet.open('lightning:maria@mybuho.de');
  assert.deepEqual(noWallet.notices.map((n) => [n.message, n.caption]), [['t:Set up a wallet first', 't:Payment links need a wallet.']]);
});

test('a Quick Settings tile or a launcher shortcut opens one screen on Home (#444)', async () => {
  // The hand-over waits for the saved wallets and the app lock first.
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  setAppLocked(false);
  const h = harness({ activeWallet: { id: 'w' } });
  await h.start();
  h.open('buhogo://open/receive?src=tile');
  await settle();
  const { receivedAt, seq, ...receive } = h.walletStore.pendingOpenAction;
  assert.deepEqual(receive, { kind: 'receive', contactId: null, source: 'tile' });
  assert.deepEqual(h.pushes, ['/wallet']);

  h.open('buhogo://open/pay?contact=addr-1-x&src=shortcut');
  await settle();
  assert.equal(h.walletStore.pendingOpenAction.contactId, 'addr-1-x');
  assert.deepEqual(h.shortcutsUsed, ['pay-addr-1-x'], 'the launcher learns which shortcut was used');
  assert.equal(h.notices.length, 0, 'never "BuhoGO can\'t open this link"');

  const paying = harness({ activeWallet: { id: 'w' }, paymentActive: true });
  await paying.start();
  paying.open('buhogo://open/contacts?src=shortcut');
  await settle();
  assert.equal(paying.walletStore.pendingOpenAction, undefined);
  assert.deepEqual(paying.pushes, [], 'keep the contact payment on its current route');

  const kiosk = harness({ activeWallet: { id: 'w' }, kiosk: true });
  await kiosk.start();
  kiosk.open('buhogo://open/send?src=tile');
  await settle();
  assert.equal(kiosk.walletStore.pendingOpenAction, undefined, 'a locked kiosk opens nothing');
  assert.equal(kiosk.pushes.length, 0);
  resetAppLock();
});

// BuhoGO's payment link: a checkout's "BuhoGO" entry (buhogo://pay?request=…).
const INVOICE = 'lnbc168u1p5qypq9pp5abcdefghijklmnopqrstuvwxyz';
const PAY_LINK = paymentLink.payLink('buhogo', `lightning:${INVOICE}`);

for (const cold of [true, false]) {
  test(`a BuhoGO payment link opens the payment with its request, ${cold ? 'from a closed app' : 'in a running app'}`, async () => {
    const h = harness({ activeWallet: { id: 'w' }, launchUrl: cold ? PAY_LINK : null });
    await h.start();
    if (!cold) h.open(PAY_LINK);
    // Exactly what a lightning: link with the same request gives.
    assert.deepEqual(h.walletStore.pendingDeepLink, { type: 'lightning_invoice', data: INVOICE, rawInput: `lightning:${INVOICE}` });
    assert.deepEqual(h.pushes, ['/wallet']);
    assert.equal(h.notices.length, 0);
  });
}

test('a cold start that delivers the payment link twice opens it once', async () => {
  const h = harness({ activeWallet: { id: 'w' }, launchUrl: PAY_LINK });
  await h.start();
  h.open(PAY_LINK);
  assert.deepEqual(h.pushes, ['/wallet']);
});

test('the prefix form older wallet lists build opens the payment too', async () => {
  const h = harness({ activeWallet: { id: 'w' } });
  await h.start();
  h.open(`buhogo:lightning:${INVOICE}`);
  assert.equal(h.walletStore.pendingDeepLink?.data, INVOICE);
});

test('a BuhoGO payment link BuhoGO cannot read says so, and pays nothing', async () => {
  for (const link of ['buhogo://pay', 'buhogo://pay?request=', `buhogo://pay?request=bitcoin:bc1q?amount=1&lightning=${INVOICE}`, 'buhogo://pay?request=nonsense']) {
    const h = harness({ activeWallet: { id: 'w' } });
    await h.start();
    h.open(link);
    assert.deepEqual(h.notices.map((n) => n.message), ["t:BuhoGO can't open this link"], link);
    assert.equal(h.walletStore.pendingDeepLink, null, link);
    assert.deepEqual(h.pushes, [], link);
  }
});

test('a payment link needs a wallet like any payment link', async () => {
  const h = harness();
  await h.start();
  h.open(PAY_LINK);
  assert.deepEqual(h.notices.map((n) => n.message), ['t:Set up a wallet first']);
  assert.equal(h.walletStore.pendingDeepLink, null);
});

test('a locked kiosk never pays from a payment link', async () => {
  const h = harness({ activeWallet: { id: 'w' }, kiosk: true });
  await h.start();
  h.open(PAY_LINK);
  assert.equal(h.walletStore.pendingDeepLink, null);
  assert.deepEqual(h.pushes, []);
});

test('iOS shortcuts keep their original tap time and wait for unlock', async () => {
  const h = harness({ activeWallet: { id: 'w' } });
  setAppLocked(true);
  try {
    await h.start();
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const time = Date.now();
    h.quickAction('buhogo://open/contacts?src=shortcut', time);
    await settle();
    assert.deepEqual(h.pushes, []);
    setAppLocked(false);
    await settle();
    assert.deepEqual(h.pushes, ['/wallet']);
    assert.equal(h.walletStore.pendingOpenAction.receivedAt, time);
    h.quickAction('buhogo://open/scan?src=shortcut', time - 121000);
    await settle();
    assert.equal(h.walletStore.pendingOpenAction.kind, 'contacts');
    assert.equal(h.pushes.length, 1);
  } finally {
    resetAppLock();
  }
});

test('all four iOS shortcuts use the same cold and warm intake and never create payment data', async () => {
  const settle = () => new Promise(resolve => setImmediate(resolve));
  setAppLocked(false);
  try {
    for (const screen of ['scan', 'receive', 'send', 'contacts']) {
      const url = 'buhogo://open/' + screen + '?src=shortcut';
      const h = harness({ activeWallet: { id: 'w' } });
      await h.start();
      h.quickAction(url, Date.now());
      h.quickAction(url, Date.now());
      await settle();
      assert.equal(h.walletStore.pendingOpenAction.kind, screen);
      assert.equal(h.walletStore.pendingDeepLink, null);
      assert.deepEqual(h.pushes, ['/wallet']);
      h.advance(routing.DEEP_LINK_DEDUPE_MS + 1);
      h.quickAction(url, Date.now());
      await settle();
      assert.equal(h.pushes.length, 2);
      for (const state of [{}, { activeWallet: { id: 'w' }, kiosk: true }]) {
        const blocked = harness(state);
        await blocked.start();
        blocked.quickAction(url, Date.now());
        await settle();
        assert.equal(blocked.walletStore.pendingOpenAction, undefined);
        assert.equal(blocked.walletStore.pendingDeepLink, null);
        assert.deepEqual(blocked.pushes, []);
      }
    }
  } finally {
    resetAppLock();
  }
});
