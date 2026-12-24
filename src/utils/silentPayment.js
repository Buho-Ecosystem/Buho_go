/**
 * Silent payment addresses (BIP-352): one address a person can publish and
 * reuse. Every payment to it arrives at a new Bitcoin address only the
 * recipient can link to it.
 *
 * The address is bech32m: a version word, then a 33-byte scan key and a
 * 33-byte spend key. Its `sp` prefix is also Spark's legacy one, so the
 * prefix never decides: a Spark address is one bare key, and the payload
 * tells the two apart.
 */
import { bech32m } from 'bech32';

/** Mainnet, the test networks, and regtest as the Spark SDK spells it. */
const HRPS = Object.freeze(['sp', 'tsp', 'sprt']);
const BECH32_LIMIT = 1023;
const KEYS_BYTES = 66;
/** The version a wallet can pay today, and the one the BIP forbids. */
const PAYABLE_VERSION = 0;
const FORBIDDEN_VERSION = 31;

const lower = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

/** The version of a silent payment address, or null when it is not one. */
function versionOf(address) {
  const value = lower(address);
  if (!HRPS.some((hrp) => value.startsWith(`${hrp}1`))) return null;
  try {
    const { prefix, words } = bech32m.decode(value, BECH32_LIMIT);
    const [version, ...payload] = words;
    if (!HRPS.includes(prefix) || version === FORBIDDEN_VERSION) return null;
    const bytes = bech32m.fromWords(payload).length;
    // A later version may carry more after the two keys, never less.
    return (version === PAYABLE_VERSION ? bytes === KEYS_BYTES : bytes >= KEYS_BYTES) ? version : null;
  } catch {
    return null;
  }
}

/**
 * True for a silent payment address of any version, so each one can at least
 * be named. Whether it can be paid is payableSilentPaymentAddress.
 * @param {unknown} address
 */
export function isSilentPaymentAddress(address) {
  return versionOf(address) !== null;
}

/**
 * The address to pay, in its one written form (lower case, as QR codes often
 * carry it in capitals), or '' when it is none, or of a version no wallet
 * here can pay yet.
 * @param {unknown} address
 * @returns {string}
 */
export function payableSilentPaymentAddress(address) {
  return versionOf(address) === PAYABLE_VERSION ? lower(address) : '';
}
