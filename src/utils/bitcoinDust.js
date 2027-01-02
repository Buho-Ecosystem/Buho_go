/**
 * The smallest amount a Bitcoin address can be sent, in sats: its dust
 * limit. Below it the network does not relay the payment, so a wallet
 * refuses to make it.
 *
 * The limit follows from the kind of address. The figures are the ones the
 * Spark wallet itself refuses below, measured against the pinned SDK on
 * regtest for every kind (2026-11-30):
 *
 *   294   bc1q… with a key hash          (P2WPKH)
 *   330   bc1q… with a script hash       (P2WSH)
 *   330   bc1p…                          (Taproot)
 *   540   3… / 2…                        (P2SH)
 *   546   1… / m… / n…                   (P2PKH)
 *   330   sp1…                           (silent payment: it arrives at a
 *                                         new Taproot address; 2026-12-24)
 *
 * This is only what the screens go by: the amount field's minimum, and
 * which speeds still leave enough when everything is sent. The wallet checks
 * every payment itself. An address this cannot read gets the largest limit,
 * so nothing is ever offered that the wallet would then refuse.
 *
 * Pure: no wallet, no network.
 */
import { isSilentPaymentAddress } from './silentPayment.js'

/** The largest limit: what an address that cannot be read is held to. */
export const LARGEST_DUST_LIMIT_SATS = 546

const BECH32_CHARS = '[02-9ac-hj-np-z]'
const SEGWIT = new RegExp(`^(?:bc|tb|bcrt)1(${BECH32_CHARS})(${BECH32_CHARS}+)$`)
const CHECKSUM_CHARS = 6
// A witness program in the address: 5 bits a character. 20 bytes are 32, 32 bytes are 52.
const KEY_HASH_CHARS = 32
const SCRIPT_OR_KEY_CHARS = 52

/**
 * @param {string} address a bare Bitcoin address (no bitcoin: link)
 * @returns {number} sats
 */
export function bitcoinDustLimit(address) {
  const value = String(address || '').trim()
  const segwit = SEGWIT.exec(value.toLowerCase())
  if (segwit) {
    const [, version, rest] = segwit
    const programChars = rest.length - CHECKSUM_CHARS
    // Version 0 ("q"): a 20-byte key hash or a 32-byte script hash.
    if (version === 'q' && programChars === KEY_HASH_CHARS) return 294
    if (version === 'q' && programChars === SCRIPT_OR_KEY_CHARS) return 330
    // Version 1 ("p") with a 32-byte key: Taproot.
    if (version === 'p' && programChars === SCRIPT_OR_KEY_CHARS) return 330
    return LARGEST_DUST_LIMIT_SATS
  }
  if (isSilentPaymentAddress(value)) return 330
  // Base58, pay to a script hash: 3… on mainnet, 2… on the test networks.
  if (/^[23][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(value)) return 540
  return LARGEST_DUST_LIMIT_SATS
}

/**
 * The speeds that still leave the address enough when the whole balance is
 * sent and the fee comes out of it, fastest first.
 *
 * @param {number} balanceSats
 * @param {Record<string, { totalFee: number }>} quote one fee per speed
 * @param {number} dustLimitSats
 * @param {string[]} [speeds] fastest first
 * @returns {string[]}
 */
export function speedsLeavingEnough(balanceSats, quote, dustLimitSats, speeds = ['fast', 'medium', 'slow']) {
  return speeds.filter((speed) => {
    const fee = Number(quote?.[speed]?.totalFee)
    return Number.isFinite(fee) && balanceSats - fee >= dustLimitSats
  })
}
