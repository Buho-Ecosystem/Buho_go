/**
 * How a number is written in the app: the one owner.
 *
 * Every figure follows the phone's region (the device's own number format):
 * its decimal mark, its grouping, where it puts a currency symbol and how it
 * writes a percentage. Not the app's language (that is for words), not the
 * currency, not where the phone is. No other file formats a figure for the
 * screen; __tests__/numberFormatOwner.spec.js holds the source to that.
 *
 * `locale` on these functions is for tests only. Left out, it is the device.
 */
import { FIAT_SYMBOLS } from './fiatCurrencies.js'

// Between a figure and its sign or unit: the two never part at a line end.
// Written as an escape so an editor cannot flatten it into a plain space.
const NBSP = '\u00a0';

/**
 * Text with formatted amounts in it, for leaving the app (shared, copied,
 * exported): with plain spaces. The non-breaking space is for a screen.
 * @param {string} text
 * @returns {string}
 */
export function plainSpaces(text) {
  return String(text ?? '').replace(/[\u00a0\u202f]/g, ' ');
}

/**
 * The digits of a whole-number Bitcoin amount ("₿ 2,408", "2,408 sats"):
 * grouped as the device does, and never with a decimal part. Amounts are
 * whole before they are shown: a request that names a fraction is rounded
 * up where it is decoded (utils/lightningInvoice.js).
 */
const wholeDigits = (amount) => formatNumber(amount)

/** The decimal mark the phone writes: "," on a German one, "." on a US one. */
export function decimalMark(locale) {
  try { return new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === 'decimal')?.value || '.' } catch { return '.' }
}

/**
 * A plain number: grouped, with exactly `digits` decimals, or with up to
 * `maxDigits` when that is given instead. `compact` writes "12K"; `latin`
 * keeps the digits 0-9 in a region that has its own.
 * A BigInt keeps every digit.
 */
export function formatNumber(value, { digits = 0, maxDigits, compact = false, latin = false, locale } = {}) {
  const options = maxDigits === undefined
    ? { minimumFractionDigits: digits, maximumFractionDigits: digits }
    : { minimumFractionDigits: 0, maximumFractionDigits: maxDigits }
  if (compact) options.notation = 'compact'
  // The digits 0-9, whatever the region's own are: for a figure that is typed.
  if (latin) options.numberingSystem = 'latn'
  const number = typeof value === 'bigint' ? value : Number(value) || 0
  try { return new Intl.NumberFormat(locale, options).format(number) } catch { return String(number) }
}

/** A percentage with its sign where the region puts it: "5 %" or "5%". */
export function formatPercent(percent, { locale } = {}) {
  const share = (Number(percent) || 0) / 100
  try { return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(share) } catch { return `${Number(percent) || 0}%` }
}

/**
 * Format satoshi amount according to user preference
 * @param {number} amount - Amount in satoshis
 * @param {boolean} useBip177 - Use BIP-177 format (₿) vs legacy (sats)
 * @param {object} options - Additional formatting options
 * @returns {string} Formatted amount string
 */
export function formatSatoshis(amount, useBip177 = true, options = {}) {
  const {
    showSign = false,        // Add +/- prefix
    isPositive = true,       // For sign determination
    useLocaleString = true   // Use thousand separators
  } = options

  const absAmount = Math.abs(amount)
  const formattedNumber = useLocaleString
    ? wholeDigits(absAmount)
    : absAmount.toString()

  if (useBip177) {
    // BIP-177: ₿ 1,234 (with space for consistency and readability)
    const sign = showSign ? (isPositive ? '+' : '-') : ''
    return '₿' + NBSP + sign + formattedNumber
  } else {
    // Legacy: 1,234 sats (space before sats)
    const prefix = showSign ? (isPositive ? '+' : '-') : ''
    return prefix + formattedNumber + NBSP + 'sats'
  }
}

/**
 * Format satoshis with sign indicator
 * @param {number} amount - Amount in satoshis
 * @param {boolean} useBip177 - Use BIP-177 format (₿) vs legacy (sats)
 * @returns {string} Formatted amount with sign
 */
export function formatSatoshisWithSign(amount, useBip177 = true) {
  return formatSatoshis(amount, useBip177, {
    showSign: true,
    isPositive: amount >= 0
  })
}

