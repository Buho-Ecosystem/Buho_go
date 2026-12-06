import { Capacitor, registerPlugin } from '@capacitor/core';

const http = registerPlugin('NodeHttp');
const secrets = registerPlugin('NodeSecrets');

function nodeError(code) {
  return Object.assign(new Error(code), { code });
}

function requireNative() {
  if (!Capacitor.isNativePlatform()) throw nodeError('NODE_NATIVE_ONLY');
}

function invalid() {
  throw nodeError('NODE_INVALID_ARGUMENT');
}

function parseEndpoint(raw) {
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw) || /[\s\\#]/.test(raw)) invalid();
  let url;
  try {
    url = new URL(raw);
  } catch {
    invalid();
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'onion' || host.endsWith('.onion') || url.username || url.password) invalid();
  for (const key of url.searchParams.keys()) {
    if (/macaroon/i.test(key)) invalid();
  }
  return url;
}

function trustPolicy(trust) {
  if (trust?.mode === 'system' && trust.sha256 == null) return { mode: 'system' };
  if (trust?.mode === 'pin' && typeof trust.sha256 === 'string' && /^[a-f\d]{64}$/i.test(trust.sha256)) {
    return { mode: 'pin', sha256: trust.sha256.toLowerCase() };
  }
  invalid();
}

function isMacaroon(value) {
  return typeof value === 'string' && value.length <= 131072 && /^(?:[a-f\d]{2})+$/i.test(value);
}

function requestHeaders(headers) {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) invalid();
  const result = {};
  for (const [key, value] of Object.entries(headers)) {
    const name = key.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(result, name)) invalid();
    if (name === 'grpc-metadata-macaroon' && isMacaroon(value)) result[name] = value;
    else if (['content-type', 'accept'].includes(name) && value === 'application/json') result[name] = value;
    else invalid();
  }
  return result;
}

export async function nodeRequest(options = {}) {
  requireNative();
  const { url, method = 'GET', headers = {}, body, timeoutMs = 10000, trust } = options;
  const endpoint = parseEndpoint(url);
  if (!['GET', 'POST'].includes(method) || !Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 120000) invalid();
  if (body !== undefined && (method !== 'POST' || typeof body !== 'string')) invalid();
  return http.request({ url: endpoint.href, method, headers: requestHeaders(headers),
    ...(body === undefined ? {} : { body }), timeoutMs, trust: trustPolicy(trust) });
}

export async function peekCertificate({ host, port } = {}) {
  requireNative();
  if (typeof host !== 'string' || !host || /[\s\\/?#@%]/.test(host) ||
      !Number.isInteger(port) || port < 1 || port > 65535) invalid();
  const authority = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host;
  const url = parseEndpoint('https://' + authority + ':' + port);
  return http.peekCertificate({ host: url.hostname.replace(/^\[|\]$/g, ''), port });
}

function secretId(id) {
  requireNative();
  if (typeof id !== 'string' || !/^[a-z\d_-]{1,128}$/i.test(id)) invalid();
  return id;
}

export async function setNodeSecret(id, value) {
  const key = secretId(id);
  if (!isMacaroon(value)) invalid();
  await secrets.set({ id: key, value });
}

export async function getNodeSecret(id) {
  const { value } = await secrets.get({ id: secretId(id) });
  if (value !== null && !isMacaroon(value)) throw nodeError('NODE_SECRET_UNREADABLE');
  return value;
}

export async function removeNodeSecret(id) {
  await secrets.remove({ id: secretId(id) });
}
