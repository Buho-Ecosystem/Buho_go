/**
 * trackedSend: the one way a payment is handed to a wallet, so that a
 * payment tried again never goes out twice, whatever interrupted the first
 * try: no answer in time, the app in the background, the app closed.
 *
 * The payment is written down before the wallet is asked (stores/openSends)
 * and the record stays until the wallet has said how it ended.
 *
 * What each kind of wallet does, as measured or read (2026-11-30; Spark on
 * regtest with the pinned SDK 0.26.1 and in its source, the others in their
 * spec or server source):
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
 *   Arkade   No key and no id before the send: nothing to look up by.
 *
 * So, for a payment an earlier try left open:
 *   - a wallet that knows keys is asked how that try ended, and unless it
 *     failed, is handed the same key again: it returns the first payment;
 *   - a wallet that knows none is asked how that try ended. Made: this try
 *     ends with that payment, and nothing is sent. Failed: this try pays.
 *     Anything else: nothing is sent, and the outcome stays unknown;
 *   - "failed" is only ever the wallet's own word. Not found is not failed;
 *   - a payment a wallet with keys turned down keeps its key for the next
 *     try: nothing is lost by it, and a refusal read wrongly cannot pay twice.
 *
 * Nothing here sends on its own: a payment is only handed over inside the
 * `pay` a caller passes, which runs because a person or a rule asked for it.
 */
import { OPEN_SEND_STATE, sendFingerprint } from '../utils/openSends.js';
import { PAYMENT_FAILED, PAYMENT_OUTCOME, isUnconfirmedPayment, outcomeOfResult, unconfirmedPayment } from '../utils/paymentOutcome.js';

/** How an earlier try ended, as its wallet says. */
export const SEEN = Object.freeze({ SETTLED: 'settled', NEVER_SENT: 'never_sent', FAILED: 'failed', PENDING: 'pending', UNKNOWN: 'unknown' });

/** Wallets that take a payment key and return the first payment for it. */
export const knowsPaymentKeys = (walletType) => walletType === 'spark';

/**
 * @param {object} deps
 * @param {{ find: Function, begin: Function, note: Function, keep: Function, refuse: Function, close: Function }} deps.ledger
 *   the open sends store
 * @param {(record: object) => Promise<{ state: string, result?: object }>} deps.lookup
 *   how an earlier try ended (services/openSendLookup); never throws
 * @returns {{ trackedSend: Function, settle: Function }}
 */
export function createTrackedSend({ ledger, lookup }) {
  // Records being paid by this running app: a second hand-over of the same
  // payment while the first is still out is refused, not raced.
  const inFlight = new Set();
  const resolving = new Set();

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
    if (send.walletType === 'lnd' && ledger.unreadable) ledger.restoreUnreadLedger();
    let record = ledger.find(send);
    if (record && inFlight.has(record.id)) {
      throw Object.assign(new Error('This payment is already being sent'), { code: 'PAYMENT_ALREADY_SENDING', neverSent: true });
    }

    // One the wallet turned down has nothing to be asked about: it keeps its key.
    if (record && record.state !== OPEN_SEND_STATE.REFUSED) {
      const seen = await lookup(record);
      if (record.state === OPEN_SEND_STATE.SETTLED && seen.state !== SEEN.SETTLED)
        throw unconfirmedPayment('Cannot verify the earlier settlement', {paymentHash:record.paymentHash});
      if (seen.state === SEEN.FAILED || seen.state === SEEN.NEVER_SENT) {
        // The earlier try was not made: this one is a new payment.
        ledger.close(record.id);
        record = null;
      } else if (!knowsPaymentKeys(send.walletType)) {
        if (seen.state === SEEN.SETTLED && seen.result) {
          // The earlier try was made: this try ends with that payment.
          ledger.close(record.id);
          return seen.result;
        }
        // Still on its way, or nothing can be said: paying now could pay twice.
        ledger.keep(record.id);
        throw unconfirmedPayment('An earlier try of this payment is not confirmed', { paymentHash: record.paymentHash || null });
      }
      // A wallet that knows keys gets the same key again below.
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
              throw Object.assign(new Error('NODE_INVALID_INVOICE'), { neverSent: true });
            }
          }
          ledger.note(record.id, facts || {});
        },
      });
      // Accepted but still on its way (an on-chain withdrawal, a Lightning
      // payment the wallet reports as pending): the record stays until the
      // wallet says how it ended, so a repeat of it is checked, not paid again.
      if (outcomeOfResult(result) === PAYMENT_OUTCOME.PENDING) ledger.keep(record.id, { paymentHash: result?.paymentHash || null });
      // Otherwise the wallet answered: its history is the word on this payment now.
      else ledger.close(record.id);
      return result;
    } catch (error) {
      if (isUnconfirmedPayment(error)) {
        ledger.keep(record.id, { paymentHash: error.paymentHash || null });
      } else if (knowsPaymentKeys(send.walletType) && error?.code !== PAYMENT_FAILED) {
        // Turned down before it left, as far as the wording tells. The same
        // payment keeps its key: should it have left after all, the wallet
        // returns it instead of paying again.
        ledger.refuse(record.id);
      } else {
        // The wallet said it failed (a failed payment's key would only ever
        // return that failure), or a wallet without keys turned it down.
        ledger.close(record.id);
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
   * else stays until its time is over (the ledger drops it then). One that
   * this running app is still paying has its own answer coming.
   *
   * @param {(record: object, state: string) => void} [onSeen]
   */
  async function settle(onSeen = () => {}) {
    for (const record of [...ledger.live]) {
      if (inFlight.has(record.id) || resolving.has(record.fingerprint) ||
          [OPEN_SEND_STATE.REFUSED, OPEN_SEND_STATE.SETTLED].includes(record.state)) continue;
      const seen = await lookup(record);
      if (inFlight.has(record.id) || resolving.has(record.fingerprint)) continue;
      if (![SEEN.SETTLED, SEEN.FAILED, SEEN.NEVER_SENT].includes(seen.state)) continue;
      if (record.walletType === 'lnd' && seen.state === SEEN.SETTLED) ledger.acknowledgeOnRetry(record.id);
      else ledger.close(record.id);
      try { onSeen(record, seen.state); } catch { /* the outcome stands */ }
    }
  }

  return { trackedSend, settle };
}
