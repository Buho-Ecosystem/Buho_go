import { bytesHex, fromBase64 } from './lndCodec.js';
import { readMacaroon } from './lndMacaroon.js';

function invalid() {
  throw new Error('NODE_INVALID_CONNECTION');
}

/** Whether a text is a node's connection code, valid or not. */
export const looksLikeNodeConnection = (raw) => typeof raw === 'string' && /^\s*lndconnect:\/\//i.test(raw);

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

// A typed address may be pasted as a link or with its port. Read the host and the
// port it names (null when none). Plain http is refused by name, never upgraded.
export function readNodeAddress(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const scheme = /^([a-z][a-z\d+.-]*):\/\//i.exec(text)?.[1].toLowerCase();
  if (scheme === 'http') throw new Error('NODE_HTTPS_ONLY');
  if (scheme && scheme !== 'https') invalid();
  if (scheme) {
    let url;
    try {
      url = new URL(text);
    } catch {
      invalid();
    }
    if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) invalid();
    // URL drops a written :443 because it is the https default; keep what was typed.
    const port = url.port ? Number(url.port) : /^https:\/\/(?:\[[^\]]*\]|[^/:]*):0*443\/?$/i.test(text) ? 443 : null;
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
  }
  const named = /^([^:/?#[\]\s]+):(\d{1,5})$/.exec(text) || /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(text);
  if (named) return { host: named[1], port: named[2] ? Number(named[2]) : null };
  return { host: text, port: null };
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
  if (!fields || typeof fields.host !== 'string') invalid();
  const address = readNodeAddress(fields.host);
  const typed = String(fields.port ?? '').trim();
  if (typed && !/^\d{1,5}$/.test(typed)) invalid();
  // One port only: an address that names its own must agree with the port field.
  if (address.port != null && typed && Number(typed) !== address.port) throw new Error('NODE_PORT_MISMATCH');
  const port = address.port ?? (typed ? Number(typed) : NaN);
  const endpoint = new URL(nodeAuthority(address.host, port));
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
