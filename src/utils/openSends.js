/**
 * Open sends: the rules behind "a retried payment never goes out twice".
 *
 * Every payment is written down before a wallet is asked to make it, with
 * what it pays (wallet, recipient, amount). The record stays until the wallet
 * has said how the payment ended. While it stays:
 *   - the same payment tried again is recognised as the same payment, also
 *     after the app was in the background, closed or ended by the phone;
 *   - a wallet that knows payment keys (Spark) is handed the record's id as
 *     its key again, and returns the first payment instead of paying twice;
 *   - a wallet that knows none is first asked how the earlier try ended.
 *
 * What the wallets were measured and read to do is in
 * services/trackedSend.js. Pure and free of stores: tested on its own.
 */

import { supportsWalletType } from './walletKinds.js';

/** A record without an expiry of its own is kept this long. */
export const OPEN_SEND_WINDOW_MS = 60 * 60 * 1000;

// How long the app waits for a node to answer a payment (LndWalletProvider).
export const NODE_SEND_DEADLINE_MS = 75 * 1000;
// A node that has not started a payment may still start it: a request on its
// way, or queued on a busy node, outlives the app's wait. "Not started" means
// never sent only once this long has passed since the payment was written down.
export const NODE_NOT_STARTED_AFTER_MS = 2 * NODE_SEND_DEADLINE_MS;

/**
 * How a record stands:
 *   sending   handed over, the answer still to come (also what a record
 *             left behind by an app that was closed mid-send reads)
 *   unknown   ended without an answer: the payment may have been made
 *   refused   turned down before anything left. Kept only for a wallet that
 *             knows payment keys, so the same payment keeps its key: a
 *             refusal is recognised by the wallet's wording, and the same
 *             key costs nothing when nothing left.
 */
export const OPEN_SEND_STATE = Object.freeze({ SENDING: 'sending', UNKNOWN: 'unknown', SETTLED: 'settled', REFUSED: 'refused' });

const text = (value) => String(value ?? '').trim();

/**
 * A new record id: a UUID, because a wallet that knows payment keys takes
 * the id as its key and refuses anything else. Built from random bytes
 * where the platform has no randomUUID.
 */
