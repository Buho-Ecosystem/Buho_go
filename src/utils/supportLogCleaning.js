/**
 * The one function every line of the support log passes through before it
 * is kept (services/supportLog.js). Whatever its source, the app's own
 * warnings, a wallet's error, a line the Spark SDK wrote, nothing that could
 * move money or name a person is left in it:
 *
 *   recovery phrases          removed
 *   keys, tokens, secrets     removed
 *   connection links          removed
 *   payment requests,         reduced to their kind and length
 *   addresses                 ("lnbc…(284 chars)")
 *   long hex (hashes, keys)   replaced by a short tag that is the same for
 *                             the same value, so two lines about one payment
 *                             can still be matched, and says nothing else
 *   web addresses             host and query removed, the path kept
 *   notes, names, balances    removed where a line labels them
 *
 * It errs on the side of removing: a line that loses a harmless word is
 * still a log line; one that keeps a secret is a leak. Cleaning a cleaned
 * line changes nothing, so a line may pass through more than once.
 *
 * Pure: no store, no network, no clock.
 */
import { wordlist as RECOVERY_WORDS } from '@scure/bip39/wordlists/english';

/** No line is kept longer than this; an SDK line can run to kilobytes. */
export const LOG_LINE_MAX = 400;

const REMOVED = '[removed]';
const RECOVERY_WORD = new Set(RECOVERY_WORDS);
/** This many recovery-list words in a row is treated as a phrase. Prose reaches three or four by chance. */
const PHRASE_RUN = 8;

