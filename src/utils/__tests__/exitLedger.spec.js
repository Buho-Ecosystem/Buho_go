import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newExit, withQuote, withFunding, withBuild, withChain, withError, withoutError, canCancel, isActive, arrivedSat, fromAmountSat, feeMoneyUsedSat, needsAttention, acknowledge, selectFundingInputs } from '../exitLedger.js';

const FIGURES = { recoverableValueSat: 89700, totalFeeSat: 8800, fromAmountSat: 500, fromFeeMoneySat: 8300 };
const quote = { ...FIGURES, singleUtxoFundingSat: 9388, feeRateSatPerVbyte: 4, destination: 'bc1qdest', leaves: [{ leafId: 'a', value: 50000 }, { leafId: 'b', value: 39700 }] };
/** One more input at the quote's 4 sat/vB. */
const SECOND_INPUT = 272;
const base = () => newExit({ walletId: 'w1', walletName: 'Personal', network: 'mainnet', destination: { address: 'bc1qdest' }, funding: { address: 'bc1qfee', publicKeyHex: '02ab', path: "m/84'/0'/0'/0/1" }, quote, balanceSat: 99600, now: 1000 });

test('a new exit waits for fee money and carries the honest triage', () => {
  const exit = base();
  assert.equal(exit.stage, 'fund');
  assert.equal(exit.funding.requiredSat, 9388);
  assert.deepEqual(exit.quote.leafIds, ['a', 'b']);
  assert.equal(exit.triage.notWorthSat, 9900);
  assert.equal(exit.triage.arrivesSat, 89200);
  assert.equal(canCancel(exit), true);
  assert.equal(isActive(exit), true);
});

test('funding settles the stage from confirmed value only', () => {
  let exit = withFunding(base(), [{ txid: 't', vout: 0, value: 9500, confirmed: false }], 2000);
  assert.equal(exit.stage, 'fund');
  assert.equal(exit.funding.shortfallSat, 9388);
  exit = withFunding(exit, [{ txid: 't', vout: 0, value: 9500, confirmed: true }], 3000);
  assert.equal(exit.stage, 'ready');
  assert.equal(exit.funding.confirmedAt, 3000);
  const repriced = withQuote(exit, { ...quote, singleUtxoFundingSat: 10000 }, 99600, 4000);
  assert.equal(repriced.stage, 'fund');
  assert.equal(repriced.funding.shortfallSat, 500 + SECOND_INPUT, 'the next transfer also pays for its own place');
});

test('signing freezes the record and chain facts drive it to done', () => {
  const funded = withFunding(base(), [{ txid: 't', vout: 0, value: 9500, confirmed: true }], 2000);
  const built = withBuild(funded, { ...FIGURES, feeMoneySat: 9500, leaves: quote.leaves, transactions: [
    { kind: 'fanOut', txid: 'F', txHex: 'f', dependsOn: [], status: { type: 'ready' } },
    { kind: 'node', txid: 'N', txHex: 'n', cpfpTxHex: 'nc', dependsOn: ['F'], status: { type: 'waitingForDependencies' } },
    { kind: 'refund', txid: 'R', txHex: 'r', cpfpTxHex: 'rc', csvTimelockBlocks: 10, dependsOn: ['N'], status: { type: 'waitingForDependencies' } },
    { kind: 'sweep', txid: 'S', txHex: 's', dependsOn: ['R'], status: { type: 'waitingForDependencies' } },
  ] }, 5000);
  assert.equal(built.stage, 'send');
  assert.equal(canCancel(built), false);
  assert.throws(() => withQuote(built, quote), /cannot change/);
  let exit = withChain(built, { statuses: {}, tipHeight: 100, now: 6000 });
  assert.deepEqual(exit.broadcastable, ['F']);
  exit = withChain(exit, { statuses: { F: { known: true, confirmed: true, blockHeight: 101 }, N: { known: true, confirmed: true, blockHeight: 102 } }, tipHeight: 103, now: 7000 });
  assert.equal(exit.stage, 'unlock');
  assert.equal(exit.unlock.height, 112);
  assert.equal(exit.unlock.blocksLeft, 8);
  assert.equal(exit.unlock.estimatedAt, 7000 + 8 * 600000);
  assert.equal(exit.sentAt, 7000);
  exit = withChain(exit, { statuses: { R: { known: true, confirmed: true, blockHeight: 112 } }, tipHeight: 112, now: 8000 });
  assert.equal(exit.stage, 'sweep');
  exit = withChain(exit, { statuses: { S: { known: true, confirmed: true, blockHeight: 113 } }, tipHeight: 113, now: 9000 });
  assert.equal(exit.stage, 'done');
  assert.equal(exit.doneAt, 9000);
  assert.equal(isActive(exit), false);
  assert.equal(arrivedSat(exit), 89700 - 500 + (9500 - 8300), 'fee money left over arrives too');
});

