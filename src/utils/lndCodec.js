import { sha256 } from '@noble/hashes/sha2.js';

export function hexBytes(raw) {
  if (typeof raw !== 'string' || !/^(?:[\da-f]{2})+$/i.test(raw)) throw new Error('NODE_INVALID_HEX');
  return Uint8Array.from(raw.match(/../g), (octet) => parseInt(octet, 16));
}

export function bytesHex(bytes) {
  return Array.from(bytes, (octet) => octet.toString(16).padStart(2, '0')).join('');
}

/** Base64 with its padding; `url` for the URL-safe alphabet. */
export function toBase64(bytes, url = false) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary);
  return url ? encoded.replace(/\+/g, '-').replace(/\//g, '_') : encoded;
}

export function fromBase64(value) {
  if (typeof value !== 'string' || !value || value.length > 131072 || !/^[\w/+\-]+={0,2}$/.test(value)) {
    throw new Error('NODE_INVALID_BASE64');
  }
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const bytes = Uint8Array.from(atob(normalized), (char) => char.charCodeAt(0));
    if (toBase64(bytes).replace(/=+$/, '') === normalized.replace(/=+$/, '')) return bytes;
  } catch {
    /* Invalid padding or alphabet. */
  }
  throw new Error('NODE_INVALID_BASE64');
}

export function hashHex(value) {
  if (typeof value === 'string' && /^[a-f\d]{64}$/i.test(value)) return value.toLowerCase();
  const bytes = fromBase64(value);
  if (bytes.length !== 32) throw new Error('NODE_INVALID_HASH');
  return bytesHex(bytes);
}

// A settled payment can carry an optional receipt. Never display a preimage
// which does not prove the hash printed on the invoice.
export function verifiedPreimage(raw, expectedHash) {
  try {
    const preimage = hashHex(raw);
    return bytesHex(sha256(hexBytes(preimage))) === expectedHash ? preimage : null;
  } catch { return null; }
}

// Keep cursors, nanosecond times and channel ids exact. Convert only figures the UI can represent.
export function uint64(value) {
  if (!['string', 'bigint', 'number'].includes(typeof value)) throw new Error('NODE_INVALID_INTEGER');
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('NODE_INVALID_INTEGER');
  if (!/^\d{1,20}$/.test(String(value))) throw new Error('NODE_INVALID_INTEGER');
  const result = BigInt(value);
  if (result > 0xffffffffffffffffn) throw new Error('NODE_INVALID_INTEGER');
  return result;
}

export function safeAmount(value) {
  const result = uint64(value);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('NODE_AMOUNT_OUT_OF_RANGE');
  return Number(result);
}
