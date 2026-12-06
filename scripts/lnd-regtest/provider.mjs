import assert from 'node:assert/strict';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';
import { cli, compose, nodes, prepare } from './prepare.mjs';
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
              return new Error('NODE_CERT_CHANGED');
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
          res.on('error', reject);
        },
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end(body);
    });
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
    if (file === 'admin') {
      assert.ok((await provider.getBalance()).balance > 0);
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
