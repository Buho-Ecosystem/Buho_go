import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyKeypadKey, swapKeypadUnit, keypadSats, groupFiatInput } from '../amountKeypad.js'
test('exact tiny Bitcoin entries survive display-only fiat round trips', () => {
  for (const sats of [1,8,10,101]) {
    const fiat = swapKeypadUnit(String(sats), { fiat:false,rate:73456,exactSats:sats })
    const bitcoin = swapKeypadUnit(fiat.value, { fiat:true,rate:73456,exactSats:sats })
    assert.equal(bitcoin.value,String(sats))
  }
})
test('fiat and Bitcoin keys preserve their own precision and ignore no-op edits', () => {
  assert.equal(applyKeypadKey('1','.',{fiat:false}),'1')
  assert.equal(applyKeypadKey('1.20','0',{fiat:true}),'1.20')
  assert.equal(applyKeypadKey('1.','.',{fiat:true}),'1.')
  assert.equal(applyKeypadKey('0','5',{fiat:false}),'5')
  assert.equal(applyKeypadKey('2','000',{fiat:false}),'2000')
  assert.equal(applyKeypadKey('','del',{fiat:false}),'')
  assert.equal(applyKeypadKey('1','-',{fiat:false}),'1')
  assert.equal(keypadSats('0.01',{fiat:true,rate:73456}),13)
  assert.equal(groupFiatInput('1234.5','de-DE'),'1.234,5')
})
test('a missing rate keeps nonzero drafts; an empty fiat draft can return to sats', () => {
  assert.equal(swapKeypadUnit('1',{fiat:false,rate:0}),null)
  assert.equal(swapKeypadUnit('1.25',{fiat:true,rate:0}),null)
  assert.equal(swapKeypadUnit('0.00',{fiat:true,rate:0,exactSats:1}),null)
  assert.equal(swapKeypadUnit('',{fiat:true,rate:0}).fiat,false)
})

test('switching the unit keeps the amount, and switching back restores what was typed', () => {
  // A conversion alone cannot return to what was typed: sats lose their last
  // digits where a cent is worth many sats, a currency figure where one sat
  // is worth many of its smallest digit.
  const rate = 80_000, weak = 15_000_000
  const typedSats = swapKeypadUnit('6251', { fiat: false, rate })
  assert.equal(keypadSats(typedSats.value, { fiat: true, rate, kept: typedSats.kept }), 6251, 'the rounded conversion still stands for the typed amount')
  assert.notEqual(keypadSats(typedSats.value, { fiat: true, rate }), 6251, 'which the conversion alone would lose')
  const back = swapKeypadUnit(typedSats.value, { fiat: true, rate, kept: typedSats.kept })
  assert.deepEqual([back.value, back.fiat, back.kept], ['6251', false, null])

  const typedFiat = swapKeypadUnit('5.00', { fiat: true, rate: weak })
  assert.notEqual(swapKeypadUnit(typedFiat.value, { fiat: false, rate: weak }).value, '5.00', 'which the conversion alone would lose')
  const fiatAgain = swapKeypadUnit(typedFiat.value, { fiat: false, rate: weak, kept: typedFiat.kept })
  assert.deepEqual([fiatAgain.value, fiatAgain.fiat], ['5.00', true])
  // Going back needs no rate: nothing is converted.
  assert.equal(swapKeypadUnit(typedFiat.value, { fiat: false, rate: 0, kept: typedFiat.kept }).value, '5.00')

  // An edit after switching makes the figure on screen the amount.
  const edited = `${typedSats.value.slice(0, -1)}9`
  assert.equal(keypadSats(edited, { fiat: true, rate, kept: typedSats.kept }), keypadSats(edited, { fiat: true, rate }))
  assert.equal(swapKeypadUnit(edited, { fiat: true, rate, kept: typedSats.kept }).value, String(keypadSats(edited, { fiat: true, rate })))
  // So does a field that was emptied or reset.
  assert.equal(keypadSats('', { fiat: true, rate, kept: typedSats.kept }), 0)
})
