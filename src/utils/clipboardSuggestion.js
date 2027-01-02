import { isSparkPaymentRequest } from './sparkPayment.js';
import { isAddressRequest } from './lud23.js';
/**
 * What the clipboard can offer.
 *
 * One home for "would this string get somewhere if the user pasted it into
 * Send", shared by the Send sheet's chip and the home screen's strip so the
 * two never disagree. Pure functions: the active wallet's type comes in as
 * an argument, so the rule is testable without a store.
 */
import { parseBip21, selectBip21Destination, extractLnFallbackParam } from './bip21.js';
import {
  isSilentPaymentAddress,
  payableSilentPaymentAddress,
  nativeRailsFromBip21,
  isSparkAddress,
  isArkadeAddress,
  isBolt12Offer,
  isLightningInvoice,
  isLnurl,
  lnurlDomain,
  isBitcoinAddress,
  isLightningAddress,
  stripWrapperScheme,
} from './addressUtils.js';
import { canWalletPay } from './walletCapabilities.js';
import { classifyIdentifier } from './nostrLookup.js';
import { recognizePhoneNumber } from '../services/lnAddressServices/phoneNumbers.js';

/** Longer than any destination this wallet understands; keeps a pasted novel out of the classifier. */
export const MAX_CLIPBOARD_LENGTH = 4096;

/**
 * Unwrap a destination to the bare string the classifiers understand.
 *
 * A unified (BIP21) code offers several rails; pick one the ACTIVE wallet
 * can actually pay before falling back to the generic preference order.
 * Without this, an Arkade wallet reading bitcoin:?lightning=..&ark=..
 * classifies as a (blocked) Lightning invoice and never reaches the ark
 * leg it pays natively. A plain address stays the answer when the code also
 * carries a silent payment address: which of the two is paid is up to the
 * wallet that pays, once it is known (silentPaymentInstead).
 *
 * An http(s) "fallback URL" carrying the LNURL in a `lightning=` query param
 * (LNbits / Fossa ATMs) is reduced to that LNURL, and a `lightning:` /
 * `lnurl:` wrapper is stripped.
 *
 * @param {string} input
 * @param {string|null} walletType  active wallet type ('spark', 'arkade', 'nwc', 'lnbits') or null
 * @returns {{ cleaned: string, bip21: object|null }}
 */
export function normalizeDestination(input, walletType) {
  const trimmed = (input || '').trim();

  const bip21 = parseBip21(trimmed);
  if (bip21) {
    const rails = nativeRailsFromBip21(bip21);
    if (walletType === 'spark' && rails.spark) return { cleaned: rails.spark, bip21 };
    if (walletType === 'arkade') {
      if (rails.ark) return { cleaned: rails.ark, bip21 };
      // No ark leg: the on-chain base is still payable (Ramps offboard),
      // while the lightning leg is not - prefer what works.
      if (bip21.address) return { cleaned: bip21.address, bip21 };
    }
    const destination = selectBip21Destination(bip21);
    return { cleaned: asPaid(destination ? destination.value : ''), bip21 };
  }

  const lnFallback = extractLnFallbackParam(trimmed);
  if (lnFallback) return { cleaned: lnFallback, bip21: null };

  return { cleaned: asPaid(stripWrapperScheme(trimmed)), bip21: null };
}

/**
 * The silent payment address (`sp=`) of a payment code that a wallet of
 * `walletType` pays instead of the plain address next to it. '' when there is
 * none, the wallet cannot pay it, or the code came to anything else, such as
 * a Lightning invoice.
 *
 * @param {object|null} bip21  parseBip21() result
 * @param {string} type  payment type of the destination the code came to
 * @param {string|null} walletType  the wallet that pays
 * @returns {string}
 */
export function silentPaymentInstead(bip21, type, walletType) {
  if (type !== 'bitcoin_address' || !canWalletPay(walletType, 'silent_payment')) return '';
  return nativeRailsFromBip21(bip21).silentPayment || '';
}

/** A silent payment address in its one written form; anything else as it is. */
function asPaid(value) {
  return payableSilentPaymentAddress(value) || value;
}

/**
 * The payment type of a destination, or 'unknown'.
 * @param {string} input
 * @param {string|null} walletType
 */
export function classifyDestination(input, walletType) {
  if (isAddressRequest(input)) return 'address_request';
  const { cleaned } = normalizeDestination(input, walletType);
  if (!cleaned) return 'unknown';
  if (isAddressRequest(cleaned)) return 'address_request';

  if (isSilentPaymentAddress(cleaned)) {
    return payableSilentPaymentAddress(cleaned) ? 'silent_payment' : 'unsupported_silent_payment';
  }
  if (isSparkAddress(cleaned)) return isSparkPaymentRequest(cleaned) ? 'spark_invoice' : 'spark_address';
  if (isArkadeAddress(cleaned)) return 'arkade_address';
  if (isBolt12Offer(cleaned)) return 'bolt12_offer';
  if (isLightningInvoice(cleaned)) return 'lightning_invoice';
  if (isLightningAddress(cleaned)) return 'lightning_address';
  if (isLnurl(cleaned)) return 'lnurl';
  if (isBitcoinAddress(cleaned)) return 'bitcoin_address';
  return 'unknown';
}

