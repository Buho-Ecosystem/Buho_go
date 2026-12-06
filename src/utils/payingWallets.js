/**
 * payingWallets - "which of my wallets can pay this, and which one should?"
 *
 * The answer behind the "Pay with" field of the confirm sheet. One pure
 * function turns the wallet store's raw facts (wallets, balances, connection
 * states) plus the payment in front of the user (rail + amount) into an
 * ordered list the UI renders as is, so the sheet, the commit gate and the
 * tests all read the same verdict.
 *
 * A wallet is unusable for one stable reason. The two that depend on the
 * payment:
 *   - 'unsupported-destination'  the rail is closed to this wallet type
 *                                (walletCapabilities.canWalletPay: Arkade has
 *                                no Lightning, only Spark pays Spark addresses)
 *   - 'insufficient-balance'     the known balance is below amount + fee
 *                                reserve. Skipped while the amount is unknown
 *                                (an amountless invoice before the user types
 *                                one) and while the balance itself is unknown.
 *
 * Pure and synchronous - no store, Vue or i18n imports (callers pass `t`) -
 * so it runs under plain Node like walletCapabilities.
 */

import { inferWalletType } from './walletKinds.js'
import { canWalletPay, canWalletReceiveLightning, destinationKind, walletSwitchHint } from './walletCapabilities.js'
import { capabilitiesOf } from './nwcWallet.js'

/** Stable reason codes. UI copy is derived from these, never the other way. */
export const PAYING_REASON = Object.freeze({
  UNSUPPORTED_DESTINATION: 'unsupported-destination',
  INSUFFICIENT_BALANCE: 'insufficient-balance',
  // NWC connections its wallet did not allow to send (utils/nwcWallet):
  // one that may still receive, and one that may do neither.
  RECEIVE_ONLY: 'receive-only',
  SEND_NOT_ALLOWED: 'send-not-allowed',
  // The wallet's emergency exit is under way: it sends nothing until that
  // is done (utils/sendingHold refuses the payment itself).
  EXIT_RUNNING: 'exit-running',
})

/**
 * The most one payment may be for where the recipient names no maximum of
 * its own: one bitcoin. An arbitrary figure, set in this app. No wallet, no
 * recipient and no protocol stands behind it, and it can go once nothing
 * turns out to depend on it. While it stays it is a rule the review states
 * ("Maximum is …"), never a silent refusal.
 */
export const APP_MAX_PAYMENT_SATS = 100_000_000

/**
 * Fee reserve for surfaces that must not offer a wallet which "has exactly
 * enough": 1 % of the amount, never less than 10 sats. One definition, shared
 * with the username marketplace sheet (Nip05MarketplaceSheet).
 */
export const FEE_RESERVE_RATIO = 0.01
export const FEE_RESERVE_MIN_SATS = 10

/**
 * The conservative fee reserve for an amount (see FEE_RESERVE_RATIO).
 * @param {number} amountSats
 * @returns {number} sats to keep back; 0 when there is no amount yet
 */
export function feeReserveSats(amountSats) {
  const amount = Number(amountSats)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return Math.max(FEE_RESERVE_MIN_SATS, Math.ceil(amount * FEE_RESERVE_RATIO))
}

/**
 * The most a Lightning payment may cost in routing fees when no fee was
 * quoted before it was confirmed: a Lightning address or a payment link,
 * whose invoice exists only after the slide, and every path that pays an
 * invoice without showing a quote. The Send sheet shows it as "Up to", and a
 * Spark wallet refuses a route that costs more. The same 1 % and 10 sats as
 * the reserve above: room for any ordinary route, and a bound on the rest.
 * @param {number} amountSats  the amount being paid
 * @returns {number} sats; 0 when there is no amount yet
 */
export function unquotedFeeLimitSats(amountSats, walletType) {
  if (walletType === 'lnd') return Number.isSafeInteger(amountSats) && amountSats > 0 ? lndFeeLimit(amountSats) : 0
  return feeReserveSats(amountSats)
}

export function lndFeeLimit(amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('NODE_INVALID_AMOUNT');
  return Math.max(3, Math.ceil(amount / 100));
}

/** Who holds a Lightning payment to a fee limit (feeLimitHolder). */
export const FEE_LIMIT_HOLDER = Object.freeze({ APP: 'app', SERVER: 'server', NONE: 'none' })

