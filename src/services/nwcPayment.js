/**
 * Paying through Nostr Wallet Connect, one way for every caller.
 *
 * A payment counts as made only on proof: the preimage the wallet returns
 * must hash to the invoice's payment hash. Some wallets (often ones running
 * on a phone, woken by a push) answer before a payment is final, or with
 * an empty preimage, or not in time at all. Those outcomes are unknown, not
 * failed: the invoice is looked up a few times, and if it still cannot be
 * told the person is asked to check their wallet. A payment is never sent
 * a second time on its own.
 *
 * Callers keep the old shape: `{ preimage }` on success, an Error with a
 * `code` otherwise (utils/nwcErrors explains it).
 */
import { NWC_ERROR, isNotOffered, isUncertainPaymentError, nwcError } from '../utils/nwcErrors.js';
import { readInvoice, spendingLimitFrom } from '../utils/nwcWallet.js';
import { PAYMENT_LOOKUP_WAIT_MS } from '../utils/paymentOutcome.js';

/** Waits between lookups of an unconfirmed payment, half a minute in all. */
export const LOOKUP_DELAYS_MS = Object.freeze([2000, 5000, 8000, 15000]);

/**
 * How long one lookup may take. The SDK waits 60 s for a lookup_invoice
 * reply; a wallet that is silent would stretch the check to five minutes.
 * 10 s, like the SDK's other reads, keeps the whole check near 70 s.
 */
export const LOOKUP_WAIT_MS = PAYMENT_LOOKUP_WAIT_MS;

