/**
 * The requests our provider makes, against the real Breez SDK, offline.
 *
 * Every other spec talks to a scripted SDK, so all of them stay green when an
 * upgrade changes what the real one takes. And the real one does not refuse a
 * request it cannot read: the call never answers. Here the wallet is built for
 * real, on an empty storage and without a network, and every request has to be
 * read: it ends in an answer or in "Spark cannot be reached", never in silence.
 *
 * No key, no money: public BIP-39 test words on regtest, and fetch is cut.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { OPEN_SPARK_INVOICE, SPARK_RECEIVER } from '../../../scripts/fixtures/sparkRequests.mjs';
import { SILENT_ADDRESS, SILENT_ADDRESS_LATER, SILENT_ADDRESS_REGTEST } from '../../../scripts/fixtures/silentPayments.mjs';
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
const { ensureWasmInit, walletConfig, addressLookupConfig } = await import('../breezSdk.js');
const { BreezSparkWalletProvider, sparkRefusedPayment } = await import('../../providers/BreezSparkWalletProvider.js');
const { buildPaymentError, classifyTransportFailure, unreachableReason } = await import('../../utils/userErrors.js');
const { describeL1WithdrawError } = await import('../../utils/l1WithdrawErrors.js');
const { bitcoinDustLimit } = await import('../../utils/bitcoinDust.js');

const SEED = { type: 'mnemonic', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', passphrase: undefined };
const BITCOIN_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const ADDRESS = 'bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080';
const TXID = '00'.repeat(32);
/** A regtest invoice over 50 sats that expired a second after it was made. */
const EXPIRED_INVOICE = 'lnbcrt500n1p4jcymrpp55v4daz60u977al5w2cp4pjz57zwqgzme8h8m2wm9520lsux9vqjqsp5tqqg2tcs74vskz3pum4zzrjz7yjcdrj50psc6lmfuny2r4v9fg5qxqppnp4qtlyk6hxw5h4hrdfdkd4nh2rv0mwyyqvdtakr3dv6m4vvsmfshvg6rzjqgp0s738klwqef7yr8yu54vv3wfuk4psv46x5laf6l6v5x4lwwahvqqqqrusum7gtyqqqqqqqqqqqqqq9qcqzpudqvv4u8q6tjv4jq9qyyssqpl9fc4za8tnchy2j45ke79kakhvrt8rtfcvk8c2rk5zd9var9u9ytrk80thev58mty3gsqwdllze3atrp5v80sxe8g793z9xps4tk3cpu5c3cr';

/** An SDK storage that holds nothing: lists are empty, everything else is missing. */
const emptyStorage = new Proxy({}, {
  get: (_, name) => (typeof name !== 'string' || name === 'then' ? undefined
    : async () => (/^(list|syncGet.*Records)/.test(name) ? [] : undefined)),
});

/** A Bitcoin explorer nobody can reach. The SDK's own would be retried for seconds. */
const unreachableChain = new Proxy({}, {
  get: (_, name) => (typeof name !== 'string' || name === 'then' ? undefined
    : async () => { throw 'Service connectivity: Failed to fetch'; }),
});

let mod;
let sdk;
/** Connected anew each time: a provider that finds the network gone disconnects itself. */
function connected(client = sdk) {
  const provider = new BreezSparkWalletProvider('contract-test', { name: 'Test', network: 'REGTEST', _testSdk: client });
  provider.isConnected = true;
  return provider;
}

/** Every call but the prepare, which needs Spark to answer, goes to the real SDK. */
const afterPreparing = (paymentMethod, amount) => connected(new Proxy(sdk, {
  get: (target, name) => (name === 'prepareSendPayment'
    ? async () => ({ paymentMethod, amount, feePolicy: 'feesExcluded' })
    : typeof target[name] === 'function' ? target[name].bind(target) : target[name]),
}));

before(async () => {
  mod = await ensureWasmInit();
  sdk = await mod.SdkBuilder.new(walletConfig(mod, 'regtest'), SEED).withAccountNumber(1)
    .withStorage(emptyStorage).withChainService(unreachableChain).build();
});
after(async () => {
  await sdk?.disconnect().catch(() => {});
  // The fiat rate service keeps the process open.
  setImmediate(() => process.exit());
});

