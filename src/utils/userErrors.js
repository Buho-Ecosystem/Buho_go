/**
 * User-Friendly Error Messages
 *
 * Payment error pipeline. Two contracts:
 *
 *   buildPaymentError(error, ctx, $t)
 *     Full error descriptor used by the payment error dialog. Returns
 *       { title, reason, technical }
 *     where `reason` is the upstream prose when it passes a safety
 *     filter (LUD-06 `reason`, NWC `error.message`, LNbits `detail`,
 *     etc.), or a curated generic when the raw text is unsafe (stack
 *     traces, TypeError, gRPC service paths, hex blobs).
 *
 *   getUserFriendlyError / getUserFriendlyErrorMessage
 *     Backwards-compatible wrappers used by existing toast call sites.
 *     Same passthrough behaviour, shape kept for caller convenience.
 *
 * Design rule: the LUD-06 `reason` field is the protocol-blessed
 * user-facing string from the server. We pass it through verbatim
 * unless it looks like a JS stack trace, gRPC path, or hex blob, and
 * only text marked as the server's (utils/errorOrigin.js) is labelled
 * "Reported by ...".
 */

import { lndProblem } from './lndAttention.js';
import { isCounterpartyError } from './errorOrigin.js';
import { formatAmount, formatNumber } from './amountFormatting.js';
import { nwcErrorText } from './nwcErrors.js';
import { PAYMENT_BALANCE_NOT_READY, PAYMENT_NOT_STARTED, PAYMENT_RECORD_UNAVAILABLE, PAYMENT_UNCONFIRMED, isUnconfirmedPayment } from './paymentOutcome.js';

const REASON_MAX_LENGTH = 280;

// A browser's own words for a fetch that reached no server (Chrome, Safari,
// Firefox), plus React Native's.
const FETCH_FAILURES = [
  'failed to fetch',
  'load failed',
  'networkerror when attempting to fetch resource.',
  'network request failed',
];

/**
 * Mainstream-first copy for a BOLT12 offer. The technical term appears in the
 * explanation, not the headline, so the same dialog works for people who have
 * never encountered Lightning request formats before.
 */
export function getUnsupportedBolt12OfferCopy($t = null) {
  const t = typeof $t === 'function' ? $t : ((value) => value);
  return {
    title: t("This payment request isn't supported yet"),
    reason: t('This is a specific type of Lightning payment request. BuhoGO cannot pay BOLT12 offers yet, so no money was sent. Ask the recipient for a Lightning invoice or Lightning address instead.'),
  };
}

/**
 * Copy for a silent payment address of a later version than any wallet here
 * can pay (utils/silentPayment). Recognized, so the error can name it.
 */
export function getUnsupportedSilentPaymentCopy($t = null) {
  const t = typeof $t === 'function' ? $t : ((value) => value);
  return {
    title: t("This payment request isn't supported yet"),
    reason: t('This is a newer kind of silent payment address. BuhoGO cannot pay it yet, so no money was sent. Ask the recipient for another address.'),
  };
}

