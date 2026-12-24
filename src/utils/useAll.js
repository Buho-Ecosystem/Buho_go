/**
 * "Use all": the amount that sends what a wallet holds, for a payment whose
 * amount is free. One rule for every kind of wallet and destination.
 *
 * A fee belongs to a quote, and a quote to an amount, so nothing is assumed.
 * What each wallet can stand by decides how the amount is found (measured on
 * regtest with the pinned Spark SDK, 2026-11-30, or read in the wallets'
 * own code):
 *
 *   all       A Spark address from a Spark wallet, and an Arkade address
 *             from an Arkade wallet, cost nothing (the send pipeline holds
 *             nothing back for them either, payingWallets
 *             .knownFeeReserveSats): the whole balance goes.
 *   quote     The wallet quotes a fee for an amount (a Spark wallet for an
 *             invoice without an amount, an Arkade wallet for a Bitcoin
 *             address). Everything is quoted, its fee taken off, and the
 *             result quoted again: it stands only if that fits the balance.
 *   reserve   An LNbits server holds each payment to its own fee reserve and
 *             states it for an invoice: the amount is fitted to it.
 *   keep      No fee can be known before the slide, so the app keeps back
 *             its conservative fee allowance (payingWallets.feeReserveSats:
 *             1 %, at least 10 sats) and sends the rest. For a Spark wallet
 *             paying an address or a link that allowance is a limit the
 *             wallet refuses to pass, and the review says "Up to". A
 *             connected wallet decides its own fee: there the allowance is
 *             room left for it, not a promise. Should the wallet want more,
 *             it refuses, and nothing is sent.
 *   off       Nothing is there to send. The button stays, greyed out.
 *   none      No "Use all" here: the request sets the amount, or the
 *             destination brings its own (a Bitcoin address from a Spark
 *             wallet, components/OnchainFeePanel.vue).
 *
 * The recipient's own maximum caps the amount (capToRecipient).
 *
 * Pure: no stores, no wallets, no i18n.
 */
import { supportsWalletType } from './walletKinds.js'
import { feeReserveSats } from './payingWallets.js'
import { AMOUNTLESS_INVOICE, isPaidOnchain } from './walletCapabilities.js'

export const USE_ALL = Object.freeze({ ALL: 'all', QUOTE: 'quote', RESERVE: 'reserve', KEEP: 'keep', OFF: 'off', NONE: 'none' })

const ADDRESS_OR_LINK = ['lightning_address', 'lnurl', 'lnurl_pay']

/**
 * How "Use all" finds its amount for this payment.
 *
 * @param {object} payment
 * @param {string} payment.walletType 'spark' | 'lnbits' | 'nwc' | 'arkade'
 * @param {string} payment.destinationType the send page's own name for the destination
 * @param {string} payment.amountMode 'free' | 'range' | 'fixed'
 * @param {number|null} payment.balanceSats the paying wallet's balance; null while unknown
 * @returns {string} one of USE_ALL
 */
export function useAllPlan({ walletType, destinationType, amountMode, balanceSats }) {
  if (!supportsWalletType(walletType)) return USE_ALL.NONE
  if (amountMode === 'fixed' || (walletType === 'spark' && isPaidOnchain(destinationType))) return USE_ALL.NONE
  if (!Number.isSafeInteger(balanceSats) || balanceSats <= 0) return USE_ALL.OFF
  if ((walletType === 'spark' && destinationType === 'spark') || (walletType === 'arkade' && destinationType === 'arkade')) return USE_ALL.ALL
  if (walletType === 'spark' && destinationType === AMOUNTLESS_INVOICE) return USE_ALL.QUOTE
  if (walletType === 'arkade' && destinationType === 'bitcoin') return USE_ALL.QUOTE
  if (walletType === 'lnbits' && ADDRESS_OR_LINK.includes(destinationType)) return USE_ALL.RESERVE
  return USE_ALL.KEEP
}

/**
 * The amount whose quoted fee comes to the balance. Everything is quoted,
 * its fee taken off, and what is left quoted again. It stands only when that
 * second quote, a real one, fits the balance.
 *
 * @param {number} balanceSats
 * @param {(amountSats: number) => Promise<{ feeSats: number, isEstimate?: boolean }|null>} feeFor
 * @returns {Promise<{ amountSats: number }|null>} 0 when the fee takes
 *   everything; null when the wallet stands by no quote
 */
export async function useAllByQuote(balanceSats, feeFor) {
  const usable = (quote) => quote && !quote.isEstimate && Number.isSafeInteger(quote.feeSats) && quote.feeSats >= 0
  const everything = await feeFor(balanceSats)
  if (!usable(everything)) return null
  const amountSats = balanceSats - everything.feeSats
  if (amountSats <= 0) return { amountSats: 0 }
  const quote = await feeFor(amountSats)
  if (!usable(quote) || amountSats + quote.feeSats > balanceSats) return null
  return { amountSats }
}

/** The most that leaves the app's own fee allowance inside the balance: the largest amount with amount + allowance <= balance. */
export function useAllKeepingAllowance(balanceSats, reserve = feeReserveSats) {
  if (!Number.isSafeInteger(balanceSats) || balanceSats <= 0) return 0
  let low = 0
  let high = balanceSats
  while (low < high) {
    const candidate = low + Math.ceil((high - low) / 2)
    if (candidate + reserve(candidate) <= balanceSats) low = candidate
    else high = candidate - 1
  }
  return low
}

/** Never more than the recipient takes: `recipientMaxSats` of 0 means it names no maximum. */
export function capToRecipient(amountSats, recipientMaxSats = 0) {
  return recipientMaxSats > 0 ? Math.min(amountSats, recipientMaxSats) : amountSats
}
