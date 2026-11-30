import assert from 'node:assert/strict'
import { test } from 'node:test'
import { approximately, decimalMark, fiatAffixes, fiatDecimals, formatFiatAmount, formatNumber, formatPaymentAmount, formatPercent, paymentAmountParts, withFiatSign } from '../amountFormatting.js'

const NBSP = ' '

test('whole Bitcoin units group by locale and keep number and unit on one line', () => {
  assert.equal(formatPaymentAmount(2407, { kind: 'sats', bip177: true }, { locale: 'en-US' }), `₿${NBSP}2,407`)
  assert.equal(formatPaymentAmount(2407, { kind: 'sats', bip177: true }, { locale: 'de' }), `₿${NBSP}2.407`)
  assert.equal(formatPaymentAmount(2407, { kind: 'sats', bip177: false }, { locale: 'en-US' }), `2,407${NBSP}sats`)
  assert.equal(formatPaymentAmount(7, { kind: 'sats' }, { locale: 'de' }), `₿${NBSP}7`)
  assert.deepEqual(paymentAmountParts(2400, { kind: 'sats', bip177: true }, { locale: 'en-US' }), { number: '2,400', unit: '₿' })
})

test('BTC keeps every satoshi across the safe integer range', () => {
  for (const [locale, maximum, small] of [
    ['en-US', '90,071,992.54740991', '0.00000029'],
    ['de', '90.071.992,54740991', '0,00000029'],
    ['es', '90.071.992,54740991', '0,00000029'],
  ]) {
    assert.equal(paymentAmountParts(Number.MAX_SAFE_INTEGER, { kind: 'btc' }, { locale }).number, maximum, locale)
    assert.equal(formatPaymentAmount(29, { kind: 'btc' }, { locale }), `${small}${NBSP}BTC`, locale)
  }
})

test('converted amounts are marked approximate and never round a real fee to zero', () => {
  const usd = { kind: 'fiat', code: 'USD', rate: 85000, decimals: 2 }
  assert.equal(formatPaymentAmount(2400, usd, { locale: 'en-US' }), `≈${NBSP}2.04${NBSP}USD`)
  assert.equal(formatPaymentAmount(2400, usd, { locale: 'de' }), `≈${NBSP}2,04${NBSP}USD`)
  assert.equal(formatPaymentAmount(1, usd, { locale: 'en-US' }), `<${NBSP}0.01${NBSP}USD`)
  const kes = { kind: 'local', code: 'KES', multiplier: 1000, decimals: 2 }
  assert.equal(formatPaymentAmount(10, kes, { locale: 'en-US' }), `≈${NBSP}10.00${NBSP}KES`)
  // A rate that is not there falls back to Bitcoin, never to a made-up figure.
  assert.equal(formatPaymentAmount(10, { kind: 'fiat', code: 'USD', rate: 0, bip177: true }, { locale: 'en-US' }), `₿${NBSP}10`)
})

// One line per phone: Germany, Switzerland, Ireland and the US write the same
// euro amount four ways, and each phone gets its own.
test('a fiat amount is written as the phone\'s region writes money', () => {
  const written = (locale, value = 1234.5, code = 'EUR') => formatFiatAmount(value, code, { locale }).replace(/[  ]/g, ' ')
  assert.equal(written('de-DE'), '1.234,50 €')
  // The Swiss group mark is an apostrophe; which one depends on the platform's data.
  assert.equal(written('de-CH').replace('’', "'"), "€ 1'234.50")
  assert.equal(written('en-IE'), '€1,234.50')
  assert.equal(written('en-US'), '€1,234.50')
  assert.equal(written('en-US', 1234.5, 'USD'), '$1,234.50')
  assert.equal(written('de-DE', 1234.5, 'USD'), '1.234,50 $')
  // The app's own sign for a currency, where the region puts it; a currency's own decimals.
  assert.equal(written('en-US', 250, 'KES'), 'KSh 250.00')
  assert.equal(written('de-DE', 250, 'KES'), '250,00 KSh')
  assert.equal(written('en-US', 187, 'JPY'), '¥187')
  assert.equal(written('en-US', 5, 'chf'), 'CHF 5.00', 'a lower-case code is the same currency')
  // The till keeps two decimals for every currency.
  assert.equal(written('en-US', 1.25, 'JPY'), '¥1')
  assert.equal(formatFiatAmount(1.25, 'JPY', { digits: 2, locale: 'en-US' }), '¥1.25')
  assert.equal(fiatDecimals('JPY'), 0)
  assert.equal(fiatDecimals('EUR'), 2)
})

test('a typed amount carries the sign on the same side, and a percentage follows the region too', () => {
  assert.deepEqual(fiatAffixes('EUR', { locale: 'en-US' }), { before: '€', after: '' })
  assert.deepEqual(fiatAffixes('EUR', { locale: 'de-DE' }), { before: '', after: `${NBSP}€` })
  assert.equal(withFiatSign('27,2', 'EUR', { locale: 'de-DE' }), `27,2${NBSP}€`)
  assert.equal(withFiatSign('27.2', 'USD', { locale: 'en-US' }), '$27.2')
  assert.equal(formatPercent(5, { locale: 'de-DE' }), `5${NBSP}%`)
  assert.equal(formatPercent(5, { locale: 'en-US' }), '5%')
  assert.equal(formatPercent(7.5, { locale: 'de-DE' }), `7,5${NBSP}%`)
  assert.equal(decimalMark('de-DE'), ',')
  assert.equal(decimalMark('en-US'), '.')
  assert.equal(formatNumber(1234567, { locale: 'de-DE' }), '1.234.567')
  assert.equal(formatNumber(2.5, { maxDigits: 1, locale: 'de-DE' }), '2,5')
  assert.equal(formatNumber(0, { digits: 2, locale: 'de-DE' }), '0,00')
})

test('a tiny fiat value says "less than the smallest unit", never zero', () => {
  // ₿3 at a rate of 80,000 is a quarter of a cent.
  assert.equal(formatFiatAmount(3 * 80000 / 100000000, 'EUR', { locale: 'en-US' }), `<${NBSP}€0.01`)
  assert.equal(formatFiatAmount(0.004, 'EUR', { locale: 'de' }), `<${NBSP}0,01${NBSP}€`)
  // A currency without decimals: below one whole unit.
  assert.equal(formatFiatAmount(0.4, 'JPY', { locale: 'en-US' }), `<${NBSP}¥1`)
  // A known zero stays zero, and the smallest unit itself is written as it is.
  assert.equal(formatFiatAmount(0, 'EUR', { locale: 'en-US' }), '€0.00')
  assert.equal(formatFiatAmount(0.01, 'EUR', { locale: 'en-US' }), '€0.01')
  // On a conversion line "<" stands in for "≈": the two never stack.
  assert.equal(approximately('€1.87'), `≈${NBSP}€1.87`)
  assert.equal(approximately(`<${NBSP}€0.01`), `<${NBSP}€0.01`)
  assert.equal(approximately(`<${NBSP}€0.01`, 'about'), `<${NBSP}€0.01`)
  assert.equal(approximately(''), '', 'no rate, no line')
})