/**
 * Format for display in main balance (larger text)
 * @param {number} amount - Amount in satoshis
 * @param {boolean} useBip177 - Use BIP-177 format (₿) vs legacy (sats)
 * @returns {string} Formatted balance
 */
export function formatMainBalance(amount, useBip177 = true) {
  return formatSatoshis(amount, useBip177, { useLocaleString: true })
}

/**
 * Format amount with proper spacing for display
 * @param {number} amount - Amount in satoshis
 * @param {boolean} useBip177 - Use BIP-177 format (₿) vs legacy (sats)
 * @returns {string} Formatted amount
 */
export function formatAmount(amount, useBip177 = true) {
  const absAmount = Math.abs(amount)
  const formattedNumber = wholeDigits(absAmount)

  if (useBip177) {
    // BIP-177: ₿ 1,234 (with space for consistency and readability)
    return '₿' + NBSP + formattedNumber
  } else {
    // Legacy: 1,234 sats (space before sats)
    return formattedNumber + NBSP + 'sats'
  }
}

/** An amount whose last digits are not settled yet, to the nearest hundred. The words around it say "about". */
export function formatRoundAmount(amount, useBip177 = true) {
  return formatAmount(Math.round(amount / 100) * 100, useBip177)
}

/**
 * Format amount with sign prefix (for transactions)
 * @param {number} amount - Amount in satoshis
 * @param {boolean} useBip177 - Use BIP-177 format (₿) vs legacy (sats)
 * @param {string} sign - Sign prefix (+ or -)
 * @returns {string} Formatted amount with sign
 */
export function formatAmountWithPrefix(amount, useBip177 = true, sign = '') {
  const absAmount = Math.abs(amount)
  const formattedNumber = wholeDigits(absAmount)

  if (useBip177) {
    // BIP-177: ₿ +1,234 or ₿ -1,234
    return '₿' + NBSP + sign + formattedNumber
  } else {
    // Legacy: +1,234 sats or -1,234 sats
    return sign + formattedNumber + NBSP + 'sats'
  }
}

/**
 * The digits a fiat currency is written with (2 for EUR, 0 for JPY).
 * @param {string} code - ISO 4217 code
 * @returns {number}
 */
export function fiatDecimals(code) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code || 'USD' }).resolvedOptions().maximumFractionDigits
  } catch {
    return 2
  }
}

/**
 * One payment amount as number and unit, in the device's number format: the
 * same source the balance, the paid screen, the receipt and History use.
 *
 * The denomination says what the amount is shown in:
 *   { kind: 'sats', bip177 }                     whole Bitcoin units (₿ or sats)
 *   { kind: 'btc' }                              BTC with all eight digits
 *   { kind: 'fiat', code, rate, decimals }       rate = currency per BTC
 *   { kind: 'local', code, multiplier, decimals } multiplier = millisats per unit
 * A converted amount is marked `approximate`.
 *
 * @param {number} sats
 * @param {object} [denomination]
 * @param {object} [options]
 * @param {string} [options.locale] - Only for tests; the device's when omitted.
 * @returns {{ number: string, unit: string, approximate?: boolean }}
 */
export function paymentAmountParts(sats, denomination = {}, { locale } = {}) {
  const { kind = 'sats', code, rate, multiplier, decimals = 0, bip177 = true } = denomination
  const number = (value, digits = 0) => formatNumber(value, { digits, locale })
  // A converted amount below the last shown digit never pretends to be zero.
  const small = (value, digits) => value > 0 && value < 10 ** -digits ? `<${NBSP}${number(10 ** -digits, digits)}` : number(value, digits)
  if (kind === 'btc') {
    // Keep all eight satoshi digits exact, including the largest supported
    // integer. Dividing a Number first can round its final satoshi away.
    if (!Number.isSafeInteger(sats)) return { number: new Intl.NumberFormat(locale, { minimumFractionDigits: 8 }).format(NaN), unit: 'BTC' }
    const exact = BigInt(sats)
    const decimal = decimalMark(locale)
    const fraction = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: 8, maximumFractionDigits: 0 }).format(exact % 100000000n)
    return { number: `${number(exact / 100000000n)}${decimal}${fraction}`, unit: 'BTC' }
  }
  if (kind === 'local' && multiplier > 0) return { number: small(sats * 1000 / multiplier, decimals), unit: code, approximate: true }
  if (kind === 'fiat' && rate > 0) return { number: small(sats * rate / 100000000, decimals), unit: code, approximate: true }
  return { number: number(sats), unit: bip177 ? '₿' : 'sats' }
}

