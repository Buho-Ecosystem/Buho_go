import assert from 'node:assert/strict';
import https from 'node:https';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { cli, compose, nodes, prepare, until, mineRegtestBlocks } from './prepare.mjs';
import { LndWalletProvider } from '../../src/providers/LndWalletProvider.js';
import { readMacaroon } from '../../src/utils/lndMacaroon.js';

await prepare();
const wallets = [];
for (const { name, port } of nodes) {
  const cmd = (...args) => compose('exec', '-T', name, ...args);
  const cert = new X509Certificate(cmd('cat', '/root/.lnd/tls.cert'));
  const sha256 = cert.fingerprint256.replaceAll(':', '').toLowerCase();
  const keyDir = '/root/.lnd/data/chain/bitcoin/regtest/';
  const keyFor = (file) => cmd('base64', keyDir + file + '.macaroon').replace(/\s/g, '');
  // Reports what the phone's transport does (NodeHttpPlugin.java, NodeHttp.swift).
  const request = ({ url, method, headers, body, timeoutMs, trust }) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        url,
        {
          method,
          headers,
          ca: cert.toString(),
          agent: false,
          timeout: timeoutMs,
          checkServerIdentity(host, peer) {
            if (
              trust.mode !== 'pin' ||
              peer.fingerprint256.replaceAll(':', '').toLowerCase() !== trust.sha256
            )
              return Object.assign(new Error('certificate refused'), { code: 'NODE_TLS_ERROR' });
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            data += chunk;
            if (method === 'GET' && url.includes('/v2/router/track/') && res.statusCode === 200 && data.includes('\n')) {
              resolve({ status: res.statusCode, headers: res.headers, body: data.split('\n')[0] });
              res.destroy();
            }
          });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
          res.on('error', reject);
        },
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end(body);
    });
  const grants = ['info:read', 'offchain:read', 'offchain:write', 'invoices:read', 'invoices:write'];
  for (const timed of [false, true]) {
    const key = cmd('lncli', '--network=regtest', 'bakemacaroon', ...(timed ? ['--timeout=600'] : []), ...grants);
    const decoded = readMacaroon(key);
    assert.deepEqual([...decoded.permissions].sort(), [...grants].sort());
    if (timed) assert.ok(decoded.expiresAt > Date.now() && decoded.expiresAt <= Date.now() + 601000);
    else assert.equal(decoded.expiresAt, null);
  }
  for (const file of ['admin', 'readonly', 'invoice']) {
    const decoded = readMacaroon(keyFor(file));
    const expected = cli(name, 'printmacaroon', '--macaroon_file=' + keyDir + file + '.macaroon');
    assert.deepEqual([...decoded.permissions].sort(), expected.permissions.sort());
    const config = {
      host: '127.0.0.1',
      port,
      permissions: decoded.permissions,
      trust: { mode: 'pin', sha256 },
    };
    const deps = {
      request,
      credentials: async (_id, data) => ({ macaroon: decoded.macaroon, trust: data.trust }),
    };
    const provider = new LndWalletProvider(name, config, deps);
    await provider.connect();
    assert.equal(provider.isConnected, true);
    if (file === 'readonly') assert.ok((await provider.listChannels()).rows.length > 0);
    if (file === 'invoice') await assert.rejects(provider.listChannels(), /NODE_INSUFFICIENT_ACCESS/);
    if (file === 'admin') {
      assert.ok((await provider.getBalance()).balance > 0);
      const channelList = await provider.listChannels();
      assert.deepEqual(channelList.summary, await provider.channelLimits());
      assert.ok(channelList.rows.some(row => row.state === 'Online' && row.send > 0));
      console.log(name, 'verified channel detail and payment limits');
      wallets.push(provider);
      const changed = new LndWalletProvider(
        name,
        { ...config, trust: { mode: 'pin', sha256: '00'.repeat(32) } },
        deps,
      );
      await assert.rejects(changed.connect(), /NODE_CERT_CHANGED/);
    } else {
      await assert.rejects(provider.payInvoice({ invoice: '' }), /NODE_INSUFFICIENT_ACCESS/);
      provider.disconnect();
    }
  }
  console.log(name, 'connected with admin, read-only and invoice macaroons');
}
for (const [i, payer] of wallets.entries()) {
  const receiver = wallets[1 - i];
  const invoice = await receiver.createInvoice({ amount: 100, description: 'regtest', expiry: 600 });
  assert.equal((await receiver.lookupInvoice(invoice.paymentHash, { strict: true })).paid, false);
  const result = await payer.payInvoice({ invoice: invoice.paymentRequest, feeLimitSats: 3 });
  assert.equal(result.status, 'completed');
  assert.equal(result.paymentHash, invoice.paymentHash);
  assert.ok(result.fee <= 3);
  assert.equal((await payer.outgoingPayment(invoice.paymentHash)).preimage, result.preimage);
  const receipt = await receiver.lookupInvoice(invoice.paymentHash, { strict: true });
  assert.equal(receipt.paid, true);
  assert.equal(receipt.amount, 100);
  assert.equal(receipt.preimage, result.preimage);
  assert.equal((await payer.outgoingPayment('00'.repeat(32))).status, 'never_sent');
  const firstPage = await payer.getTransactions({ limit: 1 });
  const secondPage = await payer.getTransactions({ limit: 1, offset: 1 });
  assert.equal(firstPage.length, 1);
  assert.notEqual(firstPage[0].id, secondPage[0]?.id);
  assert.equal((await payer.getPayment(invoice.paymentHash)).paymentHash, invoice.paymentHash);
  console.log(payer.walletId, 'paid, tracked and verified a settled receipt');
}

