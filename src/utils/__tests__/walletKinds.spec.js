import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inferWalletType, supportsWalletType, WALLET_TYPES } from '../walletKinds.js';
import { capabilitiesOf } from '../nwcWallet.js';
import { walletTypeLabel } from '../walletNames.js';
import { canWalletPay, canWalletReceiveLightning, kioskWalletBlocker } from '../walletCapabilities.js';
import { feeLimitHolder, listPayingWallets } from '../payingWallets.js';
import { routeFor } from '../autoTransfer.js';
import { USE_ALL, useAllPlan } from '../useAll.js';
import { describeSend } from '../openSends.js';
import { createWalletWatch } from '../../services/walletWatch.js';
import { createOpenSendLookup } from '../../services/openSendLookup.js';
import { readLatestTransactionHistory } from '../../services/latestTransactionHistory.js';
import { createHarness } from '../../stores/__tests__/sparkWalletHarness.js';

const kinds = [
  // kind, caption, has provider, has Lightning, fee holder, has receipt watch
  ['spark', 'Spark', true, true, 'app', false],
  ['lnbits', 'LNbits', true, true, 'server', true],
  ['arkade', 'Arkade', true, false, 'none', true],
  ['nwc', 'NWC', true, true, 'none', true],
  ['lnd', 'LND', true, true, 'app', true],
  ['future', '', false, false, null, false],
  ['constructor', '', false, false, null, false],
  [undefined, '', false, false, null, false],
];

for (const [type, label, available, lightning, holder, watched] of kinds) {
  test(`wallet decisions for ${type}`, async () => {
    const wallet = { id: 'test', type, ...(type === 'lnd' && { connectionData:{trust:{mode:'pin'}, permissions:['offchain:read','offchain:write','invoices:read','invoices:write'] } }) };
    assert.equal(walletTypeLabel(wallet), label);
    assert.equal(supportsWalletType(type), available);
    assert.equal(canWalletPay(type, 'lightning_invoice'), lightning);
    assert.equal(canWalletReceiveLightning(wallet), lightning);
    assert.equal(kioskWalletBlocker(wallet) === null, lightning);
    for (const grant of ['send', 'receive', 'balance', 'history', 'lookup']) {
      assert.equal(capabilitiesOf(wallet)[grant], available, grant);
    }
    assert.equal(listPayingWallets({ wallets: [wallet] })[0].usable, lightning);
    assert.equal(feeLimitHolder(type), holder);
    assert.equal(routeFor('nwc', { kind: 'wallet' }, wallet), available ? 'lightning' : null);
    assert.equal(routeFor(type, { kind: 'lightning' }), available ? 'lightning' : null);
    assert.equal(useAllPlan({ walletType: type, destinationType: 'invoice', balanceSats: 100 }),
      available ? USE_ALL.KEEP : USE_ALL.NONE);
    const watch = createWalletWatch({ wallets: () => [wallet] });
    assert.equal(watch.watched().length, Number(watched));
    const send = () => describeSend({ payment: { invoice: 'invoice' }, walletId: wallet.id, walletType: type, amountSats: 10 });
    if (available) {
      assert.equal(send().walletType, type);
    } else {
      assert.throws(send, /Unsupported wallet type/);
      assert.deepEqual(await readLatestTransactionHistory({ wallet }), { rows: [], unsupported: true });
      assert.deepEqual(await createOpenSendLookup({})({ walletType: type }), { state: 'unknown' });
    }
  });
}

test('wallet labels, receipt watching and open-send lookup work without Object.hasOwn', async (t) => {
  t.mock.method(Object, 'hasOwn', () => { throw new Error('Unavailable on this runtime'); });
  const wallets = [{ id: 'real', type: 'nwc' }, { id: 'future', type: 'constructor' }];
  assert.equal(walletTypeLabel(wallets[0]), 'NWC');
  assert.equal(walletTypeLabel(wallets[1]), '');
  assert.deepEqual(createWalletWatch({ wallets: () => wallets }).watched(), [wallets[0]]);
  assert.deepEqual(await createOpenSendLookup({})({ walletType: 'constructor' }), { state: 'unknown' });
});

test('older wallets are identified by their connection data, and an explicit kind wins', () => {
  const cases = [
    [{ nwcUrl: 'nostr+walletconnect://test' }, 'nwc'],
    [{ sealedNwcUrl: 'envelope' }, 'nwc'],
    [{ type: 'NWC', sealedNwcUrl: 'envelope' }, 'nwc'],
    [{ type: 'Spark', connectionData: { encryptedMnemonic: 'encrypted' } }, 'spark'],
    [{ type: 'FUTURE', nwcUrl: 'saved' }, 'FUTURE'],
    [{ connectionData: { encryptedMnemonic: 'encrypted' } }, 'spark'],
    [{ connectionData: { encryptedMnemonic: 'encrypted', arkServerUrl: 'url' } }, 'arkade'],
    [{ connectionData: { serverUrl: 'url', walletId: 'id', adminKey: 'key' } }, 'lnbits'],
    [{ type: 'future', nwcUrl: 'nostr+walletconnect://test' }, 'future'],
    [{}, null],
  ];
  for (const [wallet, expected] of cases) assert.equal(inferWalletType(wallet), expected);
  assert.equal(WALLET_TYPES.LND, 'lnd');
});

test('unsupported saved records cannot borrow a cached connection and survive validation', async () => {
  const { store } = createHarness({ validate: true });
  const held = ['lnd', 'future'].map(type => ({ id: type, type, name: type }));
  const nwc = { id: 'supported', type: 'nwc', nwcUrl: 'nostr+walletconnect://test' };
  store.wallets = [...held, nwc];
  store.activeWalletId = 'lnd';
  for (const { id } of held) {
    store.connectionStates[id] = { nwcInstance: {} };
    assert.equal(store.getProvider(id), null);
    await assert.rejects(store.nwcConnection(id), /Not an NWC wallet/);
    await assert.rejects(store.connectWallet(id), id === 'lnd' ? /NODE_RECONNECT/ : /Unsupported wallet type/);
  }
  await store.validateWallets();
  assert.deepEqual(store.wallets, [nwc]);
  assert.deepEqual(store._unusableWallets, held);
  assert.equal(store.activeWalletId, nwc.id);
});
