/**
 * trackedSend: the one way a payment is handed to a wallet, so that a
 * payment tried again never goes out twice, whatever interrupted the first
 * try: no answer in time, the app in the background, the app closed.
 *
 * The payment is written down before the wallet is asked (stores/openSends)
 * and the record stays until the wallet has said how it ended.
 *
 * What each kind of wallet does, as measured or read (2026-11-30; Spark on
 * regtest with the Breez SDK 0.26.1 and 0.32.0 and in its source, the others
 * in their spec or server source):
 *
 *   Spark    The payment's id IS the key it was sent with. The same key again
 *            returns the first payment and sends nothing, also after a
 *            restart and from a storage that never held it. The key wins over
 *            the request: with another amount it still returns the old
 *            payment, so a key is only ever reused for exactly the same
 *            payment. A stored failed payment is returned for its key too, so
 *            a proven failure needs a new key. The SDK finishes an
 *            interrupted Lightning send by itself on a later sync.
 *   LNbits   No key. The same invoice is not paid twice (found by its hash),
 *            but an address or a link makes a new invoice on every try. A
 *            payment is looked up by its hash.
 *   NWC      No key, and the wallet behind the connection decides what a
 *            repeat does. A pay request carries no expiry, so a wallet that
 *            was unreachable can still act on it later. A payment is looked
 *            up by its hash.
 *   LND      No key. An invoice is written down with its hash before it is
 *            paid, and the node is asked by that hash. "Not started" counts
 *            as not made only once the first request can no longer start it
 *            (openSendLookup).
 *   Arkade   No key and no id before the send: nothing to look up by.
 *
 * So, for a payment an earlier try left open:
 *   - a wallet that knows keys is asked how that try ended, and unless it
 *     failed, is handed the same key again: it returns the first payment;
 *   - a wallet that knows none is asked how that try ended. Made: this try
 *     ends with that payment, and nothing is sent. Failed: this try pays.
 *     Anything else: nothing is sent, and the outcome stays unknown;
 *   - "failed" is only ever the wallet's own word. Not found is not failed
 *     (a node's "not started" is its word too, see above);
 *   - a node payment found paid in the background still meets a repeat of it
 *     for a while: the person may not know yet that it went through. The same
 *     invoice ends with that payment. Paying an address again stops once at
 *     the receipt, and never passes the old payment off as a new one;
 *   - a payment a wallet with keys turned down keeps its key for the next
 *     try: nothing is lost by it, and a refusal read wrongly cannot pay twice.
 *
 * Nothing here sends on its own: a payment is only handed over inside the
 * `pay` a caller passes, which runs because a person or a rule asked for it.
 */
import { OPEN_SEND_STATE, isUnresolvedSend, recipientSends, sendFingerprint } from '../utils/openSends.js';
import { PAYMENT_FAILED, PAYMENT_OUTCOME, isUnconfirmedPayment, outcomeOfResult, unconfirmedPayment } from '../utils/paymentOutcome.js';

/** How an earlier try ended, as its wallet says. */
export const SEEN = Object.freeze({ SETTLED: 'settled', FAILED: 'failed', PENDING: 'pending', UNKNOWN: 'unknown' });

/**
 * Whether a payment that settled in the background still meets a repeat of it.
 * A rule's next run is a new payment, never a repeat.
 */
const answersRetry = (record, state) => record.walletType === 'lnd' && state === SEEN.SETTLED && record.context !== 'auto-transfer';

/** Wallets that take a payment key and return the first payment for it. */
export const knowsPaymentKeys = (walletType) => walletType === 'spark';

/**
 * @param {object} deps
 * @param {{ find: Function, begin: Function, note: Function, keep: Function, refuse: Function, close: Function }} deps.ledger
 *   the open sends store
 * @param {(record: object) => Promise<{ state: string, result?: object }>} deps.lookup
 *   how an earlier try ended (services/openSendLookup); never throws
 * @param {Function} [deps.review] Ask about a different payment to the same recipient.
 * @param {Function} [deps.canProceed] Recheck payer availability after the decision.
 * @param {Function} [deps.onResolved] Deliver a terminal answer once to the owner.
 * @returns {{ trackedSend: Function, settle: Function }}
 */