/** A call's answer. A request the SDK cannot read gets none, so waiting ends. */
async function answered(call) {
  let timer;
  const silence = new Promise((_, reject) => { timer = setTimeout(reject, 5000, new assert.AssertionError({ message: 'the SDK never answered: it could not read the request' })); });
  try {
    return await Promise.race([call(), silence]);
  } finally { clearTimeout(timer); }
}

/** What a call was refused with. */
const refusal = (call) => answered(() => call().then(() => assert.fail('it answered without a network'), error => error));

/** What each named call was refused with. */
async function refusals(calls) {
  const results = {};
  for (const [name, call] of Object.entries(calls)) {
    results[name] = await refusal(call).catch((error) => { throw new Error(`${name}: ${error.message}`); });
  }
  return results;
}

test('the SDK takes both of our configurations, on both networks', () => {
  for (const network of ['mainnet', 'regtest']) {
    for (const config of [walletConfig(mod, network), addressLookupConfig(mod, network)]) {
      mod.SdkBuilder.new(config, SEED).free();
    }
  }
  assert.throws(() => mod.SdkBuilder.new({ ...walletConfig(mod, 'regtest'), maxDepositClaimFee: { type: 'fixed', amount: 0 } }, SEED), 'a wrong one is noticed');
});

test('receiving, claiming and the Lightning address are read and get as far as the network', async () => {
  const claim = { feeSats: 200, creditAmountSats: 800 };
  const errors = await refusals({
    'Lightning invoice': () => connected().createInvoice({ amount: 50, description: 'Coffee', expiry: 600 }),
    'open Lightning invoice': () => connected().createInvoice({ amount: 0 }),
    'Spark invoice': () => connected().createSparkInvoice({ amountSats: 50, memo: 'Coffee' }),
    'open Spark invoice': () => connected().createSparkInvoice(),
    'deposit claim': () => connected().claimDeposit(TXID, claim),
    'early deposit claim': () => connected().claimInstantDeposit(TXID, null, claim),
    'address check': () => connected().checkLightningAddressAvailable('coffee'),
    'address registration': () => connected().registerLightningAddress('coffee'),
  });
  for (const [name, error] of Object.entries(errors)) assert.equal(error.kind, 'networkError', `${name}: ${error.message}`);
});

test('every way of sending is read, and one the network cut off is unconfirmed, never failed', async () => {
  const [invoice, sparkInvoice] = await Promise.all([EXPIRED_INVOICE, OPEN_SPARK_INVOICE].map(input => answered(() => sdk.parse(input))));
  const speed = { userFeeSat: 100, l1BroadcastFeeSat: 100 };
  const feeQuote = { id: 'quote', expiresAt: 4102444800, speedFast: speed, speedMedium: speed, speedSlow: speed, isEstimate: false };
  const errors = await refusals({
    Lightning: () => afterPreparing({ type: 'bolt11Invoice', invoiceDetails: invoice, lightningFeeSats: 2 }, 50n)
      .payInvoice({ invoice: EXPIRED_INVOICE, maxFee: 2 }),
    'Spark address': () => afterPreparing({ type: 'sparkAddress', address: sparkInvoice.identityPublicKey, fee: 0n }, 50n)
      .transferToSparkAddress(SPARK_RECEIVER, 50),
    'Spark invoice': () => afterPreparing({ type: 'sparkInvoice', sparkInvoiceDetails: sparkInvoice, fee: 0n }, 50n)
      .fulfillSparkInvoice(OPEN_SPARK_INVOICE, { amountSats: 50 }),
    Bitcoin: () => afterPreparing({ type: 'bitcoinAddress', address: { address: BITCOIN_ADDRESS, network: 'bitcoin', source: {} }, feeQuote }, 5000n)
      .withdrawToL1({ amountSats: 5000, destinationAddress: BITCOIN_ADDRESS, feeQuoteId: 'quote', feeAmountSats: 200 }),
    // The SDK prepares a silent payment address as a Bitcoin payment that keeps the address.
    'silent payment address': () => afterPreparing({ type: 'bitcoinAddress', address: { address: SILENT_ADDRESS_REGTEST, network: 'regtest', source: {} }, feeQuote }, 5000n)
      .withdrawToL1({ amountSats: 5000, destinationAddress: SILENT_ADDRESS_REGTEST, feeQuoteId: 'quote', feeAmountSats: 200 }),
  });
  for (const [name, error] of Object.entries(errors)) {
    assert.deepEqual([error.code, error.cause?.kind], ['PAYMENT_UNCONFIRMED', 'networkError'], `${name}: ${error.message}`);
  }
});