/**
 * Whether a Lightning payment from a wallet of `walletType` is held to a fee
 * limit, and by whom. The one place that says so: a screen states "Up to",
 * and a transfer counts on what it leaves behind, only on this answer.
 *   'app'     Spark: the app names the limit (a quote, or
 *             unquotedFeeLimitSats) and the wallet refuses a route that
 *             costs more (providers/BreezSparkWalletProvider.js payInvoice).
 *   'server'  LNbits: a pay call takes no limit, but the server holds each
 *             payment to its own fee reserve and states it for an invoice
 *             (providers/LNBitsWalletProvider.js getFeeReserveSats). Where
 *             it does not answer, nothing is known and nothing is stated.
 *   'none'    NWC: a pay request has no field for a limit, so the wallet
 *             behind the connection alone decides what a route may cost.
 *             Arkade: its Lightning is out of service (walletCapabilities).
 * @param {string} [walletType] the paying wallet kind
 * @returns {'app'|'server'|'none'|null}
 */


export function feeLimitHolder(walletType) {
  if (walletType === 'spark' || walletType === 'lnd') return FEE_LIMIT_HOLDER.APP
  if (walletType === 'lnbits') return FEE_LIMIT_HOLDER.SERVER
  if (walletType === 'nwc' || walletType === 'arkade') return FEE_LIMIT_HOLDER.NONE
  return null
}

/**
 * How a payment's fee is worded, the same on every screen that states one
 * (the payment review, batch send, a transfer between wallets): a quote as
 * its figure, "Free" only for a fee of zero, "Up to" for a limit the send
 * is held to. A fee nobody knows has no figure: the screen says "Fee
 * calculated when sending." instead (see paymentTotalText).
 * @param {number} feeSats the quote, or with `isLimit` the most it may cost
 * @param {boolean} isLimit
 * @param {(sats: number) => string} format the screen's amount formatter
 * @param {(key: string, params?: object) => string} t vue-i18n translate
 * @returns {string}
 */
export function paymentFeeText(feeSats, isLimit, format, t) {
  if (isLimit) return t('Up to {amount}', { amount: format(feeSats) })
  return feeSats === 0 ? t('Free') : format(feeSats)
}

/**
 * The total under that fee: the sum for a quote, "Up to" the sum for a
 * limit, and "{amount} + fee" in words where the fee is not known (any
 * `feeSats` that is no whole number). A fee that comes later is named,
 * never guessed into the sum.
 * @param {number} amountSats
 * @param {number|null} feeSats
 * @param {boolean} isLimit
 * @param {(sats: number) => string} format
 * @param {(key: string, params?: object) => string} t
 * @param {{ several?: boolean }} [options] several payments, so "fees"
 * @returns {string}
 */
export function paymentTotalText(amountSats, feeSats, isLimit, format, t, { several = false } = {}) {
  if (!Number.isSafeInteger(feeSats)) {
    return t(several ? '{amount} + fees' : '{amount} + fee', { amount: format(amountSats) })
  }
  const total = format(amountSats + feeSats)
  return isLimit ? t('Up to {amount}', { amount: total }) : total
}

/**
 * The fee reserve for the send pipeline: only what is KNOWN to be charged.
 *
 * Spark and Arkade addresses are zero-fee rails, so nothing is held back.
 * Everything else holds back the provider's own fee estimate when there is
 * one. The percentage reserve above is deliberately not used here: it would
 * refuse payments the provider accepts today (a wallet sending almost its
 * whole balance), and the sheet's commit gate reads this same verdict.
 * @param {string} destinationType payment type or address-book addressType
 * @param {number|null} [knownFeeSats] provider estimate, when there is one
 * @returns {number}
 */
export function knownFeeReserveSats(destinationType, knownFeeSats = null) {
  const kind = destinationKind(destinationType)
  if (kind === 'spark' || kind === 'arkade') return 0
  const fee = Number(knownFeeSats)
  return Number.isFinite(fee) && fee > 0 ? Math.ceil(fee) : 0
}

/** A balance is a finite, non-negative number of sats, or unknown (null). */
function normalizeBalance(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  return Math.max(0, Math.floor(raw))
}

/**
 * Rank the wallets for one payment.
 *
 * @param {object} input
 * @param {Array<{id: string, name?: string, type?: string}>} input.wallets
 *   the store's wallets, in their stored order
 * @param {string|null} [input.activeWalletId] listed first and flagged `isActive`
 * @param {Object<string, number>} [input.balances] sats by wallet id; a missing
 *   id means the balance is not known yet
 * @param {Object<string, {connected?: boolean, error?: string|null}>} [input.connectionStates]
 * @param {string} [input.destinationType] payment type or addressType; anything
 *   unrecognized is a Lightning destination (walletCapabilities)
 * @param {number} [input.amountSats] 0/unknown skips the balance check
 * @param {number} [input.feeReserve] sats kept back on top of the amount;
 *   defaults to the shared conservative reserve for this amount
 * @param {string[]} [input.exitingWalletIds] wallets whose emergency exit is
 *   under way: they pay nothing, whatever the destination
 * @returns {Array<{id: string, name: string, type: string, balanceSats: number|null,
 *   isActive: boolean, usable: boolean, reason: string|null, connectionFailed: boolean}>}
 *   `connectionFailed`: the last connection attempt failed. The wallet stays
 *   usable (every send path reconnects on demand); the default pick only
 *   prefers one without that mark.
 *   active wallet first, then the original order
 */
