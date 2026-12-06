import { getNodeSecret, removeNodeSecret, setNodeSecret } from './nodeHttp.js';
import { nodeAuthority } from '../utils/lndConnect.js';
import { bytesHex } from '../utils/lndCodec.js';

// Both the pin and the key are device-only. Changing the saved destination or trust mode
// cannot make an existing key available at a different endpoint.
async function slot(walletId, data) {
  const origin = nodeAuthority(data.host, data.port);
  if (!['system', 'pin'].includes(data.trust?.mode)) throw new Error('NODE_RECONNECT');
  const fields = [walletId, origin, data.trust.mode];
  if (data.keyRevision) fields.push(data.keyRevision);
  const scope = JSON.stringify(fields);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
  return 'lnd-' + bytesHex(new Uint8Array(digest));
}

export async function nodeCredentials(walletId, data) {
  const id = await slot(walletId, data);
  const sealed = await getNodeSecret(id);
  if (!sealed) throw new Error('NODE_RECONNECT');
  // One secure write replaces both facts atomically. A pinned record starts with
  // its fixed-size SHA-256 digest, followed by the unmodified binary macaroon.
  const pinned = data.trust.mode === 'pin';
  const macaroon = pinned ? sealed.slice(64) : sealed;
  if (!macaroon) throw new Error('NODE_RECONNECT');
  return { macaroon, trust: pinned ? { mode: 'pin', sha256: sealed.slice(0, 64) } : { mode: 'system' } };
}

export async function saveNodeCredentials(walletId, data, macaroon, trust) {
  const id = await slot(walletId, data);
  if (trust.mode !== data.trust.mode || (trust.mode === 'pin' && !/^[\da-f]{64}$/i.test(trust.sha256)))
    throw new Error('NODE_INVALID_TRUST');
  await setNodeSecret(id, (trust.mode === 'pin' ? trust.sha256.toLowerCase() : '') + macaroon);
}

export async function forgetNodeCredentials(walletId, data) {
  if (data.trust) await removeNodeSecret(await slot(walletId, data));
}