test('errors are counted and cleared without touching the stage', () => {
  const exit = withError(base(), new Error('tip unavailable'), 10);
  assert.equal(exit.lastError, 'tip unavailable');
  assert.equal(exit.attempts, 1);
  assert.equal(exit.stage, 'fund');
  assert.equal(withoutError(exit, 20).lastError, null);
});

test('a step already on chain keeps its block; without one the height is still open', () => {
  const funded = withFunding(base(), [{ txid: 't', vout: 0, value: 9500, confirmed: true }], 2000);
  const built = withBuild(funded, { ...FIGURES, leaves: [], transactions: [
    { kind: 'fanOut', txid: 'F', txHex: 'f', dependsOn: [], status: { type: 'confirmed', blockHeight: 101 } },
    { kind: 'node', txid: 'N', txHex: 'n', dependsOn: ['F'], status: { type: 'confirmed' } },
    { kind: 'refund', txid: 'R', txHex: 'r', dependsOn: ['N'], status: { type: 'unverified' } },
  ] });
  assert.deepEqual(built.statuses, { F: { known: true, confirmed: true, blockHeight: 101 }, N: { known: true, confirmed: true, blockHeight: undefined } });
});

test('a finished exit stays as a receipt until acknowledged', () => {
  const done = { ...base(), stage: 'done' };
  assert.equal(needsAttention(done), true);
  const seen = acknowledge(done, 99);
  assert.equal(seen.acknowledgedAt, 99);
  assert.equal(needsAttention(seen), false);
  assert.equal(acknowledge(base(), 5).acknowledgedAt, undefined, 'only a finished exit can be acknowledged');
});

// The two amounts were run against the SDK (0.32.0, regtest, 2 sat/vB): it
// quotes 9,842 for one input and refuses two of them below 9,978, three below 10,114.
test('every further fee money input pays for its own place', () => {
  const exit = (values) => ({ quote: { feeRateSatPerVbyte: 2 }, funding: { requiredSat: 9842, utxos: values.map((value, vout) => ({ txid: 't', vout, value, confirmed: true })) } });
  const pick = (...values) => { const { inputs, ...rest } = selectFundingInputs(exit(values)); return { values: inputs.map(u => u.value), ...rest }; };
  assert.deepEqual(pick(3000, 9842, 50000), { values: [9842], totalSat: 9842, excessSat: 0, shortfallSat: 0, enough: true }, 'one that covers it goes alone');
  assert.deepEqual(pick(9642, 200), { values: [9642, 200], totalSat: 9842, excessSat: 0, shortfallSat: 272, enough: false }, 'the exact rest is not enough');
  assert.deepEqual(pick(9642, 336), { values: [9642, 336], totalSat: 9978, excessSat: 0, shortfallSat: 0, enough: true });
  assert.equal(pick(9442, 200, 472).enough, true);
  assert.deepEqual(pick(9642, 136).values, [9642], 'one that only pays for itself is left alone');
  assert.deepEqual(pick(), { values: [], totalSat: 0, excessSat: 0, shortfallSat: 9842, enough: false });
  const unconfirmed = exit([50000]); unconfirmed.funding.utxos[0].confirmed = false;
  assert.equal(selectFundingInputs(unconfirmed).enough, false);
});

test('the shortfall named is what the next transfer has to bring', () => {
  const first = withFunding(base(), [{ txid: 'a', vout: 0, value: 9000, confirmed: true }]);
  const both = withFunding(first, [{ txid: 'a', vout: 0, value: 9000, confirmed: true }, { txid: 'b', vout: 0, value: first.funding.shortfallSat, confirmed: true }]);
  assert.equal(both.stage, 'ready');
  assert.equal(selectFundingInputs(both).excessSat, 0);
});

test('an exit whose steps need no fee money can be sent right away', () => {
  const free = { ...base().quote, leaves: [{ leafId: 'a', value: 89700 }], singleUtxoFundingSat: 0 };
  const exit = withQuote(base(), free);
  assert.equal(exit.stage, 'ready');
  assert.deepEqual(selectFundingInputs(withFunding(exit, [{ txid: 't', vout: 0, value: 50000, confirmed: true }])).inputs, [], 'and leaves fee money alone');
  assert.equal(withQuote(base(), { ...free, recoverableValueSat: 0, leaves: [] }).stage, 'fund', 'nothing to move is never ready');
});

test('an exit saved by an older version keeps the figures it was shown with', () => {
  const old = { quote: { totalFeeSat: 8800, singleUtxoFundingSat: 9388 }, built: { recoverableValueSat: 89700, totalFeeSat: 8800 } };
  assert.deepEqual([fromAmountSat(old), feeMoneyUsedSat(old), arrivedSat(old)], [0, 9388, 89700]);
});

test('errors keep their code so the page can explain them', () => {
  const exit = withError(base(), Object.assign(new Error('boom'), { code: 'UNREACHABLE' }), 10);
  assert.equal(exit.lastErrorCode, 'UNREACHABLE');
  assert.equal(withoutError(exit, 20).lastErrorCode, null);
});
