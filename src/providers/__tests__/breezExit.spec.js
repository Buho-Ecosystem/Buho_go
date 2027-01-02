/**
 * The emergency exit between this app and the Breez SDK: which leaves it
 * takes, and that the figures keep their meaning in our names. The quote is
 * the SDK's answer for a regtest wallet at 2 sat/vB (0.32.0), and its signed
 * last transaction paid out 25,164 sats for 9,842 of fee money.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.fetch = async () => { throw new Error('network disabled under test'); };
const { BreezSparkWalletProvider } = await import('../BreezSparkWalletProvider.js');
const { newExit, withFunding, withBuild, arrivedSat, fromAmountSat, feeMoneyUsedSat } = await import('../../utils/exitLedger.js');

const own = (leafId, valueSats) => ({ leafId, valueSats, method: 'unilateral' });
const operators = (leafId, valueSats) => ({ leafId, valueSats, method: 'cooperative' });
const FEES = { totalFeeSats: 9254, cooperativeFeeSats: 0, cpfpFeeSats: 8388, fanoutFeeSats: 281, refundFeeSats: 0, sweepFeeSats: 585 };
const QUOTE = {
  leaves: [own('a', 16384), own('b', 8192)], skipped: [], recoverableValueSats: 24576, ...FEES,
  funding: { singleUtxoSats: 9842, perBranch: [] }, feeRateSatPerVbyte: 2, destination: 'bcrt1qdest', exitChainState: {},
};
/** Output 258 of transaction 01 02 03 …, as a transaction that spends it writes it. */
const FEE_TXID = Array.from({ length: 32 }, (_, i) => (i + 1).toString(16).padStart(2, '0')).join('');
const FEE_OUTPOINT = `${FEE_TXID.match(/../g).reverse().join('')}02010000`;
const ask = { feeRateSatPerVbyte: 2, destination: 'bcrt1qdest' };

function harness(answer) {
  const asked = [];
  const sdk = {
    async prepareRecoverFunds(request) { asked.push(request); return answer(request.selection); },
    async recoverFunds(request, signer) {
      asked.push([request, signer]);
      return { ...QUOTE, failed: [], fundingInputs: request.fundingInputs, transactions: [
        { kind: 'fanOut', txid: 'F', txHex: `0200000001${FEE_OUTPOINT}00000000`, dependsOn: [], status: { type: 'ready' } },
        { kind: 'sweep', txid: 'S', txHex: '02000000', dependsOn: ['F'], status: { type: 'waitingForDependencies' } },
      ] };
    },
  };
  const provider = new BreezSparkWalletProvider('exit-test', { name: 'Test', _testSdk: sdk });
  provider.isConnected = true;
  return { provider, asked };
}
// The fiat rate service keeps the process open.
test.after(() => setImmediate(() => process.exit()));

test('a quote keeps its meaning in our names, and what arrives is what the last transaction pays', async () => {
  const { provider, asked } = harness(() => QUOTE);
  const quote = await provider.prepareUnilateralExit(ask);
  assert.deepEqual(asked, [{ ...ask, fundingKind: { type: 'p2wpkh' }, selection: { type: 'all' } }]);
  assert.deepEqual(quote, {
    recoverableValueSat: 24576, totalFeeSat: 9254, fromAmountSat: 585, fromFeeMoneySat: 8669,
    leaves: [{ leafId: 'a', value: 16384 }, { leafId: 'b', value: 8192 }],
    singleUtxoFundingSat: 9842, ...ask, prepared: QUOTE,
  });

  const started = newExit({ walletId: 'w', network: 'regtest', destination: { address: ask.destination }, funding: { address: 'f' }, quote, balanceSat: 33743 });
  const funded = withFunding(started, [{ txid: FEE_TXID, vout: 258, value: 9842, confirmed: true }]);
  const signer = {};
  const signedWith = (valueSats, ...more) => provider.buildUnilateralExit({
    prepared: quote.prepared, signer, fundingInputs: [{ type: 'p2wpkh', txid: FEE_TXID, vout: 258, valueSats, pubkey: '02' }, ...more],
  });
  const exit = withBuild(funded, await signedWith(9842));
  assert.equal(asked[1][0].prepared, QUOTE, 'the SDK gets its own answer back');
  assert.equal(asked[1][1], signer);
  assert.deepEqual([fromAmountSat(exit), feeMoneyUsedSat(exit), arrivedSat(exit)], [585, 8669, 25164]);
  // Measured the same way with 11,000 more fee money.
  assert.equal(arrivedSat(withBuild(funded, await signedWith(20842))), 36164);
  // The SDK leaves an input it does not need on its address: it is not spent, so it does not arrive.
  const unused = { type: 'p2wpkh', txid: FEE_TXID, vout: 1, valueSats: 500, pubkey: '02' };
  assert.equal(arrivedSat(withBuild(funded, await signedWith(9842, unused))), 25164);
});

