import { X509Certificate } from 'node:crypto';
import { compose, nodes, prepare } from './prepare.mjs';

// Explicit local command for testing the mobile setup screens against these disposable wallets.
await prepare();
for (const { name, port } of nodes) {
  const cmd = (...args) => compose('exec', '-T', name, ...args);
  const cert = new X509Certificate(cmd('cat', '/root/.lnd/tls.cert')).raw.toString('base64url');
  const key = cmd('lncli', '--network=regtest', 'bakemacaroon', '--timeout=3600',
    'info:read', 'offchain:read', 'offchain:write', 'invoices:read', 'invoices:write');
  for (const [platform, host] of [['emulator', '10.0.2.2'], ['simulator', '127.0.0.1']]) {
    console.log(name, platform, 'lndconnect://'+host+':'+port+'?cert='+cert+'&macaroon='+Buffer.from(key, 'hex').toString('base64url'));
  }
}