/**
 * Build a structured payment-error descriptor.
 *
 * The `reasonSource` discriminates how `reason` was produced so the UI
 * can decide whether to attribute the text to a third party:
 *
 *   'upstream' — another party's prose (an error marked by
 *                errorOrigin.counterpartyError: an LNURL server's
 *                reason) passed the safety filter and is rendered
 *                verbatim. The dialog shows this in a quoted block with
 *                an attribution label (see `reasonAttribution`).
 *   'passthrough' — any other text that passed the safety filter (a
 *                wallet SDK, BuhoGO's own message). Shown as is, with no
 *                label: who wrote it is not known, so nobody is named.
 *                Never for a payment the person's own wallet makes
 *                ('payment'): there such text stays in the
 *                technical details and BuhoGO says "Nothing was sent."
 *                instead, which holds because every provider reports a
 *                payment that may have left as unconfirmed, by code
 *                (utils/paymentOutcome.js).
 *   'curated'  — we synthesised the text (insufficient-funds breakdown or
 *                shortfall, tech-jargon translation). BuhoGO is speaking.
 *   'fallback' — generic "Please try again." when the raw is unsafe.
 *                BuhoGO is speaking.
 *
 * @param {Error|string} error
 * @param {object} ctx
 * @param {string} [ctx.context]    'payment' | 'withdraw' | 'transfer' |
 *                                  'receive' | 'connect' | 'kiosk' |
 *                                  'claim' | 'identity' | 'link' |
 *                                  'earn' | 'l1' | 'general'
 * @param {string} [ctx.walletType] 'spark' | 'lnbits' | 'nwc' | etc.
 * @param {string} [ctx.route]      Free-form route label,
 *                                  e.g. 'LNURL-pay → invoice fetch'
 * @param {number} [ctx.amountSats]
 * @param {string} [ctx.walletName] The paying wallet's name, for a shortfall
 *                                  it reported ("Not enough balance in X.").
 * @param {boolean} [ctx.useBip177Format] How amounts in the copy are written:
 *                                  ₿ (the default, as in settings) or sats.
 * @param {string} [ctx.title]      Pre-translated headline override. Use
 *                                  sparingly: the title is the dialog's
 *                                  identity, and overriding it weakens the
 *                                  "same modal everywhere" recognition the
 *                                  contexts are designed to produce. Only
 *                                  pass this when the context family can't
 *                                  produce a sensible title (e.g. wallet
 *                                  restore where "Couldn't connect" would
 *                                  be misleading).
 * @param {string} [ctx.reason]     Pre-translated user-facing reason from a
 *                                  call site that has domain knowledge the
 *                                  central translators don't (e.g. Spark
 *                                  UTXO state). When set, it replaces the
 *                                  inferred reason and is treated as
 *                                  'curated' (no upstream attribution),
 *                                  since BuhoGO authored the text. The
 *                                  raw error still populates `technical`.
 * @param {Function} [$t]           Translation function ($t bound).
 * @returns {{
 *   title: string,
 *   reason: string,
 *   reasonSource: 'upstream'|'passthrough'|'curated'|'fallback',
 *   reasonAttribution: string|null,
 *   technical: {
 *     raw: string, walletType: string|null, route: string|null,
 *     timestamp: string, amountSats: number|null
 *   }
 * }}
 */
export function buildPaymentError(error, ctx = {}, $t = null) {
  const t = $t || ((s) => s);
  const raw = extractRaw(error);
  const context = ctx.context || 'general';

  const title = (typeof ctx.title === 'string' && ctx.title.trim())
    ? ctx.title.trim()
    : titleForErrorCode(error, context, t) || titleForContext(context, t);

  let reason;
  let reasonSource;
  // Caller-supplied override wins. Lets domain-specific translators
  // (e.g. L1BitcoinReceive's UTXO-state interpreter) deliver friendly
  // prose that the central helpers don't know how to produce, while the
  // title still comes from the unified context map so users see the
  // same headline for the same kind of failure across the app.
  if (typeof ctx.reason === 'string' && ctx.reason.trim()) {
    reason = ctx.reason.trim();
    reasonSource = 'curated';
  } else {
    const byCode = translateErrorCode(error, t, { walletName: ctx.walletName, useBip177Format: ctx.useBip177Format });
    // A service's own words are theirs: "insufficient balance" from a
    // recipient is their shortfall, not the person's, and their prose is
    // never rewritten into ours.
    const theirs = isCounterpartyError(error);
    const breakdown = theirs ? null : expandInsufficientFunds(raw, ctx.amountSats, t);
    const translated = theirs ? null : translateTechJargon(raw, t);
    if (byCode) {
      reason = byCode;
      reasonSource = 'curated';
    } else if (breakdown) {
      reason = breakdown;
      reasonSource = 'curated';
    } else if (!theirs && OWN_WALLET_PAYS.has(context) && isInsufficientFunds(error, raw)) {
      // The paying wallet's own refusal: said in our words, never passed
      // through as if the recipient had said it.
      reason = ctx.walletName
        ? t('Not enough balance in {wallet}.', { wallet: ctx.walletName })
        : t('Not enough funds.');
      reasonSource = 'curated';
    } else if (translated) {
      reason = translated;
      reasonSource = 'curated';
    } else if (isOwnWords(error) && raw.trim()) {
      // One of BuhoGO's own sentences, already in the person's language.
      reason = raw.trim();
      reasonSource = 'curated';
    } else if (!theirs && context === 'payment') {
      // A wallet's or a library's raw text is no reason to give a person.
      // It reached here without an outcome code, so the payment was stopped
      // before it left or refused by the wallet.
      reason = t('Nothing was sent.');
      reasonSource = 'curated';
    } else if (isUserSafeMessage(raw) && !(theirs && speaksForBuhoGo(raw))) {
      reason = truncate(raw.trim(), REASON_MAX_LENGTH);
      reasonSource = isCounterpartyError(error) ? 'upstream' : 'passthrough';
    } else {
      reason = t('Please try again.');
      reasonSource = 'fallback';
    }
  }

  // Attribution only for text another party is known to have sent. Our
  // own reasons and text of unknown origin carry no label: one would
  // put words in the recipient's mouth.
  const reasonAttribution = reasonSource === 'upstream'
    ? attributionForContext(context, t)
    : null;

  return {
    title,
    reason,
    reasonSource,
    reasonAttribution,
    technical: {
      raw,
      walletType: ctx.walletType || null,
      route: ctx.route || null,
      timestamp: new Date().toISOString(),
      amountSats: typeof ctx.amountSats === 'number' ? ctx.amountSats : null,
    },
  };
}

