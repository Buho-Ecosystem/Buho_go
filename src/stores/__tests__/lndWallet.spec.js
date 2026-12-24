import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHarness } from './sparkWalletHarness.js';
import { capabilitiesOf } from '../../utils/nwcWallet.js';
import { nodeAuthority, nodeBackupRecord } from '../../utils/lndConnect.js';
import { WALLET_TYPES, inferWalletType } from '../../utils/walletKinds.js';

export function nodeStore({pubkey = () => '02' + 'de'.repeat(32)} = {}) {
  const keys = new Map(), connects = [];
  const slot = (id, data) => [id, data.keyRevision || 'original'].join(':');
  const creds = {
    async nodeCredentials(id, data) {
      const current = keys.get(slot(id, data));
      if (!current) throw new Error('NODE_RECONNECT');
      return current;
    },
    async saveNodeCredentials(id, data, macaroon, trust) { keys.set(slot(id, data), {macaroon, trust}); },
    async forgetNodeCredentials(id, data) { keys.delete(slot(id, data)); },
  };
  const make = w => ({
    isConnected: false,
    async connect() {
      const {macaroon} = await creds.nodeCredentials(w.id, w.connectionData);
      if (macaroon === 'bad0') throw new Error('NODE_ACCESS_DENIED');
      connects.push(w.id); this.isConnected = true;
    },
    disconnect() { this.isConnected = false; },
    async getInfo() { return { alias: 'Local test', pubkey: pubkey() }; },
    async getBalance() { return {balance: 100, pending: 0}; },
  });
  const result = createHarness({validate: true, deps: {
    vue: { markRaw: v => v, toRaw: v => v },
    '../utils/lndConnect.js': {nodeAuthority, nodeBackupRecord},
    '../providers/WalletFactory': {WALLET_TYPES, inferWalletType, createWalletProvider: make},
    '../services/nodeCredentials.js': creds,
  }});
  result.store.savedStateLoaded = true;
  return {...result, keys, connects};
}

export const node = {
  host: 'node.test', port: 8080, permissions: ['offchain:read'], expiresAt: null, caveats:{},
  macaroon: 'd1'.repeat(64), trust: { mode: 'pin', sha256: 'c2'.repeat(32) },
};

test('a saved node contains its public settings, and removal erases its device credential', async () => {
  const {store, keys} = nodeStore();
  const wallet = await store.addLndWallet(node, 'Test node');
  assert.equal(keys.size, 1);
  assert.equal(store.getProvider(wallet.id).isConnected, true);
  const publicState = JSON.stringify([...localStorage.map.values()]);
  assert.ok(publicState.includes('node.test'));
  assert.ok(!publicState.includes(node.macaroon));
  assert.ok(!publicState.includes(node.trust.sha256));
  assert.ok(!JSON.stringify(wallet).includes(node.macaroon));
  await store.disconnectWallet(wallet.id);
  await store.connectWallet(wallet.id);
  await store.removeWallet(wallet.id);
  assert.equal(keys.size, 0);
  assert.equal(store.wallets.length, 0);
});

test('refused authentication rolls the add back and removes its provisional key', async () => {
  const {store, keys} = nodeStore();
  await assert.rejects(store.addLndWallet({...node, macaroon: 'bad0'}, 'Test'), /NODE_ACCESS_DENIED/);
  assert.equal(keys.size, 0);
  assert.equal(store.wallets.length, 0);
  assert.ok(!JSON.stringify([...localStorage.map.values()]).includes('bad0'));
});

