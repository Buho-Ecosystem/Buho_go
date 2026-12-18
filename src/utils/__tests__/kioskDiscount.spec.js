/** A discount on a single product: when it runs and what the product then costs (utils/kioskDiscount.js). */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discountDraftOf, readDiscountDraft, withProductDiscounts, discountOffPrice, discountRunsAt, normalizeDiscountWhen, normalizeScheduledDiscount, discountAt, productPriceAt } from '../kioskDiscount.js'
import { normalizeKioskProduct } from '../kioskMerchant.js'

const at = (time) => new Date(`2026-11-30T${time}:00`)

test('a discount runs until switched off, up to a moment, or every day between two times', () => {
  assert.equal(discountRunsAt(null, at('12:00')), true)
  const until = { kind: 'until', until: at('19:00').getTime() }
  assert.equal(discountRunsAt(until, at('18:59')), true)
  assert.equal(discountRunsAt(until, at('19:00')), false, 'the moment itself is past it')
  const happyHour = { kind: 'daily', from: '17:00', to: '19:00' }
  assert.deepEqual(['16:59', '17:00', '18:59', '19:00'].map(time => discountRunsAt(happyHour, at(time))), [false, true, true, false])
  const night = { kind: 'daily', from: '22:00', to: '02:00' }
  assert.deepEqual(['21:59', '22:00', '00:30', '01:59', '02:00', '12:00'].map(time => discountRunsAt(night, at(time))), [false, true, true, true, false, false], 'over midnight')
  for (const unreadable of [{ kind: 'daily', from: '17:00', to: '17:00' }, { kind: 'daily', from: '25:00', to: '19:00' }, { kind: 'daily', from: '5pm', to: '7pm' }, { kind: 'until', until: 'soon' }, { kind: 'weekly' }, 'always']) {
    assert.equal(normalizeDiscountWhen(unreadable), null)
  }
})

test('a discount whose time cannot be read is no discount: an hour\'s markdown never runs all day', () => {
  assert.deepEqual(normalizeScheduledDiscount({ kind: 'percent', percent: 20 }), { kind: 'percent', percent: 20 })
  assert.deepEqual(normalizeScheduledDiscount({ kind: 'fixed', minor: 50, when: { kind: 'daily', from: '17:00', to: '19:00' } }), { kind: 'fixed', minor: 50, when: { kind: 'daily', from: '17:00', to: '19:00' } })
  assert.equal(normalizeScheduledDiscount({ kind: 'percent', percent: 20, when: { kind: 'daily', from: '17:00', to: 'late' } }), null)
  assert.equal(normalizeScheduledDiscount({ kind: 'percent', percent: 0 }), null)
  assert.equal(normalizeScheduledDiscount(null), null)
})

test('the price while the discount runs, and the full price when it does not', () => {
  const croissant = { priceMinor: 300, discount: { kind: 'percent', percent: 20, when: { kind: 'daily', from: '17:00', to: '19:00' } } }
  assert.deepEqual(discountAt(croissant.discount, at('18:00')), { kind: 'percent', percent: 20 })
  assert.equal(productPriceAt(croissant, at('18:00')), 240)
  assert.equal(discountAt(croissant.discount, at('12:00')), null)
  assert.equal(productPriceAt(croissant, at('12:00')), 300)
  assert.equal(productPriceAt({ priceMinor: 300 }, at('12:00')), 300)
  // A fixed amount never takes the whole price; a percentage rounds to the cent.
  assert.equal(discountOffPrice({ kind: 'fixed', minor: 500 }, 300), 299)
  assert.equal(discountOffPrice({ kind: 'percent', percent: 33.3 }, 199), 66)
  assert.equal(discountOffPrice({ kind: 'percent', percent: 50 }, 1), 0)
})