async function sha256Hex(hex) {
  const bytes = new Uint8Array(hex.match(/.{2}/g).map((b) => parseInt(b, 16)));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** True when `preimage` proves payment of `paymentHash`. */
export async function provesPayment(preimage, paymentHash) {
  const p = String(preimage || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(p) || !paymentHash) return false;
  return (await sha256Hex(p)) === String(paymentHash).toLowerCase();
}

function decode(invoice) {
  const read = readInvoice(invoice);
  return { paymentHash: read?.paymentHash ?? null, amountSats: read?.amountSats ?? 0 };
}

/**
 * @param {object} nwc NostrWebLNProvider (its `client` is the NIP-47 client)
 * @param {string} invoice BOLT11
 * @param {object} [options]
 * @param {{ remainingSats: number, renewsAt?: number|null }|null} [options.limit]
 *   the connection's spending limit as last read, when the wallet shares
 *   it: a payment above it is stopped here, with the reason, once the
 *   wallet confirms the limit still stands
 * @param {(spent: { amountSats: number }) => void} [options.onSpent] told
 *   once the payment is proven, so a shared limit can be read again
 * @param {(refused: { amountSats: number }) => void} [options.onLimitRefused]
 *   told when the wallet refused the payment over a limit (QUOTA_EXCEEDED),
 *   also one it keeps to itself
 * @param {(invoice: string) => void} [options.onInvoice] told the invoice
 *   right before the wallet is asked to pay it
 * @param {() => void} [options.beforeSend] synchronous check that may throw to stop dispatch
 * @param {number[]} [options.lookupDelays]
 * @param {number} [options.lookupWait] longest wait for one lookup's answer
 * @param {(ms: number) => Promise<void>} [options.sleep]
 * @param {(invoice: string) => { paymentHash: string|null, amountSats: number }} [options.decodeInvoice]
 * @returns {Promise<{ preimage: string, paymentHash: string|null }>} with the
 *   invoice's payment hash, the id the payment is listed under
 */
export async function payWithNwc(nwc, invoice, {
  limit = null,
  onSpent = null,
  onLimitRefused = null,
  onInvoice = null,
  beforeSend = null,
  lookupDelays = LOOKUP_DELAYS_MS,
  lookupWait = LOOKUP_WAIT_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  decodeInvoice = decode,
} = {}) {
  const { paymentHash, amountSats } = decodeInvoice(invoice);

  if (limit && amountSats > 0 && amountSats > limit.remainingSats) {
    const current = await currentLimit(nwc, limit);
    if (current && amountSats > current.remainingSats) {
      throw nwcError(NWC_ERROR.LIMIT_TOO_LOW, 'Above the connection spending limit', {
        remainingSats: current.remainingSats,
        renewsAt: current.renewsAt || null,
      });
    }
  }

  // The invoice about to be paid, for whoever keeps track of the payment.
  tell(onInvoice, invoice);

  let answer = null;
  beforeSend?.();
  try {
    answer = await nwc.sendPayment(invoice);
  } catch (error) {
    // An invoice without an amount says nothing about how low the limit is.
    if (error?.code === 'QUOTA_EXCEEDED' && amountSats > 0) tell(onLimitRefused, { amountSats });
    if (!isUncertainPaymentError(error)) throw error;
    // No hash to look the payment up by: its outcome stays unknown, which
    // is not a failure either.
    if (!paymentHash) throw nwcError(NWC_ERROR.UNCONFIRMED, 'Payment not confirmed', { paymentHash: null, cause: error });
  }

  if (answer && (!paymentHash || await provesPayment(answer.preimage, paymentHash))) {
    tell(onSpent, { amountSats });
    return { preimage: answer.preimage, paymentHash };
  }
  const confirmed = await confirmByLookup(nwc, paymentHash, { lookupDelays, lookupWait, sleep });
  tell(onSpent, { amountSats });
  return { ...confirmed, paymentHash };
}

/** A caller's callback never changes how a payment ended. */
function tell(callback, info) {
  try {
    callback?.(info);
  } catch { /* the payment's outcome stands */ }
}

/**
 * The limit as the wallet sees it now. The one passed in may be old: the
 * person may have raised it in their wallet, which is exactly what the
 * error asks them to do. Without an answer the last known limit stands.
 */
async function currentLimit(nwc, known) {
  const client = nwc?.client;
  if (!client || typeof client.getBudget !== 'function') return known;
  try {
    return spendingLimitFrom(await client.getBudget());
  } catch {
    return known;
  }
}

/** The answer, or a NO_ANSWER error once `ms` passed (the request itself runs on). */
function withinWait(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(nwcError(NWC_ERROR.NO_ANSWER, 'No answer to the lookup')), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * How the wallet says a payment stands, asked once by the invoice's payment
 * hash. Settled with a proving preimage, or marked settled by the wallet's
 * own record (some keep the preimage to themselves): paid. Marked failed:
 * not paid. Not found, no answer, or still on its way: unknown, because a
 * wallet that was unreachable can still act on the request later.
 *
 * @returns {Promise<{ state: 'settled'|'failed'|'pending'|'unknown', preimage?: string, notOffered?: boolean }>}
 */
export async function lookupNwcPayment(nwc, paymentHash, { lookupWait = LOOKUP_WAIT_MS } = {}) {
  const client = nwc?.client;
  if (!paymentHash || !client || typeof client.lookupInvoice !== 'function') return { state: 'unknown', notOffered: true };
  let tx;
  try {
    tx = await withinWait(client.lookupInvoice({ payment_hash: paymentHash }), lookupWait);
  } catch (error) {
    return { state: 'unknown', notOffered: isNotOffered(error) };
  }
  if (tx?.state === 'failed') return { state: 'failed' };
  if (await provesPayment(tx?.preimage, paymentHash)) return { state: 'settled', preimage: tx.preimage };
  if (tx?.state === 'settled' || Number(tx?.settled_at) > 0) return { state: 'settled', preimage: tx.preimage || '' };
  return { state: tx?.state === 'pending' ? 'pending' : 'unknown' };
}

/**
 * Ask the wallet about a payment whose outcome is unknown, a few times.
 * Paid or failed ends it; anything else after the last try is
 * NWC_PAYMENT_UNCONFIRMED, so the person checks before paying again.
 */
async function confirmByLookup(nwc, paymentHash, { lookupDelays, lookupWait, sleep }) {
  // A wallet that offers no lookup is not waited on.
  const offered = typeof nwc?.client?.lookupInvoice === 'function';
  for (const delay of offered ? lookupDelays : []) {
    await sleep(delay);
    const seen = await lookupNwcPayment(nwc, paymentHash, { lookupWait });
    if (seen.notOffered) break;
    if (seen.state === 'failed') throw nwcError('PAYMENT_FAILED', 'Payment failed');
    if (seen.state === 'settled') return { preimage: seen.preimage };
  }
  throw nwcError(NWC_ERROR.UNCONFIRMED, 'Payment not confirmed', { paymentHash });
}