/**
 * A payment amount on one line: "₿ 2,407", "2,407 sats", "0.00002407 BTC" or
 * "≈ $1.87". An amount in a currency carries its sign as every fiat figure
 * does. Number and unit never break apart at a line end.
 */
export function formatPaymentAmount(sats, denomination, options) {
  const { number, unit, approximate } = paymentAmountParts(sats, denomination, options)
  if (approximate) {
    // "< 0.01" keeps its "less than" in front of the sign: "< $0.01".
    const less = number.startsWith('<')
    const written = withFiatSign(less ? number.slice(2) : number, unit, options)
    return less ? `<${NBSP}${written}` : approximately(written)
  }
  return unit === '₿' ? `₿${NBSP}${number}` : `${number}${NBSP}${unit}`
}

/**
 * A converted figure marked as one: "≈ $1.87". A figure that already says
 * "less than" ("< $0.01") stays as it is: it is plainly not exact, and two
 * signs never stand in a row. Every line that shows a conversion marks it
 * here. `mark` is for the lines that say it as a word ("about").
 */
export function approximately(text, mark = '≈') {
  if (!text) return ''
  return String(text).startsWith('<') ? text : `${mark}${NBSP}${text}`
}

// The currency's sign as the app writes it ("KSh", not the platform's
// "KES"); a currency the app has no sign for keeps the platform's.
const signOf = (code, platform) => (FIAT_SYMBOLS[code] || platform || code).trim()

const affixCache = new Map()

/**
 * What stands before and after a fiat figure on this phone, the currency's
 * sign with its spacing: { before: '$', after: '' } on a US phone,
 * { before: '', after: ' €' } on a German one. A typed amount is wrapped in
 * these (`withFiatSign`), so a field reads like every other amount.
 */
export function fiatAffixes(code, { locale } = {}) {
  const currency = String(code || 'USD').toUpperCase()
  const key = `${locale}|${currency}`
  if (affixCache.has(key)) return affixCache.get(key)
  let affixes
  try {
    const parts = new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(1)
    const first = parts.findIndex(part => part.type === 'integer')
    const text = list => list.map(part => (part.type === 'currency' ? signOf(currency, part.value) : part.type === 'literal' ? part.value : '')).join('')
    affixes = { before: text(parts.slice(0, first)), after: text(parts.slice(first + 1).filter(part => part.type === 'currency' || part.type === 'literal')) }
  } catch {
    affixes = { before: '', after: `${NBSP}${signOf(currency)}` }
  }
  affixCache.set(key, affixes)
  return affixes
}

/** A figure that is already written ("27,2" while typing) with its currency's sign around it. */
export function withFiatSign(number, code, options) {
  const { before, after } = fiatAffixes(code, options)
  return `${before}${number}${after}`
}

/**
 * A fiat value as this phone writes money: "27,20 €" on a German phone,
 * "$27.20" on a US one, "CHF 1’234.50" on a Swiss one. The wallet, the till,
 * the shop and Auto-Transfer all write their amounts here.
 *
 * A value above zero but below the currency's smallest unit is written as
 * "< $0.01" ("< ¥1" without decimals): it never reads as nothing. A known zero
 * stays "$0.00". `digits` overrides the currency's own decimals (the till
 * keeps two). For display only; exports keep their exact figures.
 */
export function formatFiatAmount(value, code, { digits, locale } = {}) {
  const currency = String(code || 'USD').toUpperCase()
  const amount = Number(value) || 0
  const places = digits ?? fiatDecimals(currency)
  const smallest = 10 ** -places
  const tiny = amount > 0 && amount < smallest
  const written = withFiatSign(formatNumber(tiny ? smallest : Math.abs(amount), { digits: places, locale }), currency, { locale })
  return `${tiny ? `<${NBSP}` : amount < 0 ? '-' : ''}${written}`
}