/**
 * Backwards-compatible wrapper returning { title, description }.
 * `description` is the same upstream-passthrough string used by the
 * payment error dialog, so toast call sites that surface
 * caption: description now show the real reason too.
 */
export function getUserFriendlyError(error, context = 'general', $t = null) {
  const e = buildPaymentError(error, { context }, $t);
  return { title: e.title, description: e.reason };
}

/**
 * Backwards-compatible wrapper returning just the title.
 */
export function getUserFriendlyErrorMessage(error, context = 'general', $t = null) {
  return buildPaymentError(error, { context }, $t).title;
}

// ─── Internals ──────────────────────────────────────────────────────────

function extractRaw(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  return error.message || error.toString() || '';
}

function titleForContext(context, t) {
  switch (context) {
    case 'payment':  return t('Payment failed');
    case 'withdraw': return t('Withdrawal failed');
    case 'transfer': return t('Transfer failed');
    case 'receive':  return t("Couldn't create invoice");
    case 'connect':  return t("Couldn't connect");
    case 'kiosk':    return t("Couldn't start payment");
    case 'claim':    return t("Couldn't complete");
    // LUD-04 login flow — user is signing in to a site, not configuring a wallet.
    case 'identity': return t("Couldn't sign you in");
    // Pre-payment link resolution (LUD-06, LUD-17, lightning address)
    // failed before we even had an intent to pay. Distinct from 'payment'
    // so the user isn't told a payment failed when none was attempted.
    case 'link':     return t("Couldn't open this link");
    // Earn flow payout (claiming accumulated sats from completing lessons).
    // Distinct from 'claim' (Bitcoin L1 deposit claim) and from 'payment'
    // (user-initiated send) so the title matches the user's mental model.
    case 'earn':     return t("Couldn't claim your sats");
    // Bitcoin main-chain operation: fee quote, return-to-mempool send,
    // or any other L1 read/write that isn't a deposit claim or withdraw.
    case 'l1':       return t('Bitcoin transaction failed');
    default:         return t('Something went wrong');
  }
}

/**
 * Attribution label shown above an upstream-sourced reason. The
 * wording depends on the user's role in the flow — in a withdraw the
 * user is the recipient, so labelling the server "recipient" would be
 * wrong. Every branch names the *other* side of the action.
 */
function attributionForContext(context, t) {
  switch (context) {
    case 'payment':  return t('Reported by the recipient');
    case 'withdraw': return t('Reported by the withdrawal service');
    case 'transfer': return t('Reported by the destination wallet');
    case 'kiosk':    return t('Reported by the payment service');
    case 'link':     return t('Reported by the server');
    case 'earn':     return t('Reported by the payout service');
    case 'l1':       return t('Reported by the Bitcoin network');
    default:         return t('Reported by the service');
  }
}