test('only what leaves without the operators is quoted', async () => {
  const mixed = { ...QUOTE, leaves: [...QUOTE.leaves, operators('c', 4096)], recoverableValueSats: 28672, cooperativeFeeSats: 300 };
  const { provider, asked } = harness((selection) => (selection.type === 'all' ? mixed : QUOTE));
  const quote = await provider.prepareUnilateralExit(ask);
  assert.deepEqual(asked.map(r => r.selection), [{ type: 'all' }, { type: 'specific', leafIds: ['a', 'b'] }]);
  assert.equal(quote.recoverableValueSat, 24576);
  assert.equal(quote.prepared, QUOTE);
});

test('money only the operators can move, or none at all, is an empty quote', async () => {
  for (const leaves of [[operators('c', 4096)], []]) {
    const { provider, asked } = harness(() => ({ ...QUOTE, leaves, funding: undefined }));
    const quote = await provider.prepareUnilateralExit(ask);
    assert.deepEqual([quote.recoverableValueSat, quote.singleUtxoFundingSat, quote.leaves], [0, 0, []]);
    assert.equal(asked.length, 1);
  }
});

test('money the operators moved is quoted piece by piece, each with its own fee', async () => {
  // The last piece can no longer pay for itself by the time it is quoted alone.
  const worth = { c: 4096, d: 8192, sent: 1024, gone: 2048 };
  const { provider, asked } = harness((selection) => {
    const ids = selection.leafIds || Object.keys(worth);
    const kept = ids.filter(id => !(selection.leafIds && id === 'gone'));
    return { ...QUOTE, leaves: [...(selection.leafIds ? [] : QUOTE.leaves), ...kept.map(id => operators(id, worth[id]))], recoverableValueSats: worth[ids[0]] || 0, cooperativeFeeSats: 1177, funding: undefined };
  });
  const quotes = await provider.quoteMovedFunds({ ...ask, exceptLeafIds: ['sent'] });
  assert.deepEqual(asked.map(r => r.selection), [{ type: 'recoverableOnly' }, { type: 'specific', leafIds: ['c'] }, { type: 'specific', leafIds: ['d'] }, { type: 'specific', leafIds: ['gone'] }]);
  assert.deepEqual(quotes.map(({ prepared, ...figures }) => figures), [
    { leafId: 'c', amountSat: 4096, feeSat: 1177, arrivesSat: 2919 },
    { leafId: 'd', amountSat: 8192, feeSat: 1177, arrivesSat: 7015 },
  ]);
});

test('signing one piece says when it is already on its way, when Spark is away, and gives the SDK its own answer back', async () => {
  const provider = new BreezSparkWalletProvider('moved-test', { name: 'Test' });
  let answer;
  provider.sdk = { recoverFunds: async () => answer, checkRecoverFunds: async ({ recovery }) => ({ recovery, verdict: { type: recovery.transactions.length ? 'valid' : 'done' } }) };
  provider.isConnected = true;
  const failed = (type) => { answer = { failed: [{ leafId: 'c', error: { type } }], transactions: [] }; };
  for (const [type, code] of [['replacementFeeTooLow', 'ALREADY_SENT'], ['operatorsUnavailable', 'SPARK_UNAVAILABLE'], ['generic', 'NOT_SIGNED']]) {
    failed(type);
    await assert.rejects(provider.signMovedFunds(QUOTE), { code });
  }
  answer = { failed: [], transactions: [{ kind: 'cooperative', txid: 'T', txHex: '02', dependsOn: [], status: { type: 'unverified' } }] };
  const signed = await provider.signMovedFunds(QUOTE);
  assert.deepEqual([signed.txid, signed.txHex, JSON.parse(signed.recovery)], ['T', '02', answer]);
  assert.equal(await provider.isMovedFundsReturnDone(signed.recovery), false);
  answer = { failed: [], transactions: [] };
  assert.equal(await provider.signMovedFunds(QUOTE), null, 'it already arrived');
});

test('the same leaves are named again before signing', async () => {
  const { provider, asked } = harness(() => QUOTE);
  await provider.prepareUnilateralExit({ ...ask, leafIds: ['a', 'b'] });
  assert.deepEqual(asked[0].selection, { type: 'specific', leafIds: ['a', 'b'] });
});
