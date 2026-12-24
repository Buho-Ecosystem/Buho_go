/**
 * What the support log says about the app's own events, as lines: one place
 * words them, so the log reads the same for every kind of wallet.
 *
 * A wallet is named by its kind and the end of its id; a payment by its
 * result and, when it failed, the wallet's code for it. Never an amount, a
 * recipient or a note. Free text (an error's message) is cleaned by the log
 * itself when the line is kept.
 *
 * Pure: no store, no clock.
 */
import { tagOf, walletTag } from './supportLogCleaning.js';

/** A line for the log: `{ source, level, text, channel? }`. */
const line = (source, level, text, channel) => ({ source, level, text, ...(channel && { channel }) });

// Only known component prefixes can name a source. Arbitrary console
// values must never become identifiers or create unbounded rate buckets.
const COMPONENTS = new Set([
  'wallet', 'txmetadata', 'addressbook', 'notifications', 'arkade', 'validatewallets',
  'vouchers', 'scanneroverlay', 'auto-transfer', 'wallet-hydration', 'settings',
  'nostr', 'identity', 'wallet-store', 'nfc', 'nativescanner', 'breez', 'spark',
  'security', 'opensends', 'lnbits', 'nwc', 'profile', 'quick-access',
]);

export function consoleSource(prefix) {
  const name = typeof prefix === 'string' && /^\[([a-z-]+)\]/i.exec(prefix)?.[1]?.toLowerCase();
  return COMPONENTS.has(name) ? name : 'app';
}

const KINDS = new Set(['spark', 'lnbits', 'nwc', 'arkade', 'lnd']);
/** A wallet's kind as the log names it; anything unknown is 'wallet'. */
export const walletKind = (type) => (KINDS.has(String(type || '').toLowerCase()) ? String(type).toLowerCase() : 'wallet');

/**
 * Every wallet's connection as it stands: `{ [walletId]: { kind, connected, error } }`.
 * @param {{ wallets?: { id: string, type: string }[], connectionStates?: Record<string, { connected?: boolean, error?: unknown }> }} store
 */
export function connectionSnapshot(store) {
  const snapshot = {};
  for (const wallet of store?.wallets || []) {
    const state = store.connectionStates?.[wallet.id];
    const error = state?.error;
    snapshot[wallet.id] = {
      kind: walletKind(wallet.type),
      connected: !!state?.connected,
      error: error ? String(error?.code || error?.message || error) : '',
    };
  }
  return snapshot;
}

/** What changed between two snapshots, as lines: a wallet added or gone, connected, lost, or failing with something new. */
export function connectionChanges(before = {}, after = {}) {
  const lines = [];
  for (const [id, now] of Object.entries(after)) {
    const was = before[id];
    const name = `wallet ${walletTag(id)}`;
    if (now.connected && !was?.connected) lines.push(line(now.kind, 'info', `${name} connected`));
    else if (!now.connected && now.error && now.error !== was?.error) lines.push(line(now.kind, 'warn', `${name} not connected: ${now.error}`));
    else if (!now.connected && was?.connected) lines.push(line(now.kind, 'warn', `${name} lost its connection`));
  }
  for (const [id, was] of Object.entries(before)) {
    if (!after[id]) lines.push(line(was.kind, 'info', `wallet ${walletTag(id)} removed`));
  }
  return lines;
}

// A short, consistent tag links a late wallet answer across sessions. It
// comes from the random local record ID, never an address or provider ID.
const PAYMENT_EVENTS = {
  started: ['info', 'started'],
  unknown: ['warn', 'not confirmed'],
  settled: ['info', 'confirmed'],
  failed: ['error', 'failed'],
  refused: ['error', 'refused'],
  review: ['warn', 'repeat payment held for review'],
  cancelled: ['info', 'another payment cancelled'],
  approved: ['info', 'separate payment approved'],
};

export function paymentEvent(record, state, code) {
  const event = PAYMENT_EVENTS[state];
  if (!event || !record?.id) return null;
  const [level, message] = event;
  const context = ['auto-transfer', 'transfer', 'batch'].includes(record.context) ? record.context : 'payment';
  const ref = tagOf(String(record.id));
  const payer = walletKind(record.walletType) + ' ' + walletTag(record.walletId);
  const reason = typeof code === 'string' && /^[A-Z][A-Z_]{1,39}$/.test(code) ? ' (' + code + ')' : '';
  return line('send', level, payer + ' · ' + context + ' #' + ref + ' · ' + message + reason);
}

/** Events of the Spark connection that mean trouble; the rest are its ordinary rounds. */
const SPARK_TROUBLE = /fail|error|degrad|timeout|stale|rebuild|lost|reject/i;

/**
 * One entry of the Spark connection's own record (services/sparkLifecycle `diag`).
 * Its ordinary rounds come every minute for each wallet, so they go to a
 * channel of their own and never push out what else the app wrote.
 * @param {{ w?: string, event?: string, [key: string]: unknown }} entry already free of balances, addresses and payment ids
 */
export function sparkEvent(entry) {
  const { t: _time, w, event, ...extra } = entry || {};
  const details = Object.entries(extra)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
  const text = `wallet ${walletTag(w)} ${event || 'event'}${details ? ` ${details}` : ''}`;
  return SPARK_TROUBLE.test(text) ? line('spark', 'warn', text) : line('spark', 'info', text, 'spark');
}

/**
 * One line the Spark SDK wrote. Its level comes in either case. Its
 * step-by-step lines go to a channel of their own; the finest (trace) are
 * not kept at all.
 * @param {{ level?: string, line?: string }} entry
 * @returns {{ source: string, level: string, text: string, channel: string }|null}
 */
export function sdkLine(entry) {
  const level = String(entry?.level || '').toLowerCase();
  if (!entry?.line || level === 'trace') return null;
  if (level === 'debug') return line('sdk', 'debug', entry.line, 'sdkdebug');
  return line('sdk', level === 'error' ? 'error' : level === 'warn' || level === 'warning' ? 'warn' : 'info', entry.line, 'sdk');
}