export function newSendId(cryptoApi = globalThis.crypto) {
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * What a payment pays, as one comparable value: { kind, value }. The same
 * order of precedence as the wallets' own send code reads a payment in.
 * A Lightning address and a payment link make a new invoice on every try, so
 * they are named by the address or link, never by an invoice.
 *
 * @param {object} payment the payment as the send screens hold it
 * @returns {{ kind: string, value: string }|null} null when nothing names it
 */
export function sendTargetOf(payment) {
  if (!payment || typeof payment !== 'object') return null;
  const named = [
    ['spark-invoice', payment.sparkInvoice],
    ['spark', payment.sparkAddress],
    ['invoice', payment.invoice],
    ['address', payment.lightningAddress],
    ['link', payment.lnurl],
    ['arkade', payment.arkadeAddress],
    ['bitcoin', payment.bitcoinAddress],
  ].find(([, value]) => text(value));
  if (!named) return null;
  // Everything here is written without case, except a Bitcoin address,
  // which may be one whose capitals carry its checksum.
  return { kind: named[0], value: named[0] === 'bitcoin' ? text(named[1]) : text(named[1]).toLowerCase() };
}

/** The recipient's own currency and amount ("KES:5000"), or '' for none: part of what makes a payment the same. */
export function payoutKeyOf(payout) {
  return payout && payout.code ? `${text(payout.code).toUpperCase()}:${Number(payout.amount) || 0}` : '';
}

/**
 * What makes two tries the same payment: the paying wallet, what is paid,
 * and how much. A key reused for anything else would return the wrong
 * payment, so nothing looser may match.
 */
export function sendFingerprint({ walletId, target, amountSats, payoutKey = '' }) {
  if (!walletId || !target?.kind || !target.value) return '';
  return [walletId, target.kind, target.value, Math.max(0, Math.floor(Number(amountSats) || 0)), payoutKey].join('|');
}

/**
 * A payment as the send screens hold it, described for the ledger. Null when
 * nothing names its recipient.
 *
 * @param {object} input
 * @param {object} input.payment the payment on the screen
 * @param {string} input.walletId the wallet that pays
 * @param {string} input.walletType its kind
 * @param {number} input.amountSats
 * @param {{ code: string, amount: number }|null} [input.payout] the recipient's own currency
 * @param {{ paymentHash?: string|null, expiresAt?: number|null }|null} [input.invoice]
 *   what the invoice says about itself (expiry in unix seconds), when an invoice is paid
 * @param {string} [input.context]
 */
export function describeSend({ payment, walletId, walletType, amountSats, payout = null, invoice = null, context = 'send' }) {
  const target = sendTargetOf(payment);
  if (!target || !walletId) {
    if (walletType === 'lnd') throw Object.assign(new Error('NODE_INVALID_INVOICE'), { neverSent: true });
    return null;
  }
  if (!supportsWalletType(walletType)) throw new Error('Unsupported wallet type');
  return {
    walletId,
    walletType,
    target,
    amountSats,
    payoutKey: payoutKeyOf(payout),
    paymentHash: target.kind === 'invoice' ? invoice?.paymentHash || null : null,
    expiresAt: target.kind === 'invoice' && invoice?.expiresAt ? invoice.expiresAt * 1000 : null,
    context,
  };
}

/**
 * A new record for a payment about to be handed to a wallet.
 *
 * @param {object} send
 * @param {string} send.walletId
 * @param {string} send.walletType 'spark' | 'lnbits' | 'nwc' | 'arkade'
 * @param {{ kind: string, value: string }} send.target see sendTargetOf
 * @param {number} send.amountSats
 * @param {string} [send.payoutKey]
 * @param {string|null} [send.paymentHash] of the invoice paid, once known
 * @param {number|null} [send.expiresAt] ms: when the request itself ends (an invoice's expiry)
 * @param {string} [send.context] which screen or rule sends ('send', 'batch', 'auto-transfer', ...)
 * @param {{ id: string, now?: number }} options `id` is a UUID: a wallet that knows keys is handed it as its key
 */
export function newOpenSend(send, { id, now = Date.now() }) {
  return {
    id,
    walletId: send.walletId,
    walletType: send.walletType,
    target: { kind: send.target.kind, value: send.target.value },
    amountSats: Math.max(0, Math.floor(Number(send.amountSats) || 0)),
    payoutKey: send.payoutKey || '',
    paymentHash: send.paymentHash || null,
    expiresAt: Number(send.expiresAt) > 0 ? Number(send.expiresAt) : null,
    context: send.context || 'send',
    state: OPEN_SEND_STATE.SENDING,
    createdAt: now,
    fingerprint: sendFingerprint(send),
  };
}

/**
 * Whether a record still stands for its payment: until its request expires,
 * or for an hour when the request names no expiry. After that the wallet's
 * own history is the word on it.
 *
 * A node payment whose outcome is still open stands until the node says how it
 * ended: it can stay in flight past any window, and forgetting it could pay it
 * twice. Once settled it keeps the same window as every other payment, so only
 * a repeat within it is taken for the same payment; a later one is a new payment.
 */
export function isOpenSendLive(record, now = Date.now()) {
  if (!record || !record.createdAt) return false;
  const openNodePayment = record.walletType === 'lnd' && Boolean(record.paymentHash) &&
    ![OPEN_SEND_STATE.REFUSED, OPEN_SEND_STATE.SETTLED].includes(record.state);
  return openNodePayment || now < (record.expiresAt || record.createdAt + OPEN_SEND_WINDOW_MS);
}

/** The live record of exactly this payment, if an earlier try left one. */
export function findOpenSend(records, send, now = Date.now()) {
  const fingerprint = sendFingerprint(send);
  if (!fingerprint) return null;
  return (records || []).find((record) => record.fingerprint === fingerprint && isOpenSendLive(record, now)) || null;
}

/** Records that still stand, dropping the ones whose time is over. */
export function liveOpenSends(records, now = Date.now()) {
  return (records || []).filter((record) => isOpenSendLive(record, now));
}