export function listPayingWallets({
  wallets,
  activeWalletId = null,
  balances = {},
  connectionStates = {},
  destinationType = 'lightning',
  amountSats = 0,
  feeReserve,
  exitingWalletIds = [],
} = {}) {
  const amount = Number.isFinite(Number(amountSats)) ? Math.max(0, Math.floor(Number(amountSats))) : 0
  // Only a real number overrides the default (Number.isFinite does not coerce
  // null / undefined / strings into 0).
  const reserve = Number.isFinite(feeReserve) && feeReserve >= 0
    ? Math.ceil(feeReserve)
    : null

  const entries = (Array.isArray(wallets) ? wallets : [])
    .filter((wallet) => wallet && wallet.id)
    .map((wallet) => {
      const type = inferWalletType(wallet)
      const balanceSats = normalizeBalance(balances?.[wallet.id])
      const state = connectionStates?.[wallet.id]

      let reason = null
      if (exitingWalletIds.includes(wallet.id)) {
        reason = PAYING_REASON.EXIT_RUNNING
      } else if (!canWalletPay(type, destinationType)) {
        reason = PAYING_REASON.UNSUPPORTED_DESTINATION
      } else if (!capabilitiesOf({ ...wallet, type }).send) {
        reason = canWalletReceiveLightning({ ...wallet, type })
          ? PAYING_REASON.RECEIVE_ONLY
          : PAYING_REASON.SEND_NOT_ALLOWED
      } else if (amount > 0 && balanceSats !== null && balanceSats < amount + (reserve ?? unquotedFeeLimitSats(amount, type))) {
        reason = PAYING_REASON.INSUFFICIENT_BALANCE
      }

      return {
        id: wallet.id,
        name: wallet.name || '',
        type,
        balanceSats,
        isActive: wallet.id === activeWalletId,
        usable: reason === null,
        reason,
        connectionFailed: Boolean(state && !state.connected && state.error),
      }
    })

  // Stable partition: the active wallet leads, everything else keeps its order.
  return [...entries.filter((w) => w.isActive), ...entries.filter((w) => !w.isActive)]
}

/** `listPayingWallets` over what the wallet store holds right now (its wallets, balances, connections). */
export function payingWalletsInStore(walletStore, amountSats, destinationType = 'lightning') {
  return listPayingWallets({
    wallets: walletStore.wallets || [],
    activeWalletId: walletStore.activeWalletId,
    balances: walletStore.balances || {},
    connectionStates: walletStore.connectionStates || {},
    destinationType,
    amountSats,
    feeReserve: knownFeeReserveSats(destinationType, null),
    exitingWalletIds: walletStore.exitingWalletIds || [],
  })
}

/**
 * The wallet a payment starts with: the active wallet when it can pay, else
 * the first wallet that can, else the active one (so the sheet can still say
 * why nothing works). A wallet whose last connection failed is passed over
 * while another can pay, and taken when none can. Null for an empty list, or
 * when nothing is active and nothing is usable.
 * @param {ReturnType<typeof listPayingWallets>} list
 * @param {{preferredWalletId?: string|null}} [options] An explicit preference
 *   is retained even when unusable; a removed preferred wallet returns null.
 *   Callers must ask for another choice rather than silently replacing it.
 */
export function pickDefaultPayingWallet(list, { preferredWalletId = null } = {}) {
  if (!Array.isArray(list) || list.length === 0) return null
  if (typeof preferredWalletId === 'string' && preferredWalletId) {
    return list.find(wallet => wallet.id === preferredWalletId) || null
  }
  const active = list.find((wallet) => wallet.isActive) || null
  const healthy = (wallet) => wallet?.usable && !wallet.connectionFailed
  if (healthy(active)) return active
  return list.find(healthy) || (active?.usable ? active : null) || list.find((wallet) => wallet.usable) || active
}

/**
 * Short reason shown in the "Pay with" rows, in plain words: the payment
 * screen says "Bitcoin payment", never the rail, so neither does this.
 * @param {string|null} reason one of PAYING_REASON
 * @param {(key: string) => string} t vue-i18n translate
 * @returns {string} '' for a usable wallet
 */
