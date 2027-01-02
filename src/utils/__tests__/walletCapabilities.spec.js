/**
 * walletCapabilities — capability-matrix tests.
 *
 * Coverage focus:
 *   - both vocabularies (send-pipeline payment types and address-book
 *     addressTypes) collapse to the same rail
 *   - the wallet × rail matrix matches the product rules (Spark-only,
 *     Arkade-only, on-chain via Spark or Arkade, Lightning everywhere)
 *   - the hint for a destination the wallet cannot pay names no rail
 *
 * Run directly with Node:
 *   node src/utils/__tests__/walletCapabilities.spec.js
 */

import { strict as assert } from 'node:assert';
import {
  AMOUNTLESS_INVOICE,
  destinationKind,
  canWalletPay,
  walletSwitchHint,
  canWalletReceiveLightning,
  kioskWalletBlocker,
  KIOSK_BLOCKER,
} from '../walletCapabilities.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed += 1;
  }
}

const t = (key) => key; // identity translate — assert on the English key

test('both vocabularies collapse to the same rail', () => {
  assert.equal(destinationKind('spark'), 'spark');
  assert.equal(destinationKind('spark_address'), 'spark');
  assert.equal(destinationKind('arkade'), 'arkade');
  assert.equal(destinationKind('arkade_address'), 'arkade');
  assert.equal(destinationKind('bitcoin'), 'bitcoin');
  assert.equal(destinationKind('bitcoin_address'), 'bitcoin');
});

test('lightning is the permissive default rail', () => {
  for (const type of [
    'lightning', 'lnurl', 'lightning_address', 'lightning_invoice',
    'phone_number', 'bip21', 'unknown', undefined, null, '',
  ]) {
    assert.equal(destinationKind(type), 'lightning', `type: ${type}`);
  }
});

test('wallet × rail matrix', () => {
  const WALLETS = ['spark', 'arkade', 'lnbits', 'nwc'];
  const expectations = {
    spark_invoice: { spark: true, arkade: false, lnbits: false, nwc: false },
    spark_address: { spark: true, arkade: false, lnbits: false, nwc: false },
    arkade_address: { spark: false, arkade: true, lnbits: false, nwc: false },
    bitcoin_address: { spark: true, arkade: true, lnbits: false, nwc: false },
    lightning_address: { spark: true, arkade: false, lnbits: true, nwc: true },
  };
  for (const [type, byWallet] of Object.entries(expectations)) {
    for (const wallet of WALLETS) {
      assert.equal(
        canWalletPay(wallet, type),
        byWallet[wallet],
        `${wallet} × ${type}`,
      );
    }
  }
});

test('contact addressTypes gate identically to payment types', () => {
  assert.equal(canWalletPay('nwc', 'spark'), canWalletPay('nwc', 'spark_address'));
  assert.equal(canWalletPay('spark', 'bitcoin'), canWalletPay('spark', 'bitcoin_address'));
  assert.equal(canWalletPay('lnbits', 'lnurl'), true);
});

test('the hint for a destination the wallet cannot pay is one sentence that names no technology', () => {
  for (const type of ['spark_address', 'arkade', 'lightning_invoice', 'bitcoin_address', 'unknown']) {
    assert.equal(walletSwitchHint(type, t), 'This payment needs a different wallet.');
  }
});

test('a request that names no amount is paid only by a wallet that can be told the amount', () => {
  assert.equal(canWalletPay('spark', AMOUNTLESS_INVOICE), true);
  for (const type of ['lnbits', 'nwc', 'arkade']) assert.equal(canWalletPay(type, AMOUNTLESS_INVOICE), false, type);
  // With an amount, the same wallets pay as before.
  for (const type of ['spark', 'lnbits', 'nwc']) assert.equal(canWalletPay(type, 'lightning_invoice'), true, type);
  // It still rides the Lightning rail, and the hint says what the person can do.
  assert.equal(destinationKind(AMOUNTLESS_INVOICE), 'lightning');
  assert.equal(walletSwitchHint(AMOUNTLESS_INVOICE, t), 'This wallet can only pay a request that names an amount.');
});

test('receiving: Spark and LNbits can, Arkade cannot (Lightning paused), NWC follows its grants', () => {
  assert.equal(canWalletReceiveLightning({ type: 'spark' }), true);
  assert.equal(canWalletReceiveLightning({ type: 'lnbits' }), true);
  assert.equal(canWalletReceiveLightning({ type: 'arkade' }), false);
  assert.equal(canWalletReceiveLightning({ type: 'nwc', metadata: { methods: ['pay_invoice', 'make_invoice'] } }), true);
  assert.equal(canWalletReceiveLightning({ type: 'nwc', metadata: { methods: ['pay_invoice', 'get_balance'] } }), false);
  // The WebLN spelling of the same grant counts too.
  assert.equal(canWalletReceiveLightning({ type: 'nwc', metadata: { methods: ['makeInvoice'] } }), true);
  // Saved before methods were stored: as before, assumed able.
  assert.equal(canWalletReceiveLightning({ type: 'nwc', metadata: {} }), true);
  // Saved without a type: an NWC connection.
  assert.equal(canWalletReceiveLightning({ metadata: { methods: ['pay_invoice'] } }), false);
  assert.equal(canWalletReceiveLightning(null), false);
});

test('kiosk: a wallet must create invoices and see them paid', () => {
  assert.equal(kioskWalletBlocker({ type: 'spark' }), null);
  assert.equal(kioskWalletBlocker({ type: 'lnbits' }), null);
  assert.equal(kioskWalletBlocker({ type: 'arkade' }), KIOSK_BLOCKER.CANNOT_RECEIVE);
  assert.equal(kioskWalletBlocker({ type: 'nwc', metadata: { methods: ['pay_invoice'] } }), KIOSK_BLOCKER.CANNOT_RECEIVE);
  assert.equal(kioskWalletBlocker({ type: 'nwc', metadata: { methods: ['make_invoice'] } }), KIOSK_BLOCKER.CANNOT_CONFIRM);
  assert.equal(kioskWalletBlocker({ type: 'nwc', metadata: { methods: ['make_invoice', 'lookup_invoice'] } }), null);
  assert.equal(kioskWalletBlocker({ type: 'nwc', metadata: { methods: ['make_invoice', 'list_transactions'] } }), null);
  assert.equal(kioskWalletBlocker({ type: 'nwc', metadata: {} }), null, 'grants unknown: as before');
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