test('a product keeps its discount in the catalog, and one without has no such field', () => {
  const plain = normalizeKioskProduct({ id: 'p1', name: 'Coffee', priceMinor: 250, currency: 'EUR' }, 'EUR')
  assert.equal('discount' in plain, false)
  const marked = normalizeKioskProduct({ id: 'p2', name: 'Croissant', priceMinor: 300, currency: 'EUR', discount: { kind: 'percent', percent: 20, when: { kind: 'until', until: 1_800_000_000_000 } } }, 'EUR')
  assert.deepEqual(marked.discount, { kind: 'percent', percent: 20, when: { kind: 'until', until: 1_800_000_000_000 } })
  assert.equal('discount' in normalizeKioskProduct({ id: 'p3', name: 'Tea', priceMinor: 200, currency: 'EUR', discount: { kind: 'percent', percent: 120 } }, 'EUR'), false)
})

test('a basket is charged with the discounts running now, and never stores one', () => {
  const products = [
    { id: 'croissant', priceMinor: 300, discount: { kind: 'percent', percent: 20, when: { kind: 'daily', from: '17:00', to: '19:00' } } },
    { id: 'coffee', priceMinor: 250 },
  ]
  const basket = [
    { id: 'a', productId: 'croissant', unit: 'fiat', priceMinor: 300, qty: 2 },
    { id: 'b', productId: 'coffee', unit: 'fiat', priceMinor: 250, qty: 1 },
    { id: 'c', productId: 'croissant', unit: 'fiat', priceMinor: 280, qty: 1 },
    { id: 'd', unit: 'sats', unitSats: 1000, qty: 1, discount: { kind: 'percent', percent: 50 } },
  ]
  const during = withProductDiscounts(basket, products, at('18:00'))
  assert.deepEqual(during.map(item => item.discount || null), [{ kind: 'percent', percent: 20 }, null, null, null], 'only a line still at the product\'s price; a stray discount on a line is dropped')
  assert.deepEqual(withProductDiscounts(during, products, at('19:00')).map(item => 'discount' in item), [false, false, false, false], 'the hour ends for an open basket too')
  assert.equal('discount' in basket[0], false, 'the basket itself is left as it was')
})

test('the form is read strictly and says what is wrong', () => {
  const now = at('12:00').getTime()
  const draft = (change) => ({ ...discountDraftOf(null), on: true, ...change })
  assert.deepEqual(readDiscountDraft(discountDraftOf(null)), { discount: null })
  assert.deepEqual(readDiscountDraft(draft({ value: '20' })), { discount: { kind: 'percent', percent: 20 } })
  assert.deepEqual(readDiscountDraft(draft({ value: '7,5' })), { discount: { kind: 'percent', percent: 7.5 } })
  assert.deepEqual(readDiscountDraft(draft({ kind: 'fixed', value: '0.50' }), { priceMinor: 300 }), { discount: { kind: 'fixed', minor: 50 } })
  assert.deepEqual(readDiscountDraft(draft({ value: '20', when: 'daily', from: '17:00', to: '19:00' })), { discount: { kind: 'percent', percent: 20, when: { kind: 'daily', from: '17:00', to: '19:00' } } })
  assert.deepEqual(readDiscountDraft(draft({ value: '20', when: 'until', until: '2026-11-30T19:00' }), { now }), { discount: { kind: 'percent', percent: 20, when: { kind: 'until', until: at('19:00').getTime() } } })
  for (const [change, error] of [[{ value: '' }, 'percent'], [{ value: '100' }, 'percent'], [{ value: '1e1' }, 'percent'], [{ kind: 'fixed', value: '0' }, 'amount'], [{ kind: 'fixed', value: '3.00' }, 'price'], [{ value: '20', when: 'until', until: '' }, 'until'], [{ value: '20', when: 'until', until: '2026-11-30T11:00' }, 'past'], [{ value: '20', when: 'daily', from: '17:00', to: '17:00' }, 'times']]) {
    assert.deepEqual(readDiscountDraft(draft(change), { priceMinor: 300, now }), { error }, JSON.stringify(change))
  }
  // What was saved comes back into the form as it was typed.
  const saved = { kind: 'fixed', minor: 50, when: { kind: 'until', until: at('19:00').getTime() } }
  assert.deepEqual(readDiscountDraft(discountDraftOf(saved), { priceMinor: 300, now }), { discount: saved })
})