export function payingWalletReasonText(reason, t) {
  switch (reason) {
    case PAYING_REASON.UNSUPPORTED_DESTINATION:
      return t("Can't pay this")
    case PAYING_REASON.INSUFFICIENT_BALANCE:
      return t('Not enough balance')
    case PAYING_REASON.RECEIVE_ONLY:
      return t('Receive only')
    case PAYING_REASON.SEND_NOT_ALLOWED:
      return t("Can't send")
    case PAYING_REASON.EXIT_RUNNING:
      return t('Emergency exit running')
    default:
      return ''
  }
}

/**
 * The sentence for the sheet's warning banner (the existing walletHint slot)
 * when the selected wallet is blocked. A rail problem keeps the shared
 * switch-wallet words every other surface uses; another wallet is only
 * suggested when there is one that can pay.
 * @param {{name?: string, reason: string|null}|null} wallet the list entry
 * @param {string} destinationType payment type or addressType
 * @param {(key: string, params?: object) => string} t vue-i18n translate
 * @param {{ hasAlternative?: boolean }} [options]
 * @returns {string} '' when nothing blocks
 */
export function payingWalletHint(wallet, destinationType, t, { hasAlternative = true } = {}) {
  const name = wallet?.name || t('Wallet')
  switch (wallet?.reason) {
    case PAYING_REASON.UNSUPPORTED_DESTINATION:
      return walletSwitchHint(destinationType, t)
    case PAYING_REASON.INSUFFICIENT_BALANCE:
      return hasAlternative
        ? t('Not enough balance in {wallet}. Choose another wallet or send less.', { wallet: name })
        : t('Not enough balance in {wallet}.', { wallet: name })
    case PAYING_REASON.RECEIVE_ONLY:
      return hasAlternative
        ? t('{wallet} allows this connection to receive only. Choose another wallet, or allow sending in {wallet}.', { wallet: name })
        : t('{wallet} allows this connection to receive only. Allow sending in {wallet}.', { wallet: name })
    case PAYING_REASON.SEND_NOT_ALLOWED:
      return hasAlternative
        ? t('{wallet} does not allow this connection to send. Choose another wallet, or allow sending in {wallet}.', { wallet: name })
        : t('{wallet} does not allow this connection to send. Allow sending in {wallet}.', { wallet: name })
    case PAYING_REASON.EXIT_RUNNING:
      return t('{wallet} cannot send while its emergency exit runs.', { wallet: name })
    default:
      return ''
  }
}

/**
 * Why a payment cannot be made from any of the user's wallets, as one
 * sentence for surfaces without a "Pay with" field (a chat request card).
 * It names a wallet only when exactly one could take this kind of payment,
 * so it never blames the wrong one.
 * @param {ReturnType<typeof listPayingWallets>} list
 * @param {(key: string, params?: object) => string} t vue-i18n translate
 * @returns {string} '' when a wallet can pay
 */
export function payingBlockedText(list, t) {
  const wallets = Array.isArray(list) ? list : []
  if (wallets.length === 0) return t('You have no wallet to pay with.')
  if (pickDefaultPayingWallet(wallets)?.usable) return ''
  const short = wallets.filter((wallet) => wallet.reason === PAYING_REASON.INSUFFICIENT_BALANCE)
  if (short.length === 1) return t('Not enough balance in {wallet}.', { wallet: short[0].name || t('Wallet') })
  if (short.length > 1) return t('Not enough balance in your wallets.')
  return wallets.length === 1
    ? t("{wallet} can't pay this.", { wallet: wallets[0].name || t('Wallet') })
    : t('None of your wallets can pay this.')
}

/**
 * Whether a payment request can be paid now. The screen can open before the
 * saved wallets have loaded (a slow start): until they have, an empty list
 * says nothing about the user's wallets, so nothing is claimed.
 * @param {object} input
 * @param {boolean} input.hydrated the wallet store finished loading, or gave up
 * @param {boolean} input.savedStateLoaded the saved wallets were read
 * @param {ReturnType<typeof listPayingWallets>} input.wallets
 * @param {(key: string, params?: object) => string} t vue-i18n translate
 * @returns {{ loading: boolean, reason: string }} reason '' when a wallet can pay
 */
export function requestPayability({ hydrated, savedStateLoaded, wallets }, t) {
  if (!hydrated) return { loading: true, reason: '' }
  if (!savedStateLoaded) return { loading: false, reason: t('Your wallets could not be loaded. Close and reopen BuhoGO.') }
  return { loading: false, reason: payingBlockedText(wallets, t) }
}