/**
 * When the upstream message follows the well-known "Insufficient funds
 * N / M" pattern (NWC INSUFFICIENT_BALANCE responses, Spark SDK,
 * various LNbits extensions) and we know how many sats the user just
 * tried to send, break the total out into send + fee so the user can
 * see why the required amount is larger than what they typed.
 *
 *   "Insufficient funds 109 / 50551"   with amountSats=50000
 *     → Not enough funds.
 *       Balance: 109 sats
 *       Required: 50,551 sats (50,000 + 551 fee)
 *
 * Returns null when the pattern doesn't match, when amountSats is
 * unknown, or when the numbers don't fit a sane balance/required/fee
 * shape. Falls back through the normal passthrough path in that case
 * so the original prose is never lost — only enhanced.
 */
function expandInsufficientFunds(rawMsg, amountSats, t) {
  if (!rawMsg) return null;
  if (typeof amountSats !== 'number' || !Number.isFinite(amountSats) || amountSats <= 0) return null;
  if (!/insufficient/i.test(rawMsg)) return null;

  const m = rawMsg.match(/(\d{1,15})\s*\/\s*(\d{1,15})/);
  if (!m) return null;

  const balance = Number(m[1]);
  const required = Number(m[2]);
  if (!Number.isFinite(balance) || !Number.isFinite(required)) return null;
  // Sanity: required must cover the attempted send (server fee can be 0).
  const fee = required - amountSats;
  if (fee < 0) return null;
  // Sanity: balance shouldn't exceed required, otherwise the pattern
  // probably isn't balance/required at all (e.g. some other ratio).
  if (balance >= required) return null;

  return formatInsufficientBalanceBreakdown({ balance, required, amountSats, fee }, t);
}

/**
 * How wallets word "this wallet does not hold enough": the Breez SDK, LNbits
 * (including its fee reserve), NWC wallets and Arkade. A stable code wins
 * over the words.
 */
const INSUFFICIENT_FUNDS_PATTERNS = [
  /insufficient (funds|balance)/i,
  /not enough (funds|balance)/i,
  /exceeds? (the )?available balance/i,
  /must reserve at least/i,
];

/** Contexts where the user's own wallet pays, so a shortfall is its own. */
const OWN_WALLET_PAYS = new Set(['payment', 'transfer']);

/**
 * An error whose text is one of BuhoGO's own sentences, already translated:
 * it is shown as it is, in every context.
 * @param {string} message  the translated sentence
 * @param {object} [extra]
 */
export function ownWordsError(message, extra = {}) {
  return Object.assign(new Error(message), extra, { ownWords: true });
}

function isOwnWords(error) {
  return Boolean(error && typeof error === 'object' && error.ownWords === true);
}

function isInsufficientFunds(error, raw) {
  if (error && typeof error === 'object' && error.code === 'INSUFFICIENT_BALANCE') return true;
  return INSUFFICIENT_FUNDS_PATTERNS.some((pattern) => pattern.test(raw || ''));
}

/**
 * Multi-line breakdown for "not enough funds" surfaces. Single source
 * of truth for the wording so the upstream-parsed path
 * (`expandInsufficientFunds`) and pre-flight callers that already know
 * the exact numbers (e.g. BatchSendModal's balance check) produce
 * identical copy.
 *
 * `amountSats` and `fee` are optional. When `amountSats` is provided
 * and `fee > 0`, the breakdown calls out the fee component
 * explicitly so the user understands why required > amount typed.
 *
 *   { balance: 4, required: 6 }
 *     → Not enough funds.
 *       Balance: 4 sats
 *       Required: 6 sats
 *
 *   { balance: 109, required: 50551, amountSats: 50000, fee: 551 }
 *     → Not enough funds.
 *       Balance: 109 sats
 *       Required: 50,551 sats (50,000 + 551 fee)
 *
 * @param {{ balance: number, required: number, amountSats?: number, fee?: number }} parts
 * @param {Function} t
 * @returns {string}
 */