test('requests that end before the network are read too', async () => {
  await refusals({
    'claim quote': () => connected().getClaimFeeQuote(TXID, 0),
    'deposit refund': () => connected().refundDeposit({ txId: TXID, destinationAddress: BITCOIN_ADDRESS, satsPerVbyteFee: 2 }),
    'payment lookup': () => connected().getTransaction('unknown'),
    'withdrawal quote': () => connected().getWithdrawalFeeQuote(5000, BITCOIN_ADDRESS),
    'whole balance quote': () => connected().getWithdrawalFeeQuote(5000, BITCOIN_ADDRESS, { wholeBalance: true }),
    'address handover': () => connected().authorizeLightningAddressTransfer('02'.repeat(33)),
    'address takeover': () => connected().claimLightningAddressTransfer({ username: 'coffee', pubkey: '02'.repeat(33), signature: '00', domain: 'btc.example', timestamp: 1 }),
  });
  assert.deepEqual(await answered(() => connected().getTransactions({ limit: 5 })), []);
  assert.deepEqual(await answered(() => connected().listSdkDeposits()), []);
  assert.deepEqual((await answered(() => sdk.listPayments({ typeFilter: ['receive'], fromTimestamp: 1, toTimestamp: 2 }))).payments, []);
  assert.equal(await answered(() => connected().getBalanceSatsLocal()), 0);
  await answered(() => connected().deleteLightningAddress());
  // Both end on their own: a sync resolves without a network, the setting is fire and forget.
  await answered(() => sdk.syncWallet({}));
  await answered(() => sdk.updateUserSettings({ sparkPrivateModeEnabled: true }).catch(() => {}));
});

test('a silent payment address: what the SDK reads, its least amount and the wrong network', async () => {
  const kind = async (input) => (await answered(() => sdk.parse(input))).type;
  assert.deepEqual([await kind(SILENT_ADDRESS), await kind(SILENT_ADDRESS_REGTEST)], ['silentPaymentAddress', 'silentPaymentAddress']);

  const least = bitcoinDustLimit(SILENT_ADDRESS_REGTEST);
  const quote = (amount, address = SILENT_ADDRESS_REGTEST) => refusal(() => connected().getWithdrawalFeeQuote(amount, address));
  const say = (error) => describeL1WithdrawError(error, (key) => key);
  assert.match((await quote(least - 1)).message, new RegExp(`minimum of ${least} sats`), 'the figure the screens go by');
  assert.doesNotMatch((await quote(least)).message, /minimum/);
  assert.equal(say(await quote(5000, SILENT_ADDRESS)).description, 'This address belongs to another network.');
});

test('a silent payment address is only for paying: a refund, an exit and a later version refuse it', async () => {
  const refund = await refusal(() => connected().refundDeposit({ txId: TXID, destinationAddress: SILENT_ADDRESS_REGTEST, satsPerVbyteFee: 2 }));
  assert.match(refund.message, /Bitcoin address/);
  const exit = await refusal(() => connected().prepareUnilateralExit({ feeRateSatPerVbyte: 2, destination: SILENT_ADDRESS_REGTEST }));
  assert.notEqual(exit.name, 'AssertionError', exit.message);
  for (const call of [
    () => connected().getWithdrawalFeeQuote(5000, SILENT_ADDRESS_LATER),
    () => connected().withdrawToL1({ amountSats: 5000, destinationAddress: SILENT_ADDRESS_LATER, feeQuoteId: 'quote', feeAmountSats: 200 }),
  ]) assert.match((await refusal(call)).message, /Bitcoin address/);
});