/** A short tag for a long value: the same value gives the same tag, and the tag gives nothing back. */
export function tagOf(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/** Runs of recovery-list words: a phrase however it is separated. */
function removePhrases(text) {
  const tokens = text.split(/(\s+)/);
  let first = -1;
  let last = -1;
  let words = 0;
  const close = () => {
    if (words >= PHRASE_RUN) {
      tokens[first] = '[removed words]';
      for (let index = first + 1; index <= last; index += 1) tokens[index] = '';
    }
    first = -1;
    words = 0;
  };
  tokens.forEach((token, index) => {
    if (/^\s*$/.test(token)) return;
    if (RECOVERY_WORD.has(token.toLowerCase().replace(/^["'[(]+|["'\]),.;:]+$/g, ''))) {
      if (first < 0) first = index;
      last = index;
      words += 1;
    } else close();
  });
  close();
  return tokens.join('');
}

// What a line may label a secret with, and what it may label a person's own words with.
const SECRET_KEYS = '(?:mnemonic|seed(?:[_ ]?phrase)?|secret|password|passphrase|pin|token|api[_-]?key|admin[_-]?key|in[_-]?key|invoice[_-]?key|read[_-]?key|macaroon|preimage|priv(?:ate)?[_-]?key|nsec|authorization|x-api-key|bearer|cookie|k1)';
const PERSONAL_KEYS = '(?:amount(?:[_-]?(?:sats?|msats?))?|description|memo|comment|note|label|payer[_-]?note|nickname|display[_-]?name|contact|lud16|nip05|balance(?:[_-]?(?:sats?|msats?))?)';
const VALUE = '(?:\\[removed\\]|"[^"]*"|\'[^\']*\'|[^\\s,;)}\\]]+)';
const LABELLED_SECRET = new RegExp(`\\b(${SECRET_KEYS})(["']?\\s*[:=]\\s*)${VALUE}`, 'gi');
const LABELLED_PERSONAL = new RegExp(`\\b(${PERSONAL_KEYS})(["']?\\s*[:=]\\s*)${VALUE}`, 'gi');
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;

// Links that are themselves the secret.
const CONNECTION_LINK = /\b(?:nostr\+walletconnect|nostrconnect|bunker|lnbits|lndconnect|clnrest):\/\/\S+/gi;
// One already reduced is left as it is: cleaning a cleaned line changes nothing.
const WEB_ADDRESS = /\b(https?|wss?):\/\/(?!\[host\])[^\s"'<>)\]]+/gi;

// Payment requests, addresses and Nostr names, by their human-readable part.
// After the kind comes an amount, a separator and the data: any run of letters and digits long enough is one.
const BECH32 = /\b(lnbcrt|lnbc|lntbs|lntb|lnurl|lno|bcrt|bc|tb|sparkrt|sprt|spark|tsp|sp|tark|ark|npub|nprofile|nevent|naddr|note|cashu)[0-9a-z]{16,}\b/gi;
const NOSTR_SECRET = /\b(?:nsec|ncryptsec)1[02-9ac-hj-np-z]{20,}\b/gi;
const EXTENDED_KEY = /\b[xyzYZtuvUV](?:pub|prv)[1-9A-HJ-NP-Za-km-z]{40,}\b/g;
const BASE58_ADDRESS = /\b[123mn][1-9A-HJ-NP-Za-km-z]{25,39}\b/g;
const EMAIL_SHAPED = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[A-Za-z]{2,}/g;
const LONG_HEX = /\b(?:0x)?[0-9a-fA-F]{32,}\b/g;
/** What is left that is long, unbroken and mixes letters with digits: a key, a token or an id of some kind. */
const LONG_TOKEN = /[A-Za-z0-9_\-+/=]{26,}/g;

function reduceWebAddress(match, scheme) {
  let path = '';
  try {
    path = new URL(match).pathname;
  } catch {
    return `${scheme}://[host]`;
  }
  // A long path part is an id or a key of some kind.
  const kept = path.split('/').map((part) => (part.length > 20 ? '…' : part)).join('/');
  return `${scheme}://[host]${kept === '/' ? '' : kept}`;
}

/**
 * @param {unknown} text one line, from anywhere
 * @returns {string} the line as it may be kept
 */
export function cleanLogText(text) {
  let line = typeof text === 'string' ? text : String(text ?? '');
  // One line, and never more than can be read: what follows is cut before it is looked at.
  line = line.replace(/[\r\n\t]+/g, ' ').slice(0, LOG_LINE_MAX * 4);
  line = line.replace(CONNECTION_LINK, (match) => `${match.slice(0, match.indexOf(':'))}:${REMOVED}`);
  line = line.replace(NOSTR_SECRET, REMOVED).replace(EXTENDED_KEY, REMOVED);
  line = line.replace(BEARER, `$1 ${REMOVED}`);
  // Web addresses first: their query is where a key travels, and it goes with them.
  line = line.replace(WEB_ADDRESS, reduceWebAddress);
  line = line.replace(LABELLED_SECRET, `$1$2${REMOVED}`).replace(LABELLED_PERSONAL, `$1$2${REMOVED}`);
  line = line.replace(BECH32, (match, kind) => `${kind.toLowerCase()}…(${match.length} chars)`);
  line = line.replace(/\b\d[\d.,]*\s*(?:msats?|sats?|satoshis?|btc)\b/gi, '[amount]');
  line = line.replace(EMAIL_SHAPED, '[address]');
  line = line.replace(LONG_HEX, (match) => `[hex ${tagOf(match.toLowerCase().replace(/^0x/, ''))}]`);
  line = line.replace(BASE58_ADDRESS, '[address]');
  line = line.replace(LONG_TOKEN, (match) => (/[0-9]/.test(match) && /[A-Za-z]/.test(match) ? REMOVED : match));
  line = removePhrases(line);
  line = line.replace(/\s{2,}/g, ' ').trim();
  return line.length > LOG_LINE_MAX ? `${line.slice(0, LOG_LINE_MAX - 1)}…` : line;
}

/** The fields of an object that say what went wrong without saying whose it was. */
const SAFE_FIELDS = ['code', 'status', 'statusCode', 'type', 'kind', 'reason', 'state', 'phase', 'level', 'attempt', 'retry'];

/** One value handed to console.warn or console.error, as text. An object gives only its plain, known fields. */
function describe(value) {
  if (typeof value === 'string') return value;
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Error || (typeof value === 'object' && typeof value.message === 'string')) {
    const code = value.code != null && typeof value.code !== 'object' ? ` ${value.code}` : '';
    return `${value.name || 'Error'}${code}: ${value.message}`;
  }
  if (typeof value !== 'object') return `[${typeof value}]`;
  const fields = SAFE_FIELDS.filter((key) => ['string', 'number', 'boolean'].includes(typeof value[key])).map((key) => `${key}=${value[key]}`);
  return fields.length ? `{${fields.join(' ')}}` : '[object]';
}

/**
 * What console.warn or console.error was called with, as one cleaned line.
 * @param {unknown[]} values
 */
export function cleanLogValues(values) {
  let text = '';
  try {
    text = Array.from(values, describe).join(' ');
  } catch {
    text = '[unreadable]';
  }
  return cleanLogText(text);
}

/** A wallet's id as the log names it: its last six characters. */
export const walletTag = (walletId) => String(walletId || '').replace(/[^A-Za-z0-9]/g, '').slice(-6) || 'none';
