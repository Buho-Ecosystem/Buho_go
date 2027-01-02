import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { parse } from '@vue/compiler-sfc';
import * as nwcPayment from '../../services/nwcPayment.js';
import * as userErrors from '../../utils/userErrors.js';
import * as paymentOutcome from '../../utils/paymentOutcome.js';
import * as lightningInvoice from '../../utils/lightningInvoice.js';
import * as nwcAtRest from '../../utils/nwcAtRest.js';

// Load the real handlers and store accessor without starting wallet SDKs.
function load(file, dependencies = {}) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const script = file.endsWith('.vue') ? parse(source).descriptor.script.content : source;
  const { code } = transformSync(script, { format: 'cjs' });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(
    (name) => dependencies[name] || {}, module, module.exports,
  );
  return module.exports;
}

const walletOptions = load('../../stores/wallet.js', {
  pinia: { defineStore: (_id, options) => options },
  '../providers/WalletFactory': {
    WALLET_TYPES: { SPARK: 'spark', LNBITS: 'lnbits', ARKADE: 'arkade', NWC: 'nwc' },
  },
  '../utils/claimedDeposits.js': { createClaimedDepositRegistry: () => ({}) },
  '../utils/nwcAtRest.js': nwcAtRest,
}).useWalletStore;
// NWC pays through the real proof-checking helper (services/nwcPayment).
const shop = load('../shop/PurchaseSheet.vue', { '../../services/nwcPayment.js': nwcPayment, '../../utils/userErrors.js': userErrors, '../../utils/paymentOutcome.js': paymentOutcome, '../../utils/lightningInvoice.js': lightningInvoice }).default;
const username = load('../Nip05MarketplaceSheet.vue', { '../services/nwcPayment.js': nwcPayment, '../utils/userErrors.js': userErrors, '../utils/paymentOutcome.js': paymentOutcome }).default;

test('external checkout copies the full original code for the shop and username', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { clipboard: { writeText: async text => copied.push(text) } },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  const paymentRequest = 'lnbc1' + 'x'.repeat(120);
  const invoice = 'LNBC2' + 'Y'.repeat(120);
  const vm = { invoice: { invoice, paymentRequest }, external: {} };
  await shop.methods.copyInvoice.call(vm);
  await username.methods.copyInvoice.call(vm);
  clearTimeout(vm.invoiceCopiedTimer);
  clearTimeout(vm.copyTimer);
  assert.deepEqual(copied, [paymentRequest, invoice]);
});

function harness(flow, type = 'nwc', { available = true, failPayment = false, settled = false } = {}) {
  const events = [];
  const wallet = { id: 'selected', name: 'Selected wallet', type };
  const invoice = 'lnbc-test-invoice';
  const pay = async (request) => {
    events.push(['pay', request]);
    if (failPayment) throw new Error('Payment rejected');
  };
  // An NWC wallet answers with a preimage; the test invoice has no hash to
  // check it against, so the answer itself is the outcome (services/nwcPayment).
  const provider = type === 'nwc' ? { sendPayment: async (request) => { await pay(request); return { preimage: 'ab'.repeat(32) }; } } : { payInvoice: pay };
  const walletStore = {
    authorizeSpending: async () => true,
    wallets: [wallet],
    providers: type !== 'nwc' && available ? { [wallet.id]: provider } : {},
    connectionStates: {
      [wallet.id]: { connected: available, nwcInstance: type === 'nwc' && available ? provider : null },
    },
    getProvider: walletOptions.actions.getProvider,
    nwcPayOptions: () => ({ limit: null }),
  };
  const vm = {
    walletStore,
    $t: (text) => text,
    modelValue: true, open: true,
    canPay: true,
    selectedWalletId: wallet.id,
    selectedWallet: wallet,
    busy: false,
    actionInflight: false,
    paid: false,
    orderId: 'order',
    order: { paymentAttempted: false },
    invoice: { paymentRequest: invoice },
    priceSats: 1000,
    ordersStore: {
      markPaymentAttempted: () => events.push(['attempt']),
      markPaid: (_id, payment) => events.push(['paid', payment.walletId]),
    },
    probeSettled: async () => { events.push(['probe']); return settled; },
    runRedeem: () => events.push(['redeem']),
    prepareInvoice: async () => {
      events.push(['prepare']);
      vm.invoice = { invoice, pubkey: 'buyer', paymentHash: 'hash', handle: 'alice' };
      return vm.invoice;
    },
    identity: {
      nostrPubkeyHex: 'buyer',
      updatePendingNip05Claim: (update, scope) => {
        assert.ok(update.paidAt);
        assert.deepEqual(scope, { pubkey: 'buyer', paymentHash: 'hash' });
        events.push(['paid']);
      },
    },
    labelPayment: (id) => events.push(['label', id]),
    observePurchase: () => events.push(['observe']),
  };
  return {
    vm, events, invoice,
    run: () => (flow === 'shop' ? shop.methods.onPay : username.methods.getWithWallet).call(vm),
  };
}

