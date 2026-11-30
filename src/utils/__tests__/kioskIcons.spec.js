/** How products look at the till: icons, category colours, and what a product falls back to (utils/kioskIcons.js). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DEFAULT_KIOSK_ICON, KIOSK_ICON_GROUPS, KIOSK_TILE_COLORS, kioskIcon, kioskLook, kioskTileColor, normalizeCategoryStyle } from '../kioskIcons.js'
import { normalizeKioskProduct, normalizeKioskMerchant, emptyKioskMerchant } from '../kioskMerchant.js'

test('every icon on the list ships with the app, once', () => {
  const bundled = JSON.parse(readFileSync(new URL('../../../node_modules/@iconify-json/tabler/icons.json', import.meta.url))).icons
  const all = KIOSK_ICON_GROUPS.flatMap(group => group.icons)
  assert.deepEqual(all.filter(name => !bundled[name]), [], 'the till draws them offline')
  assert.equal(new Set(all).size, all.length)
  assert.ok(all.includes(DEFAULT_KIOSK_ICON))
})

test('a catalog only ever names an icon and a colour the app knows', () => {
  assert.equal(kioskIcon('coffee'), 'coffee')
  for (const unknown of ['rocket-launch-9000', '', null, 'tabler:coffee', '<svg>']) assert.equal(kioskIcon(unknown), '')
  assert.equal(kioskTileColor('honey'), 'honey')
  for (const unknown of ['#F3E3B5', 'red', 'toString', null]) assert.equal(kioskTileColor(unknown), '')
  assert.deepEqual(normalizeCategoryStyle({ icon: 'bread', color: 'honey', extra: 1 }), { icon: 'bread', color: 'honey' })
  assert.deepEqual(normalizeCategoryStyle({ icon: 'nope', color: 'sky' }), { color: 'sky' })
  assert.equal(normalizeCategoryStyle({ icon: 'nope', color: 'red' }), null)
  assert.equal(normalizeCategoryStyle(null), null)
})

test('a product shows its own icon, else its category\'s, else the box; the colour is its category\'s', () => {
  const styles = { Bakery: { icon: 'bread', color: 'honey' }, Drinks: { color: 'sky' } }
  assert.deepEqual(kioskLook({ icon: 'cake', category: 'Bakery' }, styles), { icon: 'cake', color: KIOSK_TILE_COLORS.honey })
  assert.deepEqual(kioskLook({ category: 'Bakery' }, styles), { icon: 'bread', color: KIOSK_TILE_COLORS.honey })
  assert.deepEqual(kioskLook({ category: 'Drinks' }, styles), { icon: DEFAULT_KIOSK_ICON, color: KIOSK_TILE_COLORS.sky })
  assert.deepEqual(kioskLook({ category: 'Gone' }, styles), { icon: DEFAULT_KIOSK_ICON, color: '' })
  assert.deepEqual(kioskLook(null), { icon: DEFAULT_KIOSK_ICON, color: '' })
})

test('the catalog keeps an icon with a product and a look with a category, and reads an older one as before', () => {
  assert.equal(normalizeKioskProduct({ id: 'p', name: 'Cake', priceMinor: 450, currency: 'EUR', icon: 'cake' }, 'EUR').icon, 'cake')
  assert.equal('icon' in normalizeKioskProduct({ id: 'p', name: 'Cake', priceMinor: 450, currency: 'EUR', icon: 'nope' }, 'EUR'), false)
  const saved = { ...emptyKioskMerchant('EUR'), categories: ['Bakery', 'Drinks'], categoryStyles: { Bakery: { icon: 'bread', color: 'honey' }, Drinks: { color: 'purple' }, Gone: { icon: 'cup' } } }
  assert.deepEqual(normalizeKioskMerchant(saved).categoryStyles, { Bakery: { icon: 'bread', color: 'honey' } }, 'only categories that exist, only looks that can be drawn')
  const { categoryStyles: _none, ...older } = saved
  assert.deepEqual(normalizeKioskMerchant(older).categoryStyles, {})
})