export function formatInsufficientBalanceBreakdown(parts, t) {
  const translate = typeof t === 'function' ? t : ((s) => s);
  const balance = Number(parts?.balance);
  const required = Number(parts?.required);
  if (!Number.isFinite(balance) || !Number.isFinite(required)) {
    return translate('Not enough funds.');
  }
  const fmt = (sats) => formatNumber(sats);
  const lines = [
    translate('Not enough funds.'),
    `${translate('Balance')}: ${fmt(balance)} ${translate('sats')}`,
  ];
  const amountSats = Number(parts?.amountSats);
  const fee = Number(parts?.fee);
  if (Number.isFinite(amountSats) && amountSats > 0 && Number.isFinite(fee) && fee > 0) {
    lines.push(
      `${translate('Required')}: ${fmt(required)} ${translate('sats')} ` +
      `(${fmt(amountSats)} + ${fmt(fee)} ${translate('fee')})`
    );
  } else {
    lines.push(`${translate('Required')}: ${fmt(required)} ${translate('sats')}`);
  }
  return lines.join('\n');
}

/**
 * Map a stable error `code` (set by providers) to a friendly, actionable
 * reason. Used for Arkade Lightning (Boltz swap) failures, where the raw
 * SDK message is terse/technical but the failure mode is well-defined — and
 * crucially we can tell the user when a refundable failure already returned
 * their funds. Returns null when there's no code-specific mapping.
 *
 * It also explains the wallet store's WALLET_STATE_* refusals and a wallet
 * that is already connected. Exported for error surfaces that show one line.
 */