export function createTrackedSend({ ledger, lookup, review, canProceed, onResolved }) {
  // Records being paid by this running app: a second hand-over of the same
  // payment while the first is still out is refused, not raced.
  const inFlight = new Set();
  const resolving = new Set();

  function resolve(record, state, { keepForRetry = false } = {}) {
    if (!(keepForRetry ? ledger.acknowledgeOnRetry(record.id) : ledger.close(record.id, state))) return false;
    try { onResolved?.(record, state); } catch { /* a refresh cannot change the payment */ }
    return true;
  }

  function stopped(record) {
    return Object.assign(new Error('Payment review closed'), {
      code: 'PAYMENT_REVIEW_CLOSED', neverSent: true, sendId: record.id,
    });
  }

  // A decision authorizes only this draft against only this open payment.
  // Never reuse its key for another amount. A rule has nobody to ask.
  async function reviewAnother(record, send) {
    if (!review || (await review(record, send)) !== true) throw stopped(record);
    const seen = await lookup(record);
    if (seen.state === SEEN.SETTLED || seen.state === SEEN.FAILED) {
      resolve(record, seen.state);
      ledger.showReceipt(record.id);
      throw stopped(record);
    }
  }

  /**
   * @param {object} send what is paid: see utils/openSends.newOpenSend
   * @param {(hand: { key: string|null, noteInvoice: (facts: { paymentHash?: string|null, expiresAt?: number|null }) => void }) => Promise<object>} pay
   *   hands the payment to the wallet. `key` is the payment key for a wallet
   *   that knows keys (null otherwise). `noteInvoice` is told the invoice's
   *   payment hash as soon as it is known, before it is paid.
   * @returns {Promise<object>} the wallet's result
   */
  async function trackedSend(send, pay) {
    const key = sendFingerprint(send);
    if (resolving.has(key))
      throw Object.assign(new Error('This payment is already being sent'), { code: 'PAYMENT_ALREADY_SENDING', neverSent: true });
    resolving.add(key);
    try { return await resolveAndPay(send, pay); }
    finally { resolving.delete(key); }
  }

  async function resolveAndPay(send, pay) {
    // A ledger that could not be read at launch may be readable by now. Only a
    // node payment insists on it: it never leaves without a saved record.
    try { ledger.restoreUnreadLedger(); }
    catch (error) { if (send.walletType === 'lnd') throw error; }
    let record = ledger.find(send);
    if (record?.state === OPEN_SEND_STATE.SETTLED && record.target.kind !== 'invoice') {
      ledger.close(record.id, SEEN.SETTLED);
      if (send.context !== 'auto-transfer') {
        ledger.showReceipt(record.id);
        throw stopped(record);
      }
      record = null;
    }
    let earlier = recipientSends(ledger.live, send);
    if (send.context === 'auto-transfer' && earlier.length) throw stopped(earlier[0]);
    if (earlier.some(item => inFlight.has(item.id))) {
      throw Object.assign(new Error('This payment is already being sent'), { code: 'PAYMENT_ALREADY_SENDING', neverSent: true });
    }

    // One the wallet turned down has nothing to be asked about: it keeps its key.
    if (record && record.state !== OPEN_SEND_STATE.REFUSED) {
      const seen = await lookup(record);
      // A parallel lookup or a background settlement may already have won.
      if (ledger.find(send)?.id !== record.id || inFlight.has(record.id)) throw stopped(record);
      // Known to be paid: only the wallet's own proof of it can end this try.
      if (record.state === OPEN_SEND_STATE.SETTLED && seen.state !== SEEN.SETTLED) {
        throw unconfirmedPayment('Cannot verify the earlier settlement', { sendId: record.id, paymentHash: record.paymentHash });
      }
      if (seen.state === SEEN.FAILED) {
        // The earlier try was not made: this one is a new payment.
        resolve(record, SEEN.FAILED);
        record = null;
        earlier = recipientSends(ledger.live, send);
      } else if (!knowsPaymentKeys(send.walletType)) {
        if (seen.state === SEEN.SETTLED && seen.result) {
          // The earlier try was made: this try ends with that payment.
          resolve(record, SEEN.SETTLED);
          return seen.result;
        }
        // Still on its way, or nothing can be said: paying now could pay twice.
        ledger.keep(record.id);
        throw unconfirmedPayment('An earlier try of this payment is not confirmed', { sendId: record.id, paymentHash: record.paymentHash || null });
      }
      // A wallet that knows keys gets the same key again below.
    }

    // Exact retries keep their existing guard above. A fresh handover needs
    // consent even if just the payer, payout or form of address changed.
    const retry = record && record.state !== OPEN_SEND_STATE.REFUSED;
    if (!retry && earlier.length) {
      const previous = earlier.at(-1);
      const fingerprint = sendFingerprint(send);
      if (earlier.length > 1) {
        // One confirmation must never cover several unresolved payments.
        ledger.showReceipt(previous.id);
        throw stopped(previous);
      }
      await reviewAnother(previous, send);
      const current = recipientSends(ledger.live, send);
      if (current.length !== 1 || current[0].id !== previous.id || inFlight.has(previous.id)
        || sendFingerprint(send) !== fingerprint || (canProceed && !canProceed(send))) throw stopped(previous);
    }
    record = record || ledger.begin(send);
    inFlight.add(record.id);
    try {
      const result = await pay({
        key: knowsPaymentKeys(send.walletType) ? record.id : null,
        noteInvoice: (facts) => {
          if (record.walletType === 'lnd') {
            const hash = facts?.paymentHash || record.paymentHash;
            if (record.paymentHash && record.paymentHash !== hash) {
              throw unconfirmedPayment('Conflicting invoice for this payment', { paymentHash: record.paymentHash });
            }
            if (!/^[0-9a-f]{64}$/.test(hash || '')) {
              throw Object.assign(new Error('NODE_INVALID_INVOICE'), { code: 'NODE_INVALID_INVOICE', neverSent: true });
            }
          }
          ledger.note(record.id, facts || {});
        },
      });
      const outcome = outcomeOfResult(result);
      if (outcome === PAYMENT_OUTCOME.PENDING) {
        ledger.keep(record.id, { paymentHash: result.paymentHash });
        if (send.context === 'auto-transfer') throw unconfirmedPayment('Transfer pending');
      } else if (retry) {
        resolve(record, outcome === PAYMENT_OUTCOME.FAILED ? SEEN.FAILED : SEEN.SETTLED);
      } else {
        ledger.close(record.id, outcome, { remember: false });
      }
      return result;
    } catch (error) {
      if (isUnconfirmedPayment(error)) {
        error.sendId = record.id;
        ledger.keep(record.id, { paymentHash: error.paymentHash || null, code: error.code });
      } else if (retry) {
        // A refusal of a replay says nothing about the original payment.
        if (error?.code === PAYMENT_FAILED) resolve(record, SEEN.FAILED);
        else {
          ledger.keep(record.id);
          // "Nothing was sent" is true of this try alone: the payment itself
          // stays what the earlier try left it, not confirmed.
          if (error?.neverSent) throw unconfirmedPayment(error, { sendId: record.id, paymentHash: record.paymentHash || null });
        }
      } else if (knowsPaymentKeys(send.walletType) && error?.code !== PAYMENT_FAILED) {
        // Turned down before it left, as far as the wording tells. The same
        // payment keeps its key: should it have left after all, the wallet
        // returns it instead of paying again.
        ledger.refuse(record.id, { code: error?.code });
      } else {
        // The wallet said it failed (a failed payment's key would only ever
        // return that failure), or a wallet without keys turned it down.
        ledger.close(record.id, SEEN.FAILED, { remember: false, code: error?.code });
      }
      throw error;
    } finally {
      inFlight.delete(record.id);
    }
  }

  /**
   * Find out how the open sends ended, quietly: after a launch, and when the
   * app comes back to the front. Made or failed: the record goes, and
   * `onSeen` is told so the wallet's figures can be read again. Anything
   * else stays open until the wallet answers. One that
   * this running app is still paying has its own answer coming.
   *
   * @param {(record: object, state: string) => void} [onSeen]
   */
  async function settle(onSeen = () => {}) {
    for (const record of [...ledger.live]) {
      if (inFlight.has(record.id) || resolving.has(record.fingerprint) || !isUnresolvedSend(record)) continue;
      const seen = await lookup(record);
      if (seen.state !== SEEN.SETTLED && seen.state !== SEEN.FAILED) continue;
      if (inFlight.has(record.id) || resolving.has(record.fingerprint)) continue;
      if (!resolve(record, seen.state, { keepForRetry: answersRetry(record, seen.state) })) continue;
      try { onSeen(record, seen.state); } catch { /* the outcome stands */ }
    }
  }

  return { trackedSend, settle };
}
