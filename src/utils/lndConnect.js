import { bytesHex, fromBase64 } from './lndCodec.js';
import { readMacaroon } from './lndMacaroon.js';

function invalid() {
  throw new Error('NODE_INVALID_CONNECTION');
}

export function nodeAuthority(host, port) {
  if (
    typeof host !== 'string' ||
    /[\s\/@%\\?#]/.test(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    invalid();
  const authority = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host;
  let url;
  try {
    url = new URL('https://' + authority + ':' + port);
  } catch {
    invalid();
  }
  if (/^(?:onion\.?$)|\.onion\.?$/i.test(url.hostname)) throw new Error('NODE_ONION_UNSUPPORTED');
  return url.origin;
}

export async function nodeFingerprint(der) {
  if (!(der instanceof Uint8Array) || der.length < 4 || der[0] !== 0x30) invalid();
  return bytesHex(new Uint8Array(await crypto.subtle.digest('SHA-256', der)));
}

export async function readNodeConnection(input) {
  let fields = input;
  if (typeof input === 'string') {
    const raw = input.trim();
    if (raw.length > 200000 || !/^lndconnect:\/\//i.test(raw) || /[\s\\#]/.test(raw)) invalid();
    let url;
    try {
      url = new URL(raw);
    } catch {
      invalid();
    }
    if (
      url.username ||
      url.password ||
      (url.pathname && url.pathname !== '/') ||
      url.searchParams.getAll('macaroon').length !== 1 ||
      url.searchParams.getAll('cert').length > 1
    )
      invalid();
    fields = {
      host: url.hostname,
      port: Number(url.port || 8080),
      macaroon: url.searchParams.get('macaroon'),
      certificate: url.searchParams.get('cert'),
    };
  }
  if (!fields || typeof fields.host !== 'string' || !/^\d{1,5}$/.test(String(fields.port))) invalid();
  const port = Number(fields.port);
  const endpoint = new URL(nodeAuthority(fields.host.trim(), port));
  const decoded = readMacaroon(fields.macaroon?.trim());
  let trust = null;
  if (fields.certificate != null && fields.certificate !== '') {
    const certificate = fields.certificate.trim();
    const pem = /^-----BEGIN CERTIFICATE-----\s*([a-z\d+/=\s]+)\s*-----END CERTIFICATE-----$/i.exec(
      certificate,
    );
    const der = fromBase64(pem ? pem[1].replace(/\s/g, '') : certificate);
    trust = { mode: 'pin', sha256: await nodeFingerprint(der) };
  }
  return { host: endpoint.hostname.replace(/^\[|\]$/g, ''), port, trust, ...decoded };
}

// A backup can describe the wallet, but cannot enroll a credential or establish trust.
export function nodeBackupRecord(wallet) {
  const { host, port, permissions } = wallet.connectionData || {};
  const endpoint = new URL(nodeAuthority(host, port));
  const grants = Array.isArray(permissions) ? permissions.filter(p =>
    typeof p === 'string' && /^(?:[a-z]{1,24}:[a-z]{1,24}|uri:\/[a-zA-Z0-9.]+\/[a-zA-Z0-9]+)$/.test(p)) : [];
  return { name: String(wallet.name || 'LND').slice(0, 80), host: endpoint.hostname.replace(/^\[|\]$/g, ''),
    port, permissions: grants };
}