test('key replacement authenticates to the same node before committing and preserves the wallet id', async () => {
  const {store, keys} = nodeStore();
  const wallet = await store.addLndWallet(node, 'Original');
  const before = store.getProvider(wallet.id);
  await assert.rejects(store.replaceLndWalletKey(wallet.id, {...node, host:'another.test'}), /NODE_DIFFERENT_NODE/);
  const changed = {...node, trust: { mode:'pin', sha256:'ee'.repeat(32) }};
  await assert.rejects(store.replaceLndWalletKey(wallet.id, changed), /NODE_CONFIRM_NEW_PIN/);
  await assert.rejects(store.replaceLndWalletKey(wallet.id, {...node, macaroon:'bad0'}), /NODE_ACCESS_DENIED/);
  assert.equal(keys.size, 1);
  assert.equal(store.getProvider(wallet.id), before);
  const updated = {...node, macaroon:'a2'.repeat(64), permissions:['invoices:read','invoices:write']};
  assert.equal(store.balances[wallet.id], 100);
  const replaced = await store.replaceLndWalletKey(wallet.id, updated);
  assert.equal(store.balances[wallet.id], undefined);
  assert.equal(replaced.id, wallet.id);
  assert.equal(replaced.name, 'Original');
  assert.equal(keys.size, 1);
  assert.ok(replaced.connectionData.keyRevision);
  assert.equal(before.isConnected, false);
  assert.deepEqual(replaced.connectionData.permissions, updated.permissions);
  await store.disconnectWallet(wallet.id);
  await store.connectWallet(wallet.id);
  const disk = JSON.stringify([...localStorage.map.values()]);
  assert.ok(!disk.includes(updated.macaroon) && !disk.includes(node.trust.sha256));
  await store.removeWallet(wallet.id);
  assert.equal(keys.size, 0);
});

test('a refused durable save restores the old connection and forgets the staged key', async () => {
  const {store, keys} = nodeStore();
  const wallet = await store.addLndWallet(node, 'Original');
  const original = wallet.connectionData;
  store.persistState = async () => { throw new Error('disk full'); };
  await assert.rejects(store.replaceLndWalletKey(wallet.id, node), /disk full/);
  assert.equal(keys.size, 1);
  assert.equal(wallet.connectionData, original);
  assert.equal(store.getProvider(wallet.id).isConnected, true);
});

test('a different node cannot replace the saved identity during reconnect', async () => {
  let key = '02' + 'de'.repeat(32);
  const {store} = nodeStore({pubkey: () => key});
  const wallet = await store.addLndWallet(node, 'Original');
  const original = wallet.connectionData.pubkey;
  await store.disconnectWallet(wallet.id);
  key = '03' + 'ed'.repeat(32);
  await assert.rejects(store.ensureLndConnected(wallet.id), /NODE_DIFFERENT_NODE/);
  assert.equal(wallet.connectionData.pubkey, original);
  assert.equal(store.connectionStates[wallet.id].connected, false);
  assert.notEqual(store.walletInfos[wallet.id]?.pubkey, key);
});

test('missing device credentials require fingerprint confirmation before reenrollment', async () => {
  const {store, keys} = nodeStore();
  const wallet = await store.addLndWallet(node, 'Original');
  keys.clear();
  await assert.rejects(store.replaceLndWalletKey(wallet.id, node), /NODE_CONFIRM_NEW_PIN/);
  await store.replaceLndWalletKey(wallet.id, node, node.trust.sha256);
  assert.equal(keys.size, 1);
});

test('a wallet connection sheet prevents a new outgoing payment', async () => {
  const {store} = nodeStore();
  const wallet = await store.addLndWallet(node, 'Original');
  store.showLndAttention(wallet.id, true);
  try {
    assert.throws(() => store.trackedSend({walletId:wallet.id, walletType:'lnd', target:'invoice'},
      () => assert.fail('payment must stay on the phone')), /NODE_BUSY/);
  } finally { store.showLndAttention(wallet.id, false); }
});

test('a transient connection error preserves the provider and a refused key closes it', async () => {
  const {store} = nodeStore();
  const wallet = await store.addLndWallet(node, 'Original');
  const provider = store.getProvider(wallet.id);
  provider.onConnectionError('NODE_TIMEOUT');
  assert.equal(provider.isConnected, true);
  provider.onConnectionError('NODE_ACCESS_DENIED');
  assert.equal(provider.isConnected, false);
});

test('restoring node metadata discards credential fields and requires explicit enrollment', async () => {
  const {store, keys, connects} = nodeStore();
  const entry = {...node, name:'Restored', keyRevision:'previous', permissions:['offchain:read']};
  const restored = await store.restoreLndRecord(entry);
  assert.equal(restored.connectionData.trust, null);
  assert.equal(capabilitiesOf(restored).send, false);
  assert.equal(capabilitiesOf(restored).balance, false);
  assert.equal(keys.size, 0);
  assert.deepEqual(connects, []);
  assert.ok(!JSON.stringify(restored).includes(node.macaroon));
  assert.ok(!JSON.stringify(restored).includes(node.trust.sha256));
  await assert.rejects(store.ensureLndConnected(restored.id), /NODE_RECONNECT/);
  assert.equal(await store.restoreLndRecord(entry), null);
});