export function translateErrorCode(error, t, { walletName = '', useBip177Format = true } = {}) {
  // Nostr Wallet Connect: limits, permissions, no answer (utils/nwcErrors).
  // Asked first: the SDK's "no info event" failure carries no code.
  const nwc = error && typeof error === 'object' ? nwcErrorText(error, t, { walletName, useBip177Format }) : null;
  if (nwc) return nwc;

  // A node's own refusals (utils/lndAttention): named, never a bare "failed".
  const nodeLine = lndProblem(error);
  if (nodeLine) return t(nodeLine);

  const code = error && typeof error === 'object' ? error.code : null;
  if (!code || typeof code !== 'string') return null;

  switch (code) {
    case 'NODE_SEND_LIMIT':
    case 'NODE_RECEIVE_LIMIT':
      return t(code === 'NODE_SEND_LIMIT' ? 'Your node can send up to {amount}' : 'Your node can receive up to {amount}',
        { amount: formatAmount(error.limitSats, useBip177Format) });
    case 'PAYMENT_FAILED': {
      const message = {
        FAILURE_REASON_NO_ROUTE: 'Your node could not find a payment route.',
        FAILURE_REASON_TIMEOUT: 'Payment timed out',
        FAILURE_REASON_INCORRECT_PAYMENT_DETAILS: 'The recipient refused the payment details.',
        FAILURE_REASON_INSUFFICIENT_BALANCE: 'Not enough balance',
        FAILURE_REASON_CANCELED: 'The payment was cancelled.',
      }[error.reason];
      return message ? t(message) : null;
    }
    // Handed to the wallet, outcome unknown (utils/paymentOutcome.js): never
    // "failed", and never an invitation to pay again unseen.
    case PAYMENT_UNCONFIRMED:
      return t('This payment may have gone through. Check History before you pay again, so you do not pay twice.');
    // The wallet or a service gave no answer before the payment could be
    // handed over: nothing left, so trying again is safe.
    case PAYMENT_NOT_STARTED:
      return t("The wallet didn't answer in time. Nothing was sent.");
    // A node payment needs a saved record before it leaves (stores/openSends).
    case PAYMENT_RECORD_UNAVAILABLE:
      return t("This phone couldn't save the payment, so nothing was sent. Free up some storage, then try again.");
    case PAYMENT_BALANCE_NOT_READY:
      return t("Some of your Bitcoin isn't ready to send yet. Nothing was sent. Try again in a few minutes.");
    // The same payment was handed over a moment ago and is still out
    // (services/trackedSend): nothing was sent a second time.
    case 'PAYMENT_ALREADY_SENDING':
      return t('This payment is already on its way.');
    case 'WALLET_STATE_UNAVAILABLE':
      return t('Your wallets could not be loaded, so nothing was changed. Close and reopen BuhoGO, then try again.');
    case 'WALLET_STATE_CONFLICT':
      return t('Your wallets were changed in another tab or window, so nothing was saved here. Reload BuhoGO, then try again.');
    case 'WALLET_ALREADY_CONNECTED':
      return t('This wallet is already connected.');
    case 'ADDRESS_REQUEST_NOT_PAYMENT':
      return t('This link asks for your address. It cannot receive a payment.');
    // Refused before anything left (utils/sendingHold.js).
    case 'EXIT_RUNNING':
      return t("Sending is off while this wallet's emergency exit runs.");
    case 'ARKADE_LN_UNAVAILABLE':
      return t('Lightning is temporarily unavailable on Arkade wallets. Your Arkade address and Bitcoin address still work, and any other wallet can pay Lightning.');
    case 'ARKADE_ONCHAIN_SOON':
      return t("Sending to a Bitcoin address automatically isn't available for Arkade yet. Use a Lightning or Arkade address instead.");
    case 'ARKADE_OFFBOARD_BELOW_MIN':
      return t('That amount is too small to send to a Bitcoin address. The minimum is {min}.', { min: formatAmount(error.minSats || 0, useBip177Format) });
    case 'ARKADE_OFFBOARD_FEE_CHANGED':
      return t('The Bitcoin fee changed. Review the updated fee and try again.');
    case 'ARKADE_OFFBOARD_FAILED':
      return t("Sending to a Bitcoin address didn't go through. Please try again.");
    // LNURL-pay (utils/lnurlPay.js). Each of these stops before anything is paid.
    case 'LNURL_REFUSED':
      return t("The recipient's service declined. Nothing was sent.");
    case 'LNURL_NOT_PAY_REQUEST':
      return t("This link can't receive a payment.");
    case 'LNURL_PAY_REQUEST_INVALID':
      return t("The recipient's payment details aren't valid. Ask them for another way to pay.");
    case 'LNURL_AMOUNT_OUT_OF_RANGE': {
      const min = Number(error.minSats) || 0;
      const max = Number(error.maxSats) || 0;
      const amount = (sats) => formatAmount(sats, useBip177Format);
      // Above a maximum the recipient never named: that limit is the app's own.
      if (error.ownMaximum && Number(error.amountSats) > max) return t('Maximum is {amount}', { amount: amount(max) });
      return min === max
        ? t('This recipient only accepts {amount}.', { amount: amount(min) })
        : t('This recipient accepts {min} to {max}.', { min: amount(min), max: amount(max) });
    }
    case 'LNURL_CURRENCY_UNAVAILABLE':
      return t('The recipient no longer takes payments in {currency}. Send the amount in Bitcoin instead.', { currency: error.currency || '' });
    case 'LNURL_INVOICE_MISSING':
      return t("The recipient didn't send a valid payment request. Nothing was sent.");
    case 'LNURL_INVOICE_MISMATCH':
      return t('The recipient asked for a different amount than you confirmed. Nothing was sent.');
    case 'LNURL_REDIRECTED':
      return t("The recipient's service tried to redirect this payment. Nothing was sent. Ask them for another way to pay.");
    case 'LNURL_INVOICE_EXPIRED':
      return t("The recipient's payment request had expired. Nothing was sent. Try again.");
    // LUD-18: what the service asks to know about the payer (utils/lud18.js).
    case 'LNURL_PAYER_DATA_UNSUPPORTED':
      return t("The recipient's service asks for details BuhoGO can't share. Nothing was sent. Ask them for another way to pay.");
    case 'LNURL_PAYER_DATA_REQUIRED':
      return t("The recipient's service needs your address for this payment. Nothing was sent. Pay them from Send to choose one.");
    case 'LNURL_PAYER_DATA_INVALID':
      return t("This address can't be shared. Nothing was sent.");
    // A Spark route that costs more than the limit the payment allows
    // (providers/BreezSparkWalletProvider.js payInvoice).
    case 'LIGHTNING_FEE_ABOVE_LIMIT':
      return t('The network fee would be {fee}, more than the {limit} limit. Nothing was sent. Try again later.', {
        fee: formatAmount(Number(error.feeSats) || 0, useBip177Format),
        limit: formatAmount(Number(error.limitSats) || 0, useBip177Format),
      });
    default:
      return null;
  }
}

/**
 * A headline the error's code decides, or null for the context's own. A
 * wallet add the store could not save never reached the connection, so
 * "Couldn't connect" would blame the wrong thing.
 */
