/**
 * "Use all" (utils/useAll.js): how the amount is found for each kind of
 * wallet and destination, and that it never exceeds what the wallet holds.
 * The Spark figures are the ones measured on regtest with the pinned SDK.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { USE_ALL, capToRecipient, useAllByQuote, useAllKeepingAllowance, useAllPlan } from '../useAll.js'
import { feeReserveSats } from '../payingWallets.js'

const plan = (walletType, destinationType, over = {}) => useAllPlan({ walletType, destinationType, amountMode: 'free', balanceSats: 34_345, ...over })

test('each kind of wallet finds the amount by what it can stand by', () => {
  // Spark
  assert.equal(plan('spark', 'spark'), USE_ALL.ALL, 'a Spark address costs nothing')
  assert.equal(plan('spark', 'amountless_invoice'), USE_ALL.QUOTE)
  assert.equal(plan('spark', 'lightning_address'), USE_ALL.KEEP)
  assert.equal(plan('spark', 'lnurl_pay'), USE_ALL.KEEP)
  assert.equal(plan('spark', 'bitcoin'), USE_ALL.NONE, 'the Bitcoin-address panel brings its own')
  // LNbits: its server states a reserve for an invoice
  assert.equal(plan('lnbits', 'lightning_address'), USE_ALL.RESERVE)
  assert.equal(plan('lnbits', 'lnurl'), USE_ALL.RESERVE)
  // A connected wallet decides its own fee: the app's allowance stays behind
  assert.equal(plan('nwc', 'lightning_address'), USE_ALL.KEEP)
  assert.equal(plan('nwc', 'lnurl'), USE_ALL.KEEP)
  // Arkade
  assert.equal(plan('arkade', 'bitcoin'), USE_ALL.QUOTE)
  assert.equal(plan('arkade', 'arkade'), USE_ALL.ALL, 'an Arkade address costs nothing either')
  assert.equal(plan('arkade', 'lightning_address'), USE_ALL.KEEP)
})

test('no "Use all" where the request sets the amount; greyed out where nothing is there to send', () => {
  for (const walletType of ['spark', 'lnbits', 'nwc', 'arkade']) {
    assert.equal(plan(walletType, 'lightning', { amountMode: 'fixed' }), USE_ALL.NONE, walletType)
    assert.equal(plan(walletType, 'lightning_address', { balanceSats: 0 }), USE_ALL.OFF, walletType)
    assert.equal(plan(walletType, 'lightning_address', { balanceSats: null }), USE_ALL.OFF, 'a balance not known yet')
  }
  assert.equal(plan('spark', 'lightning_address', { amountMode: 'range' }), USE_ALL.KEEP, 'a recipient with limits still has it')
})

test('by quote: everything is quoted, its fee taken off, and the result must be quoted to fit', async () => {
  // The fee the pinned SDK quoted on regtest for an invoice without an amount.
  const measured = { 34_345: 122, 34_223: 121 }
  const asked = []
  const found = await useAllByQuote(34_345, async (sats) => { asked.push(sats); return { feeSats: measured[sats] } })
  assert.deepEqual(asked, [34_345, 34_223])
  assert.deepEqual(found, { amountSats: 34_223 })
  assert.ok(found.amountSats + measured[found.amountSats] <= 34_345)

  assert.deepEqual(await useAllByQuote(100, async () => ({ feeSats: 150 })), { amountSats: 0 }, 'the fee takes everything')
  assert.equal(await useAllByQuote(1000, async () => ({ feeSats: 5, isEstimate: true })), null, 'an estimate is not stood by')
  assert.equal(await useAllByQuote(1000, async () => null), null, 'no quote at all')
  // A fee that grows on the second quote would pass the balance: not offered.
  assert.equal(await useAllByQuote(1000, async (sats) => ({ feeSats: sats === 1000 ? 5 : 9 })), null)
})

test('keeping the allowance: the largest amount whose fee allowance still fits, for any balance', () => {
  for (const balance of [1, 9, 10, 11, 12, 1000, 1010, 1011, 34_345, 100_000_000]) {
    const amount = useAllKeepingAllowance(balance)
    assert.ok(amount >= 0 && amount + feeReserveSats(amount) <= balance, `fits at ${balance}`)
    assert.ok(amount + 1 + feeReserveSats(amount + 1) > balance, `nothing larger fits at ${balance}`)
  }
  assert.equal(useAllKeepingAllowance(34_345), 34_004, 'the till\'s "Max after fees" figure for the same balance')
  assert.equal(useAllKeepingAllowance(10), 0, 'the allowance takes everything')
  assert.equal(useAllKeepingAllowance(0), 0)
  assert.equal(useAllKeepingAllowance(null), 0)
})

test('the recipient\'s own maximum caps the amount', () => {
  assert.equal(capToRecipient(34_004, 20_000), 20_000)
  assert.equal(capToRecipient(34_004, 50_000), 34_004)
  assert.equal(capToRecipient(34_004, 0), 34_004, 'no maximum named')
})
