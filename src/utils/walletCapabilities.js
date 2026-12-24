/**
 * walletCapabilities — the single source of truth for "can the active
 * wallet pay this destination?" and "can this wallet receive Lightning?".
 *
 * Every surface that gates a destination on the active wallet's rails
 * (Send sheet, confirm sheets, contact flows) answers through here, so
 * the app can never warn in one place and dead-end in another.
 *
 * Destinations collapse to five kinds:
 *   - 'spark'     sp1/spark addresses → Spark wallets only
 *   - 'arkade'    ark1 addresses      → Arkade wallets only (different
 *                                       network than Spark)
 *   - 'bitcoin'   on-chain addresses  → Spark (L1 withdraw) or Arkade
 *                                       (Ramps offboard)
 *   - 'silent_payment'  sp1 silent payment addresses → Spark wallets only;
 *                       paid on-chain like 'bitcoin' (isPaidOnchain)
 *   - 'lightning' everything else (BOLT11, Lightning Address, LNURL,
 *                 phone payout, BIP21's lightning leg) → every wallet
 *
 * Both live vocabularies are accepted: payment types emitted by the
 * send pipeline ('spark_address', ...) and address-book addressTypes
 * ('spark', ...). Unrecognized types resolve to 'lightning'
 * (permissive) — recognition gates fire before capability gates, so an
 * unknown type here means a new Lightning-rails feature, not a hole.
 *
 * BOLT12 offers are deliberately NOT handled here: no wallet can pay
 * them, and the dedicated unsupported-BOLT12 dialog (wallet store)
 * owns that explanation.
 *
 * Receiving (canWalletReceiveLightning) takes the wallet itself: an NWC
 * connection receives only when its wallet granted make_invoice
 * (utils/nwcWallet), which the type alone cannot say.
 *
 * Pure and synchronous — no store imports, callers pass the wallet type
 * or the wallet — so it stays unit-testable under plain Node.
 */

import { inferWalletType, supportsWalletType } from './walletKinds.js'
import { capabilitiesOf } from './nwcWallet.js'

const KIND_BY_TYPE = {
  spark: 'spark',
  spark_address: 'spark',
  spark_invoice: 'spark',
  arkade: 'arkade',
  arkade_address: 'arkade',
  bitcoin: 'bitcoin',
  bitcoin_address: 'bitcoin',
  silent_payment: 'silent_payment',
}

/**
 * A Lightning invoice that names no amount, as its own destination type.
 * It rides the Lightning rail like any invoice, but only a wallet that can
 * be told the amount can pay it: an LNbits server refuses such an invoice,
 * and an NWC connection is not asked to carry an amount it may ignore.
 */
export const AMOUNTLESS_INVOICE = 'amountless_invoice'

/**
 * Collapse a payment type or address-book addressType to its rail.
 * @param {string} type
 * @returns {'spark'|'arkade'|'bitcoin'|'silent_payment'|'lightning'}
 */
export function destinationKind(type) {
  return KIND_BY_TYPE[type] || 'lightning'
}

/**
 * Is a destination of `type` paid on the Bitcoin network? Then its fee is a
 * quote per speed and the payment is a withdrawal, whichever kind of address
 * it is. The one place that says so.
 * @param {string} type  payment type or addressType
 * @returns {boolean}
 */
export function isPaidOnchain(type) {
  const kind = destinationKind(type)
  return kind === 'bitcoin' || kind === 'silent_payment'
}

/**
 * Can a wallet of `walletType` ('spark' | 'arkade' | 'lnbits' | 'nwc')
 * pay a destination of `type`?
 * @param {string} walletType
 * @param {string} type  payment type or addressType
 * @returns {boolean}
 */
export function canWalletPay(walletType, type) {
  if (!supportsWalletType(walletType)) return false
  // Before the rails: of the wallets on the Lightning rail, only Spark
  // takes the amount for an invoice that names none.
  if (type === AMOUNTLESS_INVOICE) return walletType === 'spark' || walletType === 'lnd'
  const kind = destinationKind(type)
  if (kind === 'spark' || kind === 'silent_payment') return walletType === 'spark'
  if (kind === 'arkade') return walletType === 'arkade'
  if (kind === 'bitcoin') return walletType === 'spark' || walletType === 'arkade'
  // Arkade's Lightning rode Boltz swaps; that service is retired and gone.
  // Gate it here so every surface says so up front instead of dead-ending
  // at send time. Lift when Arkade Intents Lightning ships
  // (Plans WIP/arkade-maintenance-map.md, phase 1).
  if (walletType === 'arkade') return false
  return true
}

/**
 * The one localized explanation for a destination the wallet in question
 * cannot pay: every surface shows the same words for the same constraint.
 * Callers only render this after canWalletPay() said no.
 *
 * The words name no technology: which kind of wallet a destination needs is
 * not something the person paying has to know, and the "Pay with" rows show
 * which of their wallets can pay. One sentence is true for every caller: the
 * review (the chosen wallet cannot pay, with or without another that can) and
 * the Send field (none of the person's wallets can).
 * A request without an amount is the one case with words of its own: there
 * the person can do something about it, by asking for one with an amount.
 * @param {string} type  payment type or addressType; the words are the same
 *   for every rail
 * @param {(key: string) => string} t  vue-i18n translate
 * @returns {string}
 */
export function walletSwitchHint(type, t) {
  if (type === AMOUNTLESS_INVOICE) return t('This wallet can only pay a request that names an amount.')
  return t('This payment needs a different wallet.')
}

/**
 * Can this wallet receive a Lightning payment right now? Every surface that
 * asks a wallet to receive (Social Bucket, internal transfer destinations)
 * answers through here. Arkade's Lightning rail is out of service (see
 * canWalletPay); an NWC connection may only create invoices when its
 * wallet granted make_invoice (utils/nwcWallet).
 * @param {{ type?: string, metadata?: object }|null} wallet
 * @returns {boolean}
 */
export function canWalletReceiveLightning(wallet) {
  if (!wallet) return false
  const type = inferWalletType(wallet)
  if (type === 'arkade') return false
  return capabilitiesOf(wallet).receive
}

/** Why a wallet cannot take kiosk payments (kioskWalletBlocker). */
export const KIOSK_BLOCKER = Object.freeze({
  CANNOT_RECEIVE: 'cannot-receive',
  CANNOT_CONFIRM: 'cannot-confirm',
})

/**
 * Why this wallet cannot be the kiosk's wallet, or null when it can. A sale
 * needs an invoice (canWalletReceiveLightning) and a way to see it paid: an
 * NWC connection must be allowed lookup_invoice or list_transactions, or a
 * paid sale would never complete on screen.
 * @param {{ type?: string, metadata?: object }|null} wallet
 * @returns {null|'cannot-receive'|'cannot-confirm'}
 */
export function kioskWalletBlocker(wallet) {
  if (!canWalletReceiveLightning(wallet)) return KIOSK_BLOCKER.CANNOT_RECEIVE
  const may = capabilitiesOf(wallet)
  if (!may.lookup && !may.history) return KIOSK_BLOCKER.CANNOT_CONFIRM
  return null
}