// A held payment exercises a live stream which has headers and an in-flight
// update but no final payment yet. Tracking must return promptly enough to reconcile it.
for (const [i, payer] of wallets.entries()) {
  const receiver = nodes[1 - i].name;
  const preimage = randomBytes(32);
  const hash = createHash('sha256').update(preimage).digest('hex');
  const held = cli(receiver, 'addholdinvoice', hash, '50');
  const send = payer.payInvoice({ invoice: held.payment_request, feeLimitSats: 3 });
  // Keep the rejection handled while the fixture looks up the pending state.
  send.catch(() => {});
  try {
    await until('in-flight hold', async () => (await payer.outgoingPayment(hash)).status === 'pending');
    cli(receiver, 'settleinvoice', preimage.toString('hex'));
    assert.equal((await send).preimage, preimage.toString('hex'));
    assert.equal((await payer.outgoingPayment(hash)).status, 'completed');
  } finally {
    try { cli(receiver, 'cancelinvoice', hash); } catch { /* Already settled. */ }
  }
  console.log(payer.walletId, 'tracked a held payment before and after settlement');
}

// Only this extra regtest channel is closed. The two funded fixture channels
// stay available for subsequent payment tests and simulator runs.
const miner = cli('lnd20', 'newaddress', 'p2wkh').address;
const peer = cli('lnd21', 'getinfo').identity_pubkey;
const {funding_txid: txid} = cli('lnd20', 'openchannel', '--node_key=' + peer, '--local_amt=100000');
assert.match(txid, /^[a-f0-9]{64}$/);
let point;
for (const provider of wallets) {
  await until(provider.walletId + ' opening channel', async () => {
    const {rows, summary} = await provider.listChannels();
    const row = rows.find(row => row.point.startsWith(txid + ':'));
    if (row?.state !== 'Opening') return false;
    assert.equal(summary.send, rows.filter(r => r.state === 'Online').reduce((n,r) => n + r.send, 0));
    point = row.point;
    return true;
  });
}
mineRegtestBlocks(6, miner);
await until('new channel can close cooperatively', () =>
  cli('lnd20', 'listchannels').channels.some(row => row.channel_point === point && row.active));
cli('lnd20', 'closechannel', ...point.split(':'));
for (const provider of wallets) {
  await until(provider.walletId + ' closing channel', async () => {
    const {rows, summary} = await provider.listChannels();
    const row = rows.find(row => row.point === point);
    if (row?.state !== 'Closing') return false;
    assert.equal(summary.send, rows.filter(r => r.state === 'Online').reduce((n,r) => n + r.send, 0));
    return true;
  });
  console.log(provider.walletId, 'observed the same channel opening and closing outside spendable capacity');
}
mineRegtestBlocks(6, miner);
