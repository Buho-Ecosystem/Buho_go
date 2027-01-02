/**
 * A wallet whose emergency exit is under way sends nothing, on any path:
 * the refusal sits in the one call that hands a Spark payment to the SDK,
 * and the wallet chooser names the reason. Another wallet still sends.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { invoiceFor } from '../../utils/__tests__/lnurlPayFixtures.js'
import { attachExitLedger, exitRunningFor, EXIT_RUNNING } from '../../utils/sendingHold.js'
import { listPayingWallets, payingWalletHint, payingWalletReasonText, PAYING_REASON } from '../../utils/payingWallets.js'
import { isUnconfirmedPayment } from '../../utils/paymentOutcome.js'

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.fetch = async () => { throw new Error('network disabled under test') }
const { BreezSparkWalletProvider } = await import('../BreezSparkWalletProvider.js')

const invoice = invoiceFor(2400)
// Savings is waiting out its exit's timelock; Travel finished one earlier.
const ledger = { savings: { walletId: 'savings', stage: 'unlock' }, travel: { walletId: 'travel', stage: 'done' } }
attachExitLedger((walletId) => ledger[walletId] || null)

function wallet(walletId) {
  const sends = []
  const sdk = {
    async prepareSendPayment() { return { amount: 2400n, paymentMethod: { type: 'bolt11Invoice', lightningFeeSats: 7, sparkTransferFeeSats: null } } },
    async sendPayment(input) { sends.push(input); return { payment: { id: 'payment', status: 'completed', amount: 2400n, fees: 7n } } },
  }
  const provider = new BreezSparkWalletProvider(walletId, { _testSdk: sdk })
  provider.isConnected = true
  return { provider, sends }
}

// The provider keeps timers alive, so this file runs as a plain script that
// exits on its own (like the other provider specs), not under `node --test`.
let passed = 0, failed = 0
async function test(name, run) { try { await run(); passed++; console.log(`  ✓ ${name}`) } catch (error) { failed++; console.error(`  ✗ ${name}\n${error.stack}`) } }

await test('only an exit that is under way holds a wallet', () => {
  assert.equal(exitRunningFor('savings'), true)
  assert.equal(exitRunningFor('travel'), false, 'a finished exit holds nothing')
  assert.equal(exitRunningFor('everyday'), false)
})

await test('the wallet refuses the payment before anything is handed over, and another wallet still pays', async () => {
  const savings = wallet('savings')
  const error = await savings.provider.payInvoice({ invoice, maxFee: 7 }).then(() => null, (reason) => reason)
  assert.equal(error?.code, EXIT_RUNNING)
  assert.equal(isUnconfirmedPayment(error), false, 'a plain refusal, never "may have gone through"')
  assert.equal(savings.sends.length, 0, 'nothing reached the SDK')

  const everyday = wallet('everyday')
  await everyday.provider.payInvoice({ invoice, maxFee: 7 })
  assert.equal(everyday.sends.length, 1)
})

await test('every Spark payment goes through the one call that asks', () => {
  const source = readFileSync(new URL('../BreezSparkWalletProvider.js', import.meta.url), 'utf8')
  assert.equal(source.match(/\bsdk\.sendPayment\(/g).length, 1, 'one place hands a payment to the SDK')
  const send = source.slice(source.indexOf('async _sendPrepared('), source.indexOf('sdk.sendPayment('))
  assert.match(send, /assertMaySend\(this\.walletId\)/, 'and it asks first')
})

await test('the wallet chooser greys the wallet out with its reason, whatever the destination', () => {
  const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name)
  const wallets = [{ id: 'savings', name: 'Savings', type: 'spark' }, { id: 'everyday', name: 'Everyday', type: 'spark' }]
  for (const destinationType of ['lightning', 'spark', 'bitcoin']) {
    const [savings, everyday] = listPayingWallets({
      wallets, activeWalletId: 'savings', balances: { savings: 412000, everyday: 80000 }, destinationType, amountSats: 2400, exitingWalletIds: ['savings'],
    })
    assert.deepEqual([savings.usable, savings.reason], [false, PAYING_REASON.EXIT_RUNNING], destinationType)
    assert.equal(everyday.usable, true, destinationType)
    assert.equal(payingWalletReasonText(savings.reason, t), 'Emergency exit running')
    assert.equal(payingWalletHint(savings, destinationType, t), 'Savings cannot send while its emergency exit runs.')
  }
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