for (const flow of ['shop', 'username']) {
  test(flow + ': cancelling verification leaves the order unpaid and retryable', async () => {
    const h = harness(flow);
    h.vm.walletStore.authorizeSpending = async () => false;
    await h.run();
    assert.deepEqual(h.events, flow === 'shop' ? [] : [['prepare']]);
    assert.equal(h.vm.busy || h.vm.actionInflight || h.vm.paid, false);
  });

  for (const type of ['nwc', 'spark', 'lnbits']) {
    test(`${flow}: ${type} pays once and records payment before fulfilment`, async () => {
      const h = harness(flow, type);
      await h.run();
      const request = type === 'nwc' ? h.invoice : { invoice: h.invoice };
      assert.deepEqual(h.events, flow === 'shop'
        ? [['attempt'], ['pay', request], ['paid', 'selected'], ['redeem']]
        : [['prepare'], ['pay', request], ['paid'], ['label', 'selected'], ['observe']]);
      assert.equal(h.vm.actionInflight, false);
      assert.equal(h.vm.busy, false);
      if (flow === 'shop') assert.equal(h.vm.paid, true);
      else assert.equal(h.vm.resultHandle, 'alice');
    });
  }

  test(`${flow}: unavailable NWC stops before preparing or paying`, async () => {
    const h = harness(flow, 'nwc', { available: false });
    await h.run();
    assert.deepEqual(h.events, []);
    assert.match(flow === 'shop' ? h.vm.payError : h.vm.notice, /That wallet isn't ready/);
  });

  test(`${flow}: rejected NWC payment is not marked paid or fulfilled`, async (ctx) => {
    ctx.mock.method(console, 'warn', () => {});
    const h = harness(flow, 'nwc', { failPayment: true });
    await h.run();
    assert.deepEqual(h.events, flow === 'shop'
      ? [['attempt'], ['pay', h.invoice], ['probe']]
      : [['prepare'], ['pay', h.invoice]]);
    assert.ok(flow === 'shop' ? h.vm.payError : h.vm.notice);
    assert.equal(h.vm.paid, false);
    assert.equal(h.vm.busy, false);
    assert.equal(h.vm.actionInflight, false);
  });
}

test('shop: a failed payment is said in our words, with its amounts, never the wallet\'s raw English', async () => {
  const h = harness('shop', 'spark');
  h.vm.$t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name);
  h.vm.walletStore.providers.selected.payInvoice = async () => {
    throw Object.assign(new Error('Lightning payment failed: fee 120 sats exceeds the 100 sats limit'), { code: 'LIGHTNING_FEE_ABOVE_LIMIT', feeSats: 120, limitSats: 100 });
  };
  await h.run();
  assert.equal(h.vm.payError, 'Payment didn’t go through: The network fee would be ₿\u00a0120, more than the ₿\u00a0100 limit. Nothing was sent. Try again later.');
  assert.equal(h.vm.paid, false);
});

test('shop: an already settled previous attempt does not send another NWC payment', async () => {
  const h = harness('shop', 'nwc', { settled: true });
  h.vm.order.paymentAttempted = true;
  await h.run();
  assert.deepEqual(h.events, [['probe']]);
});
