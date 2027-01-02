import '../../__tests__/memoryStorage.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExitDriver, ExitError } from '../emergencyExit.js';
import { isActive } from '../../utils/exitLedger.js';
import { deriveExitAddresses, deriveAllFundingAddresses, exitKeyPath } from '../../utils/exitKeys.js';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const DESTINATION = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const FUNDING = 'bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g';
const CHAIN = [
  { kind: 'fanOut', txid: 'F', txHex: 'f', dependsOn: [], status: { type: 'ready' } },
  { kind: 'node', txid: 'N', txHex: 'n', cpfpTxHex: 'nc', dependsOn: ['F'], status: { type: 'waitingForDependencies' } },
  { kind: 'refund', txid: 'R', txHex: 'r', cpfpTxHex: 'rc', csvTimelockBlocks: 100, dependsOn: ['N'], status: { type: 'waitingForDependencies' } },
  { kind: 'sweep', txid: 'S', txHex: 's', dependsOn: ['R'], status: { type: 'waitingForDependencies' } },
];

const FIGURES = { recoverableValueSat: 89700, totalFeeSat: 8800, fromAmountSat: 500, fromFeeMoneySat: 8300 };

function harness({ recoverable = 89700, fundingSat = 9388, wallets = { w1: { id: 'w1', name: 'Personal', connectionData: { network: 'MAINNET' } } }, deposits = [] } = {}) {
  const chain = { tip: 1000, statuses: {}, utxos: [], broadcasts: [], fees: { medium: 4, slow: 2 } };
  const provider = {
    isConnected: true, calls: { prepare: [], build: [] },
    async prepareUnilateralExit(request) {
      provider.calls.prepare.push(request);
      return { ...FIGURES, recoverableValueSat: recoverable, singleUtxoFundingSat: fundingSat, prepared: 'the SDK quote', feeRateSatPerVbyte: request.feeRateSatPerVbyte, destination: request.destination, leaves: recoverable ? [{ leafId: 'a', value: 50000 }, { leafId: 'b', value: 39700 }] : [] };
    },
    async buildUnilateralExit(request) { provider.calls.build.push(request); return { ...FIGURES, recoverableValueSat: recoverable, leaves: [{ leafId: 'a' }, { leafId: 'b' }], transactions: CHAIN }; },
    async getBalanceSatsLocal() { return 99600; },
  };
  const exits = {};
  const ledger = { exitFor: id => exits[id] || null, set: exit => (exits[exit.walletId] = exit), remove: id => { delete exits[id]; }, get activeExits() { return Object.values(exits).filter(isActive); } };
  const reminders = { scheduled: [], cancelled: [], async schedule(args) { this.scheduled.push(args); return true; }, async cancel(id) { this.cancelled.push(id); } };
  const esplora = {
    async recommendedFees() { return chain.fees; },
    async utxos() { return chain.utxos; },
    async tipHeight() { if (chain.tipError) throw new Error(chain.tipError); return chain.tip; },
    async txStatus(txid) { return chain.statuses[txid] || { known: false, confirmed: false }; },
    async broadcastPackage(hexes) { chain.broadcasts.push(hexes); return {}; },
    async broadcastTx(hex) { chain.broadcasts.push([hex]); return 'ok'; },
  };
  let clock = 1_700_000_000_000;
  const signers = [];
  const driver = createExitDriver({
    getWallet: id => wallets[id] || null,
    getProvider: id => (wallets[id] ? provider : null),
    getMnemonic: async () => MNEMONIC,
    getDepositAddresses: () => deposits,
    ledger, esplora, reminders,
    createSigner: async key => { signers.push(key); return { signPsbt: async b => b }; },
    now: () => clock,
  });
  return { driver, provider, chain, ledger, reminders, signers, exits, esplora, tick: ms => { clock += ms; } };
}

test('start quotes at the medium fee tier, derives both addresses from the words, and is idempotent', async () => {
  const h = harness();
  const exit = await h.driver.start('w1');
  assert.equal(exit.stage, 'fund');
  assert.equal(exit.destination.address, DESTINATION);
  assert.equal(exit.destination.source, 'derived');
  assert.equal(exit.funding.address, FUNDING);
  assert.equal(exit.funding.requiredSat, 9388);
  assert.equal(h.provider.calls.prepare[0].feeRateSatPerVbyte, 4);
  assert.equal(await h.driver.start('w1'), exit);
  await assert.rejects(() => harness({ recoverable: 0 }).driver.start('w1'), error => error instanceof ExitError && error.code === 'NOTHING_TO_EXIT');
});