/**
 * Would this string get somewhere if the user pasted it? Mirrors the Send
 * field's detection set (rails + Nostr identities + payout phone numbers),
 * minus what is recognized but unpayable (BOLT12, a silent payment address
 * of a later version: suggesting them would only advertise a dead end), and
 * gated on the same wallet capability check the field enforces.
 *
 * @param {string} text
 * @param {string|null} walletType  the active wallet's, which picks the rail of a BIP-21 URI
 * @param {(paymentType: string) => boolean} [canPay]  can any wallet pay this type;
 *   defaults to the active wallet alone
 */
export function isSuggestibleDestination(text, walletType, canPay = (type) => canWalletPay(walletType, type)) {
  const trimmed = (text || '').trim();
  if (!trimmed || trimmed.length > MAX_CLIPBOARD_LENGTH) return false;

  const paymentType = classifyDestination(trimmed, walletType);
  if (paymentType === 'address_request') return true;
  if (paymentType === 'bolt12_offer' || paymentType === 'unsupported_silent_payment') return false;
  if (paymentType !== 'unknown') return canPay(paymentType);

  const nostrKind = classifyIdentifier(stripWrapperScheme(trimmed));
  if (nostrKind === 'npub' || nostrKind === 'nprofile') return true;
  return !!recognizePhoneNumber(trimmed);
}

/**
 * What to call the clipboard's contents on the offer strip, as an i18n key.
 * Names the thing in the app's own words (address, payment request,
 * Nostr profile, phone number), never the rail that carries it.
 *
 * @param {string} text
 * @param {string|null} walletType
 * @returns {string} i18n key
 */
export function offerLabelKey(text, walletType) {
  const trimmed = (text || '').trim();
  switch (classifyDestination(trimmed, walletType)) {
    case 'address_request': return 'Copied address request';
    case 'lnurl': return offerDetail(trimmed, walletType) ? 'Copied link' : 'Payment link';
    case 'bitcoin_address':
    case 'silent_payment':
    case 'spark_address':
    case 'arkade_address':
      return 'Copied payment address';
    case 'spark_invoice':
    case 'lightning_invoice': return 'Copied payment request';
    case 'unknown':
      break;
    default:
      return 'Copied address';
  }
  const nostrKind = classifyIdentifier(stripWrapperScheme(trimmed));
  if (nostrKind === 'npub' || nostrKind === 'nprofile') return 'Copied Nostr profile';
  if (recognizePhoneNumber(trimmed)) return 'Copied phone number';
  return 'Copied address';
}

/**
 * The offer can identify a readable handle or the host of the selected
 * payment link. Decode locally, never contact the site until the user acts.
 * Everything else uses its label, including opaque addresses and invoices.
 * The original clipboard text is kept separately for the actual paste.
 */
export function offerDetail(text, walletType) {
  const { cleaned } = normalizeDestination(text, walletType);
  if (isLightningAddress(cleaned)) return cleaned;
  return isLnurl(cleaned) ? lnurlDomain(cleaned) : '';
}

/** Where the fingerprint of the last offered clipboard text lives. */
export const OFFERED_STORAGE_KEY = 'buhoGO_clipboard_offered';

/**
 * A short, stable fingerprint of `text` (32-bit FNV-1a, as hex). Not
 * cryptographic and not meant to be: it only has to tell "the same text
 * again" from "something new", and it keeps the clipboard's own contents
 * off the disk.
 *
 * @param {string} text
 */
export function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * Offer memory shared by every Home instance. Disk seeds the session once;
 * memory remains authoritative if later storage reads or writes fail.
 * Only an offered destination's fingerprint is persisted, never other
 * clipboard contents. A confirmed change (including empty text) clears it.
 * `null` means an unreadable clipboard and must not clear the memory.
 */
export function createClipboardOfferMemory(storage = defaultStorage()) {
  let offered = null;
  try {
    offered = storage?.getItem(OFFERED_STORAGE_KEY) || null;
  } catch { /* Session memory still works without storage. */ }

  function save(value) {
    offered = value;
    try {
      storage?.setItem(OFFERED_STORAGE_KEY, value || '');
    } catch { /* Keep the in-memory value even when persistence fails. */ }
  }

  return {
    observe(text) {
      if (typeof text === 'string' && offered && fingerprint(text.trim()) !== offered) save(null);
    },
    hasBeenOffered(text) {
      return offered === fingerprint(text.trim());
    },
    rememberOffered(text) {
      save(fingerprint(text.trim()));
    },
  };
}

export function offerActionKey(text, walletType) {
  const kind = classifyDestination(text, walletType);
  return kind === 'address_request' ? 'Review' : kind === 'lnurl' ? 'Open' : 'Send';
}
