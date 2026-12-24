/**
 * How an open send ended, asked of the wallet that was to make it. One
 * answer per kind of wallet, by what that wallet can be asked with:
 *
 *   Spark    by the payment key (the payment's id is the key)
 *   LNbits   by the payment hash of the invoice paid
 *   LND      by the payment hash; "not started" counts only once the node had
 *            every chance to start it (utils/openSends)
 *   NWC      by the payment hash of the invoice paid
 *   Arkade   nothing: it has no id before a send
 *
 * "Failed" is only ever the wallet's own word. A payment that is not found,
 * a wallet that cannot be reached and a lookup that takes too long all say
 * nothing, and are answered as unknown. Never throws.
 */
import { SEEN } from './trackedSend.js';
import { lookupNwcPayment } from './nwcPayment.js';
import { PAYMENT_LOOKUP_WAIT_MS } from '../utils/paymentOutcome.js';
import { NODE_NOT_STARTED_AFTER_MS } from '../utils/openSends.js';

const UNKNOWN = Object.freeze({ state: SEEN.UNKNOWN });
const STATE_OF_STATUS = Object.freeze({ completed: SEEN.SETTLED, pending: SEEN.PENDING, failed: SEEN.FAILED });

/** The answer, or a rejection once `ms` passed: a lookup never holds a payment screen. */
function within(work, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer to the lookup in time')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * @param {object} walletStore the wallet store: connects the wallet a record names
 * @param {{ waitMs?: number, now?: () => number }} [options]
 * @returns {(record: object) => Promise<{ state: string, result?: object }>}
 *   `result` comes with a settled LNbits, LND or NWC payment, in the shape their
 *   own pay call returns, so a try that ends with the earlier payment reads
 *   like any other paid one.
 */
export function createOpenSendLookup(walletStore, { waitMs = PAYMENT_LOOKUP_WAIT_MS, now = Date.now } = {}) {
  const ask = {
    async spark(record) {
      const provider = await walletStore.ensureSparkConnected(record.walletId);
      return { state: STATE_OF_STATUS[await provider.sendStatusByKey(record.id)] || SEEN.UNKNOWN };
    },
    async lnd(record) {
      if (!record.paymentHash) return UNKNOWN;
      const provider = await walletStore.ensureLndConnected(record.walletId);
      const payment = await provider.outgoingPayment(record.paymentHash);
      // Not started yet may still start. Once the node had every chance to,
      // the payment was not made.
      if (payment.status === 'never_sent') {
        const tooLate = Number.isFinite(record.unknownSince) && now() >= record.unknownSince + NODE_NOT_STARTED_AFTER_MS;
        return tooLate ? { state: SEEN.FAILED } : UNKNOWN;
      }
      const state = STATE_OF_STATUS[payment.status] || SEEN.UNKNOWN;
      if (state !== SEEN.SETTLED) return { state };
      const expected = record.invoiceAmountSats ?? record.amountSats;
      if (payment.amount !== expected) return UNKNOWN;
      return { state, result: payment };
    },
    async lnbits(record) {
      if (!record.paymentHash) return UNKNOWN;
      const provider = await walletStore.ensureLNBitsConnected(record.walletId);
      const payment = await provider.outgoingPayment(record.paymentHash);
      const state = STATE_OF_STATUS[payment.status] || SEEN.UNKNOWN;
      return state === SEEN.SETTLED
        ? { state, result: { preimage: payment.preimage, fee: payment.fee, status: 'completed', paymentHash: record.paymentHash } }
        : { state };
    },
    async nwc(record) {
      if (!record.paymentHash) return UNKNOWN;
      const nwc = await walletStore.nwcConnection(record.walletId);
      const seen = await lookupNwcPayment(nwc, record.paymentHash, { lookupWait: waitMs });
      return seen.state === SEEN.SETTLED
        ? { state: SEEN.SETTLED, result: { preimage: seen.preimage, paymentHash: record.paymentHash } }
        : { state: seen.state };
    },
  };

  return async function lookup(record) {
    const byKind = Object.prototype.hasOwnProperty.call(ask, record?.walletType) && ask[record.walletType];
    if (!byKind) return UNKNOWN;
    try {
      return await within(byKind(record), waitMs);
    } catch {
      return UNKNOWN;
    }
  };
}