test('a custom destination re-quotes and must be a plain Bitcoin address', async () => {
  const h = harness();
  await h.driver.start('w1');
  const custom = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
  const exit = await h.driver.setDestination('w1', custom);
  assert.deepEqual(exit.destination, { address: custom, source: 'custom' });
  assert.equal(h.provider.calls.prepare.at(-1).destination, custom);
  await assert.rejects(() => h.driver.setDestination('w1', 'alice@example.com'), error => error.code === 'DESTINATION_NOT_ONCHAIN');
  await assert.rejects(() => h.driver.setDestination('w1', custom, { excluded: [custom] }), error => error.code === 'DESTINATION_SPARK_DEPOSIT');
});

test('fee money is watched until confirmed, and the exit can be cancelled until it is signed', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: false }];
  assert.equal((await h.driver.tick('w1')).stage, 'fund');
  await assert.rejects(() => h.driver.confirmSend('w1'), error => error.code === 'NOT_READY');
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  assert.equal((await h.driver.tick('w1')).stage, 'ready');
  await h.driver.cancel('w1');
  assert.equal(h.ledger.exitFor('w1'), null);
  assert.deepEqual(h.reminders.cancelled, ['w1']);
});

test('confirming signs with the fee money key and walks the chain to done', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  await h.driver.tick('w1');
  let exit = await h.driver.confirmSend('w1');
  assert.equal(h.signers.length, 1);
  assert.equal(h.signers[0].length, 32);
  const build = h.provider.calls.build[0];
  assert.deepEqual(build.fundingInputs, [{ type: 'p2wpkh', txid: 'fee', vout: 0, valueSats: 9500, pubkey: exit.funding.publicKeyHex }]);
  assert.equal(build.prepared, 'the SDK quote');
  assert.deepEqual(h.provider.calls.prepare.at(-1).leafIds, ['a', 'b']);
  assert.equal(exit.stage, 'send');
  assert.deepEqual(h.chain.broadcasts, [['f']]);
  await assert.rejects(() => h.driver.cancel('w1'), error => error.code === 'LOCKED');

  h.chain.statuses.F = { known: true, confirmed: true, blockHeight: 1001 };
  h.chain.tip = 1001;
  exit = await h.driver.tick('w1');
  assert.deepEqual(h.chain.broadcasts.at(-1), ['n', 'nc']);
  assert.equal(exit.stage, 'send');

  h.chain.statuses.N = { known: true, confirmed: true, blockHeight: 1002 };
  h.chain.tip = 1002;
  exit = await h.driver.tick('w1');
  assert.equal(exit.stage, 'unlock');
  assert.equal(exit.unlock.height, 1102);
  assert.equal(h.reminders.scheduled.length, 1);
  assert.equal(h.reminders.scheduled[0].at, exit.unlock.estimatedAt);
  assert.equal(exit.reminderAt, exit.unlock.estimatedAt);
  assert.equal(h.chain.broadcasts.length, 2);

  h.chain.tip = 1101;
  exit = await h.driver.tick('w1');
  assert.deepEqual(h.chain.broadcasts.at(-1), ['r', 'rc']);
  assert.equal(h.reminders.scheduled.length, 1);

  h.chain.statuses.R = { known: true, confirmed: true, blockHeight: 1102 };
  h.chain.tip = 1102;
  exit = await h.driver.tick('w1');
  assert.deepEqual(h.chain.broadcasts.at(-1), ['s']);
  assert.equal(exit.stage, 'sweep');

  h.chain.statuses.S = { known: true, confirmed: true, blockHeight: 1103 };
  h.chain.tip = 1103;
  exit = await h.driver.tick('w1');
  assert.equal(exit.stage, 'done');
  assert.deepEqual(h.reminders.cancelled, ['w1']);
  assert.equal(h.ledger.activeExits.length, 0);
});

