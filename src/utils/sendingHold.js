/**
 * Why a wallet must not send right now, asked at the one point a payment is
 * handed to the wallet's engine. So every path that pays (Send, batch send,
 * Auto-Transfer, chat, the till, a purchase) is held by the same rule, and
 * none of them has to remember it.
 *
 * Today there is one reason: the wallet's emergency exit is running. The
 * exit publishes this wallet's claim to its money on-chain; a payment made
 * meanwhile would hand that same money to someone else.
 *
 * Free of stores and Vue: the exit ledger attaches itself (stores/
 * emergencyExit.js), so wallet code only imports this.
 */
import { isActive } from './exitLedger.js'

/** The error code of a payment refused because the wallet's exit runs. Nothing left the wallet. */
export const EXIT_RUNNING = 'EXIT_RUNNING'

let exitFor = () => null

/** @param {(walletId: string) => object|null} lookup - the wallet's exit record, or null */
export function attachExitLedger(lookup) {
  exitFor = lookup
}

/** Whether `walletId` has an emergency exit under way. */
export function exitRunningFor(walletId) {
  return isActive(exitFor(walletId))
}

/**
 * Throws when `walletId` must not send. A plain refusal, made before
 * anything is handed over: never an unknown outcome.
 */
export function assertMaySend(walletId) {
  if (exitRunningFor(walletId)) {
    throw Object.assign(new Error("Sending is off while this wallet's emergency exit runs."), { code: EXIT_RUNNING })
  }
}