function titleForErrorCode(error, context, t) {
  const code = error && typeof error === 'object' ? error.code : null;
  if (context === 'connect' && ['WALLET_STATE_UNAVAILABLE', 'WALLET_STATE_CONFLICT', 'WALLET_ALREADY_CONNECTED'].includes(code)) {
    return t("Couldn't add the wallet");
  }
  // Not a failure: the outcome is unknown until the wallet says (utils/paymentOutcome).
  if (isUnconfirmedPayment(error)) return t('Payment not confirmed');
  return null;
}

/**
 * Replace technical-only failures (SDK version drift, raw fetch error)
 * with a curated message. Returns null when the raw text is not a
 * known tech-only failure, leaving it to the passthrough/fallback.
 */
function translateTechJargon(msg, t) {
  if (!msg) return null;
  const lower = msg.toLowerCase();

  // gRPC UNIMPLEMENTED / "deprecated endpoint" / service-path leaks
  // mean the wallet binary is too old to talk to the current backend.
  if (lower.includes('unimplemented')
      || lower.includes('deprecated')
      || lower.includes('clienterror')
      || /\/[a-z.]+\.[a-z]+service\//i.test(msg)) {
    return t('The app is out of date. Please update and try again.');
  }

  // The Spark SDK judges the expiry by the phone's clock. The app often made
  // the request seconds ago, so a clock that runs fast is as likely as age.
  if (lower.includes('invoice has expired')) {
    return t('This payment request has expired. If a new one does too, check the date and time on your phone.');
  }

  if (lower.includes('too small to claim')) {
    return t('The claim fee exceeds the deposit amount.');
  }

  // Transport failures: browser fetch strings, the native HTTP plugin's
  // platform messages, and the LNURL helper's timeout. Curated copy keeps
  // them out of the upstream-attribution path ("Reported by ..."), which
  // would falsely present client-side failures as the service's words.
  const transport = classifyTransportFailure(msg);
  if (transport === 'timeout') {
    return t('The server did not respond or the link is no longer valid');
  }
  if (transport === 'offline') {
    return t("Couldn't reach the network. Please check your internet and try again.");
  }

  // Bare HTTP status from `fetchLNURLInfo` ("Server returned 404") and
  // similar generic upstream failures. Translate to a friendlier line
  // grouped by status family. The raw status is still visible in the
  // dialog's technical details, so power users don't lose information.
  const httpStatus = msg.match(/^Server returned (\d{3})$/i);
  if (httpStatus) {
    const status = Number(httpStatus[1]);
    if (status === 404 || status === 410) {
      return t('This link is no longer active. It may have been used or removed.');
    }
    if (status === 401 || status === 403) {
      return t("This link doesn't accept this request.");
    }
    if (status === 429) {
      return t('The service is busy. Wait a few minutes, then try again.');
    }
    if (status >= 500 && status <= 599) {
      return t('The server is having trouble. Try again in a moment.');
    }
    // 4xx other than the above: probably a malformed link.
    if (status >= 400 && status <= 499) {
      return t("This link looks malformed and the server rejected it.");
    }
  }

  return null;
}

/**
 * Classify a transport-level failure message: 'timeout' when the request
 * gave up waiting, 'offline' when the device could not reach the host at
 * all, null for anything else. Covers the browser fetch strings (exact
 * match, so upstream prose that merely contains them is not swallowed)
 * plus the native HTTP plugin's platform messages, which embed hostnames
 * and so need substring matching (Android UnknownHostException /
 * SocketTimeoutException text, iOS NSURLError descriptions), and the
 * lnurlHttp timeout. Exported so UI-side translators (e.g. the send
 * field's inline resolver copy) stay in sync with this one list.
 */