test('a chain outage is recorded and the next pass recovers; higher fees send the exit back for more fee money', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  await h.driver.tick('w1');
  await h.driver.confirmSend('w1');
  h.chain.tipError = 'esplora down';
  let exit = await h.driver.tick('w1');
  assert.equal(exit.lastError, 'esplora down');
  assert.equal(exit.attempts, 1);
  assert.equal(exit.stage, 'send');
  h.chain.tipError = null;
  exit = await h.driver.tick('w1');
  assert.equal(exit.lastError, null);

  const pricier = harness();
  await pricier.driver.start('w1');
  pricier.chain.utxos = [{ txid: 'fee', vout: 0, value: 9400, confirmed: true }];
  await pricier.driver.tick('w1');
  pricier.provider.prepareUnilateralExit = async request => ({ ...FIGURES, singleUtxoFundingSat: 11500, feeRateSatPerVbyte: request.feeRateSatPerVbyte, destination: request.destination, leaves: [{ leafId: 'a' }, { leafId: 'b' }] });
  await assert.rejects(() => pricier.driver.confirmSend('w1'), error => error.code === 'MORE_FEE_MONEY');
  assert.equal(pricier.ledger.exitFor('w1').stage, 'fund');
  assert.equal(pricier.ledger.exitFor('w1').funding.shortfallSat, 2100 + 272, 'and the place a second input takes');
});

test('cancel is queued behind a funding poll in flight, so the poll cannot bring the exit back', async () => {
  const h = harness();
  await h.driver.start('w1');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const realUtxos = h.esplora.utxos;
  h.esplora.utxos = async address => { await gate; return realUtxos(address); };
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  const poll = h.driver.refreshFunding('w1');
  const cancelling = h.driver.cancel('w1');
  release();
  await poll;
  await cancelling;
  assert.equal(h.ledger.exitFor('w1'), null, 'the record stays gone after the poll settles');
  await h.driver.tick('w1');
  assert.equal(h.ledger.exitFor('w1'), null);
});

test('only the fee money the exit needs is signed, and a rebuilt chain re-reads confirmed heights', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.chain.utxos = [
    { txid: 'small', vout: 0, value: 3000, confirmed: true },
    { txid: 'big', vout: 1, value: 9500, confirmed: true },
    { txid: 'extra', vout: 0, value: 50000, confirmed: true },
  ];
  await h.driver.tick('w1');
  h.provider.buildUnilateralExit = async request => {
    h.provider.calls.build.push(request);
    return { ...FIGURES, leaves: [], transactions: CHAIN.map(tx => ({ ...tx, status: { F: { type: 'confirmed', blockHeight: 1001 }, N: { type: 'confirmed' } }[tx.txid] || tx.status })) };
  };
  h.chain.statuses.N = { known: true, confirmed: true, blockHeight: 1002 };
  h.chain.tip = 1002;
  const exit = await h.driver.confirmSend('w1');
  assert.deepEqual(h.provider.calls.build[0].fundingInputs.map(i => i.txid), ['big'], 'the smallest single UTXO that covers the need');
  assert.equal(exit.stage, 'unlock', 'a confirmed step without a height is asked for');
  assert.equal(exit.unlock.height, 1102);
  assert.deepEqual(h.chain.broadcasts, [], 'nothing re-broadcast for confirmed steps');
});

test('fee money sent in two transfers can be signed with', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.chain.utxos = [{ txid: 'first', vout: 0, value: 9000, confirmed: true }];
  const { shortfallSat } = (await h.driver.tick('w1')).funding;
  h.chain.utxos.push({ txid: 'second', vout: 0, value: shortfallSat, confirmed: true });
  assert.equal((await h.driver.tick('w1')).stage, 'ready');
  await h.driver.confirmSend('w1');
  const inputs = h.provider.calls.build[0].fundingInputs;
  assert.deepEqual(inputs.map(i => i.txid), ['first', 'second']);
  assert.equal(inputs.reduce((sum, i) => sum + i.valueSats, 0), 9388 + 272);
});

