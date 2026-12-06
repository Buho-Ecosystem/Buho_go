/**
 * The till's tip screen as rules (utils/kioskTips.js), with the round-up
 * targets (utils/roundUp.js) and the sale they end in (utils/kioskMerchant.js).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_TIP_PERCENTS, keyOwnTotal, ownTotalState, readOwnTotal, tipOf, tipOffer, tipPercents } from '../kioskTips.js'
import { roundUpTargets } from '../roundUp.js'
import { buildSaleSnapshot, kioskSatsForExtra } from '../kioskMerchant.js'

test('a bill of 18.40: percentages of the bill, and three round-up targets a customer would name', () => {
  const offer = tipOffer({ billUnits: 1840, fiat: true, percents: [], roundUp: true })
  assert.deepEqual(offer.percents, [{ percent: 5, tip: 92 }, { percent: 10, tip: 184 }, { percent: 15, tip: 276 }, { percent: 20, tip: 368 }])
  assert.deepEqual(offer.targets, [1900, 2000, 2500])
  assert.deepEqual(tipOffer({ billUnits: 1840, fiat: true, percents: [10], roundUp: false }).targets, [], 'round-up off')
  assert.deepEqual(tipOffer({ billUnits: 0, fiat: true }), { percents: [], targets: [] })
  // The merchant's own percentages stay, cleaned.
  assert.deepEqual(tipPercents([7, '12', 0, 150, 7, 'x']), [7, 12])
  assert.deepEqual(tipPercents([0, null]), [...DEFAULT_TIP_PERCENTS])
})

test('the round-up targets widen with the bill and are always above it', () => {
  assert.deepEqual(roundUpTargets(420, 100), [450, 500, 550])
  assert.deepEqual(roundUpTargets(2000, 100), [2500, 3000, 4000], 'a round bill still has somewhere to go')
  assert.deepEqual(roundUpTargets(12000, 100), [13000, 15000, 20000])
  assert.deepEqual(roundUpTargets(96000, 100), [97500, 100000, 110000])
  // A bill keyed in Bitcoin: 1000 sats stand in for the whole unit.
  assert.deepEqual(roundUpTargets(24_533, 1000), [25_000, 30_000, 40_000])
  for (const bill of [1, 49, 499, 500, 1999, 2000, 9999, 10_000, 24_999, 25_000, 1_234_567]) {
    const targets = roundUpTargets(bill, 100)
    assert.ok(targets[0] > bill && targets[1] > targets[0] && targets[2] > targets[1], `ascending above ${bill}`)
  }
  assert.deepEqual(roundUpTargets(0, 100), [])
})

test('one tip at a time: a percentage, a round-up target and an own total replace each other', () => {
  const bill = { billUnits: 1840, targets: [1900, 2000, 2500] }
  assert.equal(tipOf({ type: 'none' }, bill), 0)
  assert.equal(tipOf({ type: 'percent', percent: 10 }, bill), 184)
  assert.equal(tipOf({ type: 'roundup', index: 1 }, bill), 160)
  assert.equal(tipOf({ type: 'own', total: 2200 }, bill), 360)
  assert.equal(tipOf({ type: 'own', total: 1000 }, bill), 0, 'an own total can only add to the bill')
  assert.equal(tipOf({ type: 'roundup', index: 9 }, bill), 0)
})

test('an own total is keyed on the till\'s own keys and read strictly', () => {
  const keyed = (keys, fiat = true) => keys.reduce((entry, key) => keyOwnTotal(entry, key, fiat), '')
  assert.equal(keyed(['2', '2']), '22')
  assert.equal(keyed(['2', '2', '.', '5', '0', '9']), '22.50', 'two digits after the mark, no more')
  assert.equal(keyed(['.', '5']), '0.5')
  assert.equal(keyed(['0', '7']), '7')
  assert.equal(keyed(['2', '.', '.']), '2.')
  assert.equal(keyed(['2', '2', 'del']), '2')
  assert.equal(keyed(['1', '2', '.'], false), '12', 'a Bitcoin bill has whole sats only')
  assert.equal(keyed(Array(12).fill('9')), '99999999', 'eight digits: a slip cannot key a fortune')
  assert.equal(keyOwnTotal('5', 'x', true), '5')

  assert.equal(readOwnTotal('22', true), 2200)
  assert.equal(readOwnTotal('22.5', true), 2250)
  assert.equal(readOwnTotal('22.', true), 2200)
  assert.equal(readOwnTotal('24533', false), 24_533)
  for (const unreadable of ['', '1e3', '-5', '22,50', '1.234', '12.5.1', 'abc']) assert.equal(readOwnTotal(unreadable, true), 0, unreadable)
  assert.equal(readOwnTotal('12.5', false), 0)

  // It has to be more than the bill; a tip above the bill itself is asked about, never refused.
  assert.deepEqual(ownTotalState(2200, 1840), { valid: true, tip: 360, unusual: false })
  assert.deepEqual(ownTotalState(1840, 1840), { valid: false, tip: 0, unusual: false })
  assert.deepEqual(ownTotalState(1000, 1840), { valid: false, tip: 0, unusual: false })
  assert.equal(ownTotalState(220_000, 1840).unusual, true, '2200 keyed for 22.00')
  assert.equal(ownTotalState(3680, 1840).unusual, false, 'a tip of exactly the bill is generous, not a slip')
})

test('a fiat tip is charged so that the sale shows it to the cent it was offered at', () => {
  const fiat = (minor) => ({ id: 'bill', name: 'Bill', unit: 'fiat', priceMinor: minor, currency: 'EUR', qty: 1 })
  for (const rate of [23_456, 61_000, 75_000, 98_765.43, 120_000]) {
    for (const [bill, tip] of [[1840, 184], [1840, 60], [1840, 360], [420, 30], [9995, 5], [100_000, 2500]]) {
      const tipSats = kioskSatsForExtra(tip, rate)
      const sale = buildSaleSnapshot({ items: [fiat(bill)], currency: 'EUR', rate, walletId: 'till', tipSats })
      assert.equal(sale.tipMinor, tip, `tip ${tip} at ${rate}`)
      assert.equal(sale.totalMinor, bill + tip, `total ${bill + tip} at ${rate}`)
      assert.equal(sale.totalSats, sale.baseSats + tipSats)
    }
  }
  assert.equal(kioskSatsForExtra(0, 75_000), 0)
  assert.equal(kioskSatsForExtra(184, 0), 0, 'no price, nothing to charge it as')
  // With a discount first: the tip counts from what is left, and the total still shows to the cent.
  const discounted = buildSaleSnapshot({ items: [fiat(2000)], currency: 'EUR', rate: 75_000, walletId: 'till', discount: { kind: 'percent', percent: 5 } })
  assert.equal(discounted.totalMinor, 1900)
  const offer = tipOffer({ billUnits: discounted.totalMinor, fiat: true, percents: [10], roundUp: true })
  assert.deepEqual([offer.percents[0].tip, offer.targets], [190, [2000, 2500, 3000]])
  const paid = buildSaleSnapshot({ items: [fiat(2000)], currency: 'EUR', rate: 75_000, walletId: 'till', discount: { kind: 'percent', percent: 5 }, roundUpSats: kioskSatsForExtra(100, 75_000) })
  assert.deepEqual([paid.subtotalMinor, paid.discountMinor, paid.roundUpMinor, paid.totalMinor], [2000, 100, 100, 2000])
})
