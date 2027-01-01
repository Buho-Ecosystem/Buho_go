import { isPayRequestMetadata, payRequestDescription } from './lnurlMetadata.js';
import { isRawPaymentIdentifier } from './paymentDestination.js';

/**
 * txMessage - the one place that decides what human text a transaction
 * carries, and which strings only look like text.
 *
 * Three surfaces answer the same question about every payment: the
 * transaction list, the home-screen preview, and Transaction Details.
 * Before this module each answered it separately, which is how the list
 * came to hide a placeholder while Details still printed it, and how
 * "description", "memo" and "comment" ended up presented to the user as
 * three different facts when they are one.
 *
 * Two ideas live here:
 *
 *   - A *placeholder* is a description no human wrote. BuhoGO stamps
 *     "BuhoGO Payment" on any invoice the user leaves undescribed
 *     (ReceiveModal.vue, LNBitsWalletProvider, NWCWalletProvider,
 *     utils/lightning.js), and "Lightning transaction" arrives the same
 *     way from elsewhere. Rendering either one tells the user nothing
 *     while looking exactly like it told them something.
 *
 *   - *Machine text* only looks like text: the request reference older
 *     BuhoGO builds sent as the LUD-12 comment of a chat payment
 *     (`buho:req:` + 12 hex), and a bare description hash that a provider
 *     can report in place of a description. It is hidden like a
 *     placeholder.
 *
 *   - *Metadata* is what a payment link says about itself, as JSON. Some
 *     services use it as the invoice's description; its text is shown,
 *     never the JSON.
 *
 *   - A *message* is what someone actually attached to the payment: the
 *     payer's LUD-12 comment when the rails carried one, otherwise the
 *     invoice description. Comments outrank descriptions because a
 *     comment is always deliberate, whereas a description is often just
 *     whatever the receiving app filled in. An invoice may carry only a
 *     hash of its description, so what the payment link said at send time
 *     (transactionMetadata `description`) stands in when there is none.
 *
 * The grouping composable already refuses to group on the generic memo
 * (useTransactionGrouping.js, extractStableCounterparty). This module is
 * that same judgement, made available to everything that renders.
 *
 * Pure and synchronous. No store, no i18n, no provider knowledge - a
 * caller that needs to layer its own rules on top (zaps, Learn & Earn
 * rewards, kiosk sales) does so around these helpers, not inside them.
 */

/**
 * Default invoice descriptions written by BuhoGO or a provider on the
 * user's behalf. Compared case-insensitively after trimming, because the
 * same string reaches us from several code paths and from providers that
 * round-trip it through their own storage.
 */
const PLACEHOLDER_DESCRIPTIONS = new Set([
  'buhogo payment',
  'lightning transaction'
]);

/** Strings no person wrote that still reach the message fields (see the header). */
const MACHINE_TEXT = [
  /^buho:req:[0-9a-f]{12}$/i,
  /^[0-9a-f]{64}$/i,
];

function isMachineText(text) {
  return isRawPaymentIdentifier(text) || MACHINE_TEXT.some((pattern) => pattern.test(text));
}

/**
 * Does this description carry no information for the user?
 *
 * True for empty text, the defaults above and machine text. Callers can therefore
 * treat "nothing was written" and "a placeholder was written" the same
 * way, which is the whole point: to the reader they are identical.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPlaceholderDescription(value) {
  const text = String(value ?? '').trim();
  if (!text) return true;
  return PLACEHOLDER_DESCRIPTIONS.has(text.toLowerCase()) || isMachineText(text);
}

/**
 * A description as a person can read it: the text inside a payment link's
 * metadata when a service sent that, anything else as it is.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function readableDescription(value) {
  return isPayRequestMetadata(value) ? payRequestDescription(value) : String(value ?? '').trim();
}

/**
 * The transaction's description, or '' when there is nothing worth
 * showing. Reads `description` first and falls back to `memo`; the
 * normalizer sets one from the other when a provider sends only one, so
 * the two are the same field seen from different providers.
 *
 * @param {object|null|undefined} tx - canonical transaction (see txNormalizer)
 * @param {string} [saved] - what the payment link said at send time
 * @returns {string}
 */
export function getTxDescription(tx, saved = '') {
  if (!tx) return '';
  for (const field of [tx.description, tx.memo, saved]) {
    const text = readableDescription(field);
    if (!isPlaceholderDescription(text)) return text;
  }
  return '';
}

/**
 * The human message riding on a transaction, or '' when there is none.
 *
 * Never invents text: a payment with only a placeholder description
 * returns '' so the caller can say something honest and generic instead
 * of echoing our own filler back at the user.
 *
 * @param {object|null|undefined} tx - canonical transaction (see txNormalizer)
 * @param {string} [saved] - what the payment link said at send time
 * @returns {string}
 */
export function getTxMessage(tx, saved = '') {
  if (!tx) return '';
  const comment = String(tx.comment || '').trim();
  if (comment && !isMachineText(comment)) return comment;
  return getTxDescription(tx, saved);
}

export { PLACEHOLDER_DESCRIPTIONS };