test('nothing is signed once nothing is left to move', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  await h.driver.tick('w1');
  h.provider.prepareUnilateralExit = async () => ({ recoverableValueSat: 0, leaves: [] });
  await assert.rejects(() => h.driver.confirmSend('w1'), error => error.code === 'NOTHING_TO_EXIT');
  assert.equal(h.signers.length, 0);
  assert.equal(h.ledger.exitFor('w1').stage, 'ready');
  await assert.rejects(() => h.driver.setDestination('w1', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'), error => error.code === 'NOTHING_TO_EXIT');
});

test('the wallet\'s own deposit address is refused as a destination', async () => {
  const h = harness();
  const deposit = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
  await assert.rejects(() => h.driver.start('w1', { destination: deposit, excluded: [deposit] }), error => error.code === 'DESTINATION_SPARK_DEPOSIT');
  assert.equal(h.ledger.exitFor('w1'), null);
});

const twoWallets = () => ({
  w1: { id: 'w1', name: 'Shop', connectionData: { network: 'MAINNET', accountNumber: 1 } },
  w2: { id: 'w2', name: 'Savings', connectionData: { network: 'MAINNET', accountNumber: 2 } },
});

test('two wallets on one phrase exit with separate fee money and destinations', async () => {
  const h = harness({ wallets: twoWallets() });
  const first = await h.driver.start('w1');
  const second = await h.driver.start('w2');
  assert.equal(first.funding.address, FUNDING, 'account 1 keeps the original fee money address');
  assert.equal(first.destination.address, DESTINATION);
  assert.equal(second.funding.address, deriveExitAddresses(MNEMONIC, { accountNumber: 2 }).funding.address);
  assert.equal(second.funding.path, exitKeyPath('mainnet', 3));
  assert.notEqual(second.funding.address, first.funding.address);
  assert.notEqual(second.destination.address, first.destination.address);
});

test('no exit pays into fee money or into any Spark wallet\'s deposit address', async () => {
  const deposit = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';
  const h = harness({ wallets: twoWallets(), deposits: [deposit] });
  const siblingFee = deriveExitAddresses(MNEMONIC, { accountNumber: 2 }).funding.address;
  await assert.rejects(() => h.driver.start('w1', { destination: siblingFee }), error => error.code === 'DESTINATION_EXIT_FUNDING');
  await assert.rejects(() => h.driver.start('w1', { destination: deposit }), error => error.code === 'DESTINATION_SPARK_DEPOSIT');
  assert.equal(h.ledger.exitFor('w1'), null);
  await h.driver.start('w1');
  await assert.rejects(() => h.driver.setDestination('w1', FUNDING), error => error.code === 'DESTINATION_EXIT_FUNDING');
  for (const address of deriveAllFundingAddresses(MNEMONIC)) {
    assert.deepEqual(await h.driver.checkDestination('w2', address), { ok: false, reason: 'exit_funding' });
  }
  assert.equal((await h.driver.checkDestination('w2', DESTINATION)).ok, true);
});

test('an exit started under the shared layout still signs with the key it recorded', async () => {
  const h = harness({ wallets: twoWallets() });
  await h.driver.start('w2');
  // What an account-2 exit looked like before per-account keys.
  const legacy = deriveExitAddresses(MNEMONIC, { accountNumber: 1 }).funding;
  h.exits.w2 = { ...h.exits.w2, funding: { ...h.exits.w2.funding, address: legacy.address, path: legacy.path, publicKeyHex: legacy.publicKeyHex } };
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  await h.driver.tick('w2');
  const exit = await h.driver.confirmSend('w2');
  assert.equal(exit.stage, 'send');
  assert.equal(h.signers.length, 1);
  assert.equal(h.provider.calls.build[0].fundingInputs[0].pubkey, legacy.publicKeyHex);

  // A record from before paths were stored signs on the original index.
  const older = harness();
  await older.driver.start('w1');
  delete older.exits.w1.funding.path;
  older.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  await older.driver.tick('w1');
  assert.equal((await older.driver.confirmSend('w1')).stage, 'send');
});

test('a damaged fee money path never reaches a signer', async () => {
  const h = harness();
  await h.driver.start('w1');
  h.exits.w1.funding.path = "m/84'/0'/0'/0/0";
  h.chain.utxos = [{ txid: 'fee', vout: 0, value: 9500, confirmed: true }];
  await h.driver.tick('w1');
  await assert.rejects(() => h.driver.confirmSend('w1'), /Unknown fee money path/);
  assert.equal(h.signers.length, 0);
  assert.equal(h.ledger.exitFor('w1').stage, 'ready', 'nothing was signed or sent');
});

test('fee money left at an earlier address is summed for the exit screen', async () => {
  const h = harness();
  h.chain.utxos = [{ txid: 'a', vout: 0, value: 4000, confirmed: true }, { txid: 'b', vout: 1, value: 600, confirmed: false }];
  assert.equal(await h.driver.legacyFundingSat('w1', FUNDING), 4600);
  assert.equal(await h.driver.legacyFundingSat('w1', null), 0);
});

test('an exit begun under the shared layout keeps its fee money to itself', async () => {
  const h = harness({ wallets: twoWallets() });
  await h.driver.start('w2');
  // A Personal exit from before per-account keys, still collecting fee money at /0/1.
  h.exits.w2 = { ...h.exits.w2, funding: { ...h.exits.w2.funding, address: FUNDING } };
  await assert.rejects(() => h.driver.start('w1'), error => error.code === 'FUNDING_IN_USE');
  await h.driver.cancel('w2');
  assert.equal((await h.driver.start('w1')).funding.address, FUNDING, 'free again once that exit is gone');
});
