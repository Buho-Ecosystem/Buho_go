/**
 * Silent payment addresses, from the text in the field to the wallet that
 * may pay: what they are read as, who can pay them, and what stays refused.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bech32m } from 'bech32';
import { SPARK_RECEIVER } from '../../../scripts/fixtures/sparkRequests.mjs';
import { SILENT_ADDRESS, SILENT_ADDRESS_LATER, SILENT_ADDRESS_REGTEST, silentPaymentAddress } from '../../../scripts/fixtures/silentPayments.mjs';
import { isBitcoinAddress, isSparkAddress, nativeRailsFromBip21, onchainAddressType } from '../addressUtils.js';
import { bitcoinDustLimit } from '../bitcoinDust.js';
import { parseBip21, selectBip21Destination } from '../bip21.js';
import { classifyDestination, isSuggestibleDestination, normalizeDestination, offerLabelKey, silentPaymentInstead } from '../clipboardSuggestion.js';
import { canonicalContactAddress, contactAddressType, readContactAddress } from '../contactAddress.js';
import { recipientOf, recipientSends, sendTargetOf } from '../openSends.js';
import { namesOneOrder, payAgainRecord } from '../payAgain.js';
import { isRawPaymentIdentifier, paymentDestinationLabel } from '../paymentDestination.js';
import { paymentMarkKind } from '../paymentMark.js';
import { isSilentPaymentAddress, payableSilentPaymentAddress } from '../silentPayment.js';
import { USE_ALL, useAllPlan } from '../useAll.js';
import { canWalletPay, isPaidOnchain } from '../walletCapabilities.js';

const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const BOLT12 = bech32m.encode('lno', bech32m.toWords(new Uint8Array(40).fill(7)), 4096);
const INVOICE = 'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh';

test('the payload decides, never the prefix it shares with Spark', () => {
  for (const address of [SILENT_ADDRESS, SILENT_ADDRESS_REGTEST, silentPaymentAddress({ prefix: 'tsp' })]) {
    assert.equal(payableSilentPaymentAddress(address), address);
    assert.equal(isSparkAddress(address), false);
    assert.equal(isBitcoinAddress(address), false, 'refund and exit destinations keep refusing it');
  }
  assert.equal(isSilentPaymentAddress(SPARK_RECEIVER), false);
  // A QR code often carries it in capitals: one written form is paid, saved and compared.
  assert.equal(payableSilentPaymentAddress(` ${SILENT_ADDRESS.toUpperCase()} `), SILENT_ADDRESS);
});

test('a typo, a missing key or a later version is never paid', () => {
  const typo = SILENT_ADDRESS.slice(0, -1) + (SILENT_ADDRESS.endsWith('q') ? 'p' : 'q');
  const oneKey = silentPaymentAddress({ bytes: new Uint8Array(33).fill(2) });
  const forbidden = silentPaymentAddress({ version: 31 });
  for (const bad of [typo, oneKey, forbidden, 'sp1abcdef', '', null, 42]) {
    assert.equal(isSilentPaymentAddress(bad), false, String(bad));
    assert.equal(payableSilentPaymentAddress(bad), '', String(bad));
  }
  assert.equal(isSilentPaymentAddress(SILENT_ADDRESS_LATER), true, 'named, so the app can say what it is');
  assert.equal(payableSilentPaymentAddress(SILENT_ADDRESS_LATER), '');
  assert.equal(classifyDestination(SILENT_ADDRESS_LATER, 'spark'), 'unsupported_silent_payment');
  assert.equal(isSuggestibleDestination(SILENT_ADDRESS_LATER, 'spark', () => true), false, 'never offered');
});

test('only a Spark wallet can pay one, on the Bitcoin network', () => {
  assert.deepEqual(['spark', 'arkade', 'lnbits', 'nwc', null].map(type => canWalletPay(type, 'silent_payment')), [true, false, false, false, false]);
  assert.deepEqual(['silent_payment', 'bitcoin', 'bitcoin_address', 'spark', 'lightning_address'].map(isPaidOnchain), [true, true, true, false, false]);
  assert.equal(onchainAddressType(SILENT_ADDRESS), 'silent_payment');
  assert.equal(onchainAddressType(BTC), 'bitcoin');
  assert.equal(bitcoinDustLimit(SILENT_ADDRESS), 330, 'the SDK refuses below this (breezSdkContract.spec.js)');
  assert.equal(useAllPlan({ walletType: 'spark', destinationType: 'silent_payment', amountMode: 'free', balanceSats: 34_345 }), USE_ALL.NONE, 'the speed panel brings its own');
});

test('a code with both addresses: the wallet that pays decides, and a Lightning invoice comes first', () => {
  const both = `bitcoin:${BTC}?sp=${SILENT_ADDRESS.toUpperCase()}`;
  // Reading the code leaves the choice open: the open wallet need not be the one that pays.
  for (const open of ['spark', 'arkade', 'nwc']) assert.equal(normalizeDestination(both, open).cleaned, BTC, open);
  assert.deepEqual(['spark', 'arkade', 'lnbits', 'nwc'].map(payer => silentPaymentInstead(parseBip21(both), 'bitcoin_address', payer)), [SILENT_ADDRESS, '', '', '']);
  assert.equal(silentPaymentInstead(parseBip21(both), 'lightning_invoice', 'spark'), '');
  assert.equal(normalizeDestination(`${both}&lightning=${INVOICE}`, 'spark').cleaned, INVOICE);
  assert.equal(nativeRailsFromBip21(parseBip21(both)).silentPayment, SILENT_ADDRESS);
  assert.equal(nativeRailsFromBip21(parseBip21(`bitcoin:${BTC}?sp=${SILENT_ADDRESS_LATER}`)).silentPayment, null, 'the plain address is still there to pay');
  // Alone it is the destination, whichever wallet is open.
  const { kind, value } = selectBip21Destination(parseBip21(`bitcoin:?sp=${SILENT_ADDRESS.toUpperCase()}`));
  assert.deepEqual([kind, value], ['silent_payment', SILENT_ADDRESS]);
  // An offer no wallet here can pay never hides it.
  assert.equal(selectBip21Destination(parseBip21(`${both}&lno=${BOLT12}`)).kind, 'silent_payment');
  assert.equal(selectBip21Destination(parseBip21(`bitcoin:${BTC}?sp=${SILENT_ADDRESS_LATER}&lno=${BOLT12}`)).kind, 'bolt12_offer');
});

test('a contact, Pay again and the double-payment warning all know the one address', () => {
  assert.equal(contactAddressType(SILENT_ADDRESS), 'silent_payment');
  assert.equal(canonicalContactAddress(SILENT_ADDRESS.toUpperCase(), 'silent_payment'), SILENT_ADDRESS);
  assert.equal(contactAddressType(SILENT_ADDRESS_LATER), null, 'a contact that cannot be paid is not saved');
  // Made to be reused, so it can be saved even from a code that names one order.
  const read = readContactAddress(`bitcoin:${BTC}?amount=0.001&sp=${SILENT_ADDRESS}`);
  assert.deepEqual([read.address, read.addressType], [SILENT_ADDRESS, 'silent_payment']);
  assert.equal(payAgainRecord({ address: SILENT_ADDRESS, addressType: 'silent_payment', amountSats: 5000 }).addressType, 'silent_payment');
  assert.equal(payAgainRecord({ address: SILENT_ADDRESS_LATER, addressType: 'silent_payment' }), null);
  assert.equal(namesOneOrder(parseBip21(`bitcoin:?sp=${SILENT_ADDRESS}`)), false);
  const target = (address) => recipientOf(sendTargetOf({ bitcoinAddress: address }));
  assert.equal(target(SILENT_ADDRESS), target(SILENT_ADDRESS.toUpperCase()));
  // One code, two addresses, two wallets: still the same recipient, in either order.
  const bip21 = parseBip21(`bitcoin:${BTC}?sp=${SILENT_ADDRESS}`);
  const sends = [SILENT_ADDRESS, BTC].map(bitcoinAddress => ({ target: sendTargetOf({ bitcoinAddress, bip21 }) }));
  assert.equal(recipientSends([sends[0]], sends[1]).length, 1);
  assert.equal(recipientSends([sends[1]], sends[0]).length, 1);
  assert.equal(recipientSends([sends[0]], { target: sendTargetOf({ bitcoinAddress: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' }) }).length, 0);
});

test('it reads as a Bitcoin payment and never as a name', () => {
  assert.equal(paymentMarkKind('silent_payment'), 'bitcoin');
  assert.equal(isRawPaymentIdentifier(SILENT_ADDRESS), true);
  assert.equal(paymentDestinationLabel(SILENT_ADDRESS, key => key), paymentDestinationLabel(BTC, key => key));
  assert.equal(offerLabelKey(SILENT_ADDRESS, 'spark'), offerLabelKey(BTC, 'spark'));
});
