/**
 * Bringing back money the Spark operators moved on-chain: what is offered,
 * that a signed transaction is never lost or sent for twice, and that one
 * piece that fails holds up nothing else. Runs the real driver over the real
 * store, with stand-ins for the wallet and the chain.
 */
import '../../__tests__/memoryStorage.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { createMovedFundsDriver } from '../movedFunds.js';
import { MOVED_FUNDS_STORAGE_KEY, useMovedFundsStore } from '../../stores/movedFunds.js';

const FEE = 1_500;
const DAY = 24 * 60 * 60 * 1000;
const coded = (code) => Object.assign(new Error(code), { code });

/** `leaves`: what the operators moved, leafId -> sats. */
function harness({ leaves = { big: 16_384, small: 4_096, dust: 2_048 } } = {}) {
  localStorage.removeItem(MOVED_FUNDS_STORAGE_KEY);
  setActivePinia(createPinia());
  const store = useMovedFundsStore();
  const world = { asked: [], sent: [], fails: {}, network: null, done: new Set(), exiting: false, at: 1_000_000 };
  const provider = {
    isConnected: true,
    getMovedFundsSatsLocal: async () => Object.values(leaves).reduce((sum, value) => sum + value, 0),
    getL1DepositAddress: async () => 'own-deposit-address',
    quoteMovedFunds: async (request) => {
      world.asked.push(request);
      return Object.entries(leaves).filter(([leafId]) => !request.exceptLeafIds.includes(leafId))
        .map(([leafId, amountSat]) => ({ leafId, amountSat, feeSat: FEE, arrivesSat: amountSat - FEE, prepared: { leafId } }));
    },
    signMovedFunds: async ({ leafId }) => {
      if (world.fails[leafId]) throw coded(world.fails[leafId]);
      return { txid: `tx-${leafId}`, txHex: `hex-${leafId}`, recovery: leafId };
    },
    isMovedFundsReturnDone: async (recovery) => world.done.has(recovery),
  };
  const driver = createMovedFundsDriver({
    getProvider: () => provider, isExiting: () => world.exiting, ledger: store, now: () => world.at,
    esplora: {
      recommendedFees: async () => ({ medium: 4.2 }),
      broadcastTx: async (hex) => { if (world.network) throw coded(world.network); world.sent.push(hex); },
    },
  });
  return { driver, store, world, provider, leaves };
}
const saved = () => Object.keys(JSON.parse(localStorage.getItem(MOVED_FUNDS_STORAGE_KEY) || '{"returns":{}}').returns);
const onItsWay = (store) => store.returnsOf('w').map((entry) => entry.leafId);

test('only what is worth adding to the balance is offered, to the wallet\'s own address, and quotes are not repeated on every sync', async () => {
  const { driver, store, world, leaves } = harness();
  const offer = await driver.look('w');
  assert.deepEqual([offer.amountSat, offer.feeSat, offer.arrivesSat], [20_480, 3_000, 17_480], 'without the piece that would leave 548');
  assert.deepEqual(world.asked, [{ feeRateSatPerVbyte: 5, destination: 'own-deposit-address', exceptLeafIds: [] }]);
  await driver.look('w');
  assert.equal(world.asked.length, 1, 'nothing changed');
  leaves.more = 8_192;
  assert.equal((await driver.look('w')).quotes.length, 3, 'more was moved');
  world.at += DAY;
  await driver.look('w');
  assert.equal(world.asked.length, 3, 'fees change');
  // An emergency exit's own money counts as moved while it runs.
  world.exiting = true;
  assert.equal(await driver.look('w'), null);
  await assert.rejects(driver.bringBack('w', offer));
  assert.deepEqual([store.offerFor('w'), world.sent], [null, []]);
});

test('each piece goes out on its own and is not offered again; one that fails stays on offer', async () => {
  const { driver, store, world } = harness();
  world.fails.small = 'SPARK_UNAVAILABLE';
  assert.deepEqual(await driver.bringBack('w', await driver.look('w')), { arrivesSat: 14_884 });
  assert.deepEqual([world.sent, onItsWay(store), store.offerFor('w').arrivesSat], [['hex-big'], ['big'], 2_596]);
  world.at += DAY;
  assert.equal((await driver.look('w')).quotes.length, 1);
  await assert.rejects(driver.bringBack('w', store.offerFor('w')), { code: 'SPARK_UNAVAILABLE' });
  assert.deepEqual(onItsWay(store), ['big']);
});

test('a transaction is followed until it is in a block, also after a restart and when nobody answered as it went out', async () => {
  const { driver, store, world } = harness({ leaves: { big: 16_384 } });
  world.network = 'UNREACHABLE';
  assert.equal((await driver.bringBack('w', await driver.look('w'))).arrivesSat, 14_884);
  assert.deepEqual([world.sent, saved()], [[], ['w']], 'it may be out: kept');
  world.network = null;
  setActivePinia(createPinia());
  assert.deepEqual(onItsWay(useMovedFundsStore()), ['big'], 'the next start knows it');
  await driver.follow('w');
  assert.deepEqual([world.sent, onItsWay(store)], [['hex-big'], ['big']]);
  world.done.add('big');
  await driver.follow('w');
  assert.deepEqual([world.sent.length, onItsWay(store), saved()], [1, [], []]);
});

test('a transaction in no block after a day is let go, so the piece is offered again at today\'s fee', async () => {
  const { driver, store, world } = harness({ leaves: { big: 16_384 } });
  await driver.bringBack('w', await driver.look('w'));
  world.at += DAY;
  await driver.follow('w');
  assert.deepEqual([onItsWay(store), await driver.look('w')], [['big'], null], 'still has time');
  world.at += DAY;
  await driver.follow('w');
  assert.deepEqual([onItsWay(store), (await driver.look('w')).quotes.length], [[], 1]);
  await driver.bringBack('w', store.offerFor('w'));
  assert.deepEqual([onItsWay(store), store.offerFor('w')], [['big'], null]);
});

test('a transaction the network refuses is dropped, and one sent from elsewhere is left to confirm', async () => {
  const { driver, store, world } = harness({ leaves: { big: 16_384 } });
  world.network = 'REJECTED';
  await assert.rejects(driver.bringBack('w', await driver.look('w')), { code: 'REJECTED' });
  assert.deepEqual([onItsWay(store), store.offerFor('w').quotes.length], [[], 1]);
  world.fails.big = 'ALREADY_SENT';
  assert.deepEqual(await driver.bringBack('w', store.offerFor('w')), { arrivesSat: 0 }, 'its fee is not known here');
  assert.deepEqual([onItsWay(store), store.offerFor('w')], [['big'], null]);
  await driver.follow('w');
  assert.deepEqual(onItsWay(store), ['big']);
  world.at += DAY + 1;
  await driver.follow('w');
  assert.deepEqual(onItsWay(store), []);
});