test('an exit kit goes out and comes back', async () => {
  const exitState = await answered(() => connected().exportUnilateralExitState());
  await answered(() => connected().importUnilateralExitState(exitState));
});

test('an exit quote and its signing are read', async () => {
  const request = { feeRateSatPerVbyte: 2, destination: ADDRESS };
  const quote = await answered(() => connected().prepareUnilateralExit(request));
  assert.deepEqual([quote.recoverableValueSat, quote.leaves], [0, []]);
  const prepared = await sdk.prepareRecoverFunds({ ...request, fundingKind: { type: 'p2wpkh' }, selection: { type: 'all' } });
  for (const field of ['recoverableValueSats', 'totalFeeSats', 'cooperativeFeeSats', 'cpfpFeeSats', 'fanoutFeeSats', 'refundFeeSats', 'sweepFeeSats']) {
    assert.equal(prepared[field], 0, `the quote still names ${field}`);
  }
  const signed = await answered(() => connected().buildUnilateralExit({
    prepared,
    fundingInputs: [{ type: 'p2wpkh', txid: '11'.repeat(32), vout: 0, valueSats: 9842, pubkey: '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' }],
    signer: mod.singleKeyCpfpSigner(new Uint8Array(32).fill(1)),
  }).catch(error => error));
  assert.ok(signed.kind === 'invalidInput' || Array.isArray(signed.transactions), signed.message);
});

test('money the operators moved on-chain is read, quoted, signed and followed', async () => {
  assert.equal(await answered(() => connected().getMovedFundsSatsLocal()), 0);
  assert.deepEqual(await answered(() => connected().quoteMovedFunds({ feeRateSatPerVbyte: 2, destination: ADDRESS })), []);
  const prepared = await sdk.prepareRecoverFunds({ feeRateSatPerVbyte: 2, destination: ADDRESS, selection: { type: 'recoverableOnly' } });
  assert.equal(await answered(() => connected().signMovedFunds(prepared)), null, 'nothing to sign for');
  // A piece this wallet does not have: the SDK read the request and refused it.
  const strange = await refusal(() => connected().signMovedFunds({ ...prepared, leaves: [{ leafId: 'leaf', valueSats: 4096, method: 'cooperative' }] }));
  assert.equal(strange.kind, 'invalidInput', strange.message);
  // Kept as text in between, and still what the SDK takes.
  const kept = JSON.stringify(await sdk.recoverFunds({ prepared }));
  assert.equal(await answered(() => connected().isMovedFundsReturnDone(kept)), false, 'nothing of it is in a block');
});

test('Spark out of reach is recognised, named, and never a refused payment', async () => {
  const error = await refusal(() => sdk.receivePayment({ paymentMethod: { type: 'bitcoinAddress' } }));
  assert.equal(BreezSparkWalletProvider.isTransientTransportError(error), true);
  assert.equal(sparkRefusedPayment(error), false);
  // Whatever its text holds: words of a refusal can be part of a lost answer.
  const lost = Object.assign(new Error('Network error: SSP error: invalid input stream'), { kind: 'networkError' });
  assert.equal(BreezSparkWalletProvider.isTransientTransportError(lost), true);
  assert.equal(sparkRefusedPayment(lost), false);
  assert.equal(classifyTransportFailure(error.message), 'offline');
  assert.match(unreachableReason('service', error.message), /^Spark can't be reached/);
});

test('an expired invoice is refused before anything is sent, in plain words', async () => {
  const error = await refusal(() => connected().payInvoice({ invoice: EXPIRED_INVOICE, maxFee: 10 }));
  assert.equal(sparkRefusedPayment(error), true);
  assert.equal(buildPaymentError(error, { context: 'payment' }).reason, 'This payment request has expired. If a new one does too, check the date and time on your phone.');
});