export function classifyTransportFailure(msg) {
  if (!msg) return null;
  const lower = String(msg).toLowerCase();
  // Platform timeout strings are a small closed set, so they are matched
  // exactly; a server's own prose ('Payment attempt timed out') must keep
  // its text and its upstream attribution. 'did not respond in time' is
  // our own lnurlHttp timeout and safe to substring-match (callers may
  // prefix context onto it).
  if (lower.includes('did not respond in time')
      || lower === 'read timed out'
      || lower === 'connect timed out'
      || lower === 'timeout'
      || lower === 'the request timed out.'
      || lower === 'ssl handshake timed out') {
    return 'timeout';
  }
  if (FETCH_FAILURES.includes(lower)
      // The Spark SDK wraps the browser's words, one way for its service provider
      // ("... error sending request : JsValue(TypeError: Failed to fetch ...") and
      // one for the operators ("... js api error: TypeError: Failed to fetch ...").
      || FETCH_FAILURES.some((words) => lower.includes(`jsvalue(typeerror: ${words}`)
        || lower.includes(`js api error: typeerror: ${words}`))
      || lower.includes('unable to resolve host')
      || lower.includes('no address associated')
      // Android connect failure embeds host and port; require the port
      // marker so a server's own 'failed to connect to peer' prose passes
      // through untouched.
      || /failed to connect to .*port \d+/.test(lower)
      || lower.includes('internet connection appears to be offline')
      || lower.includes('network connection was lost')) {
    return 'offline';
  }
  return null;
}

/**
 * How the Spark SDK opens a report about Spark itself: by its own name, or,
 * when Spark was out of reach, as a network error naming the part it asked.
 */
const SPARK_SDK_REPORT = /\bsparksdkerror\b|^network error: (operator rpc|tree service|token output service|service|ssp) error:/i;

/**
 * Why a server could not be reached, in words a person can act on.
 * `kind` comes from diagnoseConnection() (utils/connectivity.js). Spark is
 * named only when the Spark SDK itself reported the failure; any other
 * server (a recipient's, a shop's) stays "the service".
 *
 * @param {'offline'|'no-internet'|'service'} kind
 * @param {string} raw  the failure's own text
 * @param {Function} [$t]
 */
export function unreachableReason(kind, raw, $t = null) {
  const t = $t || ((s) => s);
  if (kind === 'offline') {
    return t("You're offline. Connect to Wi-Fi or mobile data, then try again.");
  }
  if (kind === 'no-internet') {
    return t('No internet connection. Check your Wi-Fi, mobile data or VPN, then try again.');
  }
  return SPARK_SDK_REPORT.test(raw || '')
    ? t("Spark can't be reached right now. Your internet works, so try again in a moment.")
    : t("The service can't be reached right now. Your internet works, so try again in a moment.");
}

/**
 * True when `msg` looks like prose we can show to a user verbatim.
 * Filters out JS errors, stack traces, hex hashes, gRPC paths.
 */
function isUserSafeMessage(msg) {
  if (!msg) return false;
  const trimmed = msg.trim();
  if (trimmed.length < 3 || trimmed.length > 600) return false;
  // Common JS error prefixes.
  if (/^(TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError):/i.test(trimmed)) return false;
  // Stack-trace frames.
  if (/\n\s*at\s+\S+\s*\(/.test(trimmed)) return false;
  // "is not a function" / "is not defined" style runtime errors.
  if (/\bis not (a function|defined|iterable)\b/i.test(trimmed)) return false;
  // Long hex blobs (txids, payment hashes leaking into prose).
  if (/[0-9a-f]{40,}/i.test(trimmed)) return false;
  // gRPC service paths.
  if (/\/[a-z.]+\.[a-z]+service\//i.test(trimmed)) return false;
  return true;
}

/**
 * True when a service's text speaks as BuhoGO or asks for what only the
 * person may hold: their recovery phrase or keys. No honest refusal does
 * either, so such text is never shown as the service's reason (it stays in
 * the technical details). Checked for a service's words only.
 */
const SPEAKS_FOR_BUHOGO = /\bbuho\s*go\b|recovery\s+phrase|seed\s+(?:phrase|words)|secret\s+(?:key|phrase|words)|private\s+key|mnemonic|\b(?:12|24)[\s-]+words?\b|wiederherstellungs|frase\s+de\s+recuperaci/i;

function speaksForBuhoGo(msg) {
  return SPEAKS_FOR_BUHOGO.test(msg);
}

function truncate(s, max) {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

export default {
  buildPaymentError,
  getUserFriendlyError,
  getUserFriendlyErrorMessage,
  formatInsufficientBalanceBreakdown,
};
