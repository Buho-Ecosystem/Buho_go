/**
 * Spark cannot always spend all of a balance: pieces of it may be caught up
 * in an exchange, for minutes when the app was closed during one. The SDK
 * then refuses while it puts the amount together. That is a payment that was
 * not sent, never one that "may have gone through": nothing could ever
 * confirm it, so it would stay open for good and hold Auto-Transfer back.
 *
 * The words are the SDK's own, as 0.26.1 and 0.32.0 said them on regtest.
 */
import assert from 'node:assert/strict'
import { invoiceFor } from '../../utils/__tests__/lnurlPayFixtures.js'
import { PAYMENT_BALANCE_NOT_READY, PAYMENT_UNCONFIRMED } from '../../utils/paymentOutcome.js'
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.fetch = async () => { throw new Error('network disabled under test') }
const { BreezSparkWalletProvider } = await import('../BreezSparkWalletProvider.js')

const NOT_READY = 'SparkSdkError: Tree service error: generic error: Failed to select leaves after all retries'
const SPARK_ADDRESS = 'spark1pgssy7d7vel0nh9m4326qc54e6rskpczn07dktww9rv4nu5ptvt0s9uc489gg2'
const invoice = invoiceFor(2400)
const METHODS = {
  lightning: { type: 'bolt11Invoice', lightningFeeSats: 7, sparkTransferFeeSats: null },
  spark: { type: 'sparkAddress', address: SPARK_ADDRESS, fee: 0n },
  bitcoin: { type: 'bitcoinAddress', feeQuote: { speedMedium: { userFeeSat: 100, l1BroadcastFeeSat: 100 } } },
}
const SENDS = {
  lightning: (provider) => provider.payInvoice({ invoice, maxFee: 7 }),
  spark: (provider) => provider.transferToSparkAddress(SPARK_ADDRESS, 2400),
  bitcoin: (provider) => provider.withdrawToL1({ amountSats: 2400, destinationAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', feeQuoteId: 'quote', feeAmountSats: 200 }),
}

function harness(method, { prepare = null, send = null } = {}) {
  const calls = { prepare: 0, sync: 0, send: 0 }
  const provider = new BreezSparkWalletProvider('not-ready', { _testSdk: {
    async prepareSendPayment() { calls.prepare += 1; if (prepare?.(calls.prepare)) throw new Error(prepare(calls.prepare)); return { amount: 2400n, paymentMethod: METHODS[method] } },
    async syncWallet() { calls.sync += 1; return {} },
    async sendPayment() { calls.send += 1; if (send) throw new Error(send); return { payment: { id: 'payment', status: 'completed', amount: 2400n, fees: 7n } } },
  } })
  provider.isConnected = true
  return { provider, calls }
}

// The provider keeps timers alive, so this file runs as a plain script that
// exits on its own (like the other provider specs), not under `node --test`.
let passed = 0, failed = 0
async function test(name, run) { try { await run(); passed++; console.log(`  \u2713 ${name}`) } catch (error) { failed++; console.error(`  \u2717 ${name}\n${error.stack}`) } }

for (const [method, pay] of Object.entries(SENDS)) {
  await test(`${method}: refused while the amount is put together is not sent, and no lost connection`, async () => {
    const { provider, calls } = harness(method, { send: NOT_READY })
    await assert.rejects(pay(provider), { code: PAYMENT_BALANCE_NOT_READY, neverSent: true })
    assert.equal(calls.send, 1)
    assert.equal(provider.isConnected, true)
  })
  await test(`${method}: refused twice while it is prepared never reaches the send`, async () => {
    const { provider, calls } = harness(method, { prepare: () => NOT_READY })
    await assert.rejects(pay(provider), { code: PAYMENT_BALANCE_NOT_READY })
    assert.deepEqual(calls, { prepare: 2, sync: 1, send: 0 })
  })
  await test(`${method}: ready after a sync, it is paid`, async () => {
    const { provider, calls } = harness(method, { prepare: (nth) => (nth === 1 ? NOT_READY : null) })
    await pay(provider)
    assert.deepEqual(calls, { prepare: 2, sync: 1, send: 1 })
  })
  await test(`${method}: any other error after the hand-over stays unconfirmed`, async () => {
    const { provider } = harness(method, { send: 'SparkSdkError: Tree service error: connection reset' })
    await assert.rejects(pay(provider), { code: PAYMENT_UNCONFIRMED })
  })
}

await test('bitcoin: refused while the fee is quoted, where Spark first puts the amount together, is no lost connection', async () => {
  const { provider } = harness('bitcoin', { prepare: () => NOT_READY })
  await assert.rejects(provider.getWithdrawalFeeQuote(2400, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'), { code: PAYMENT_BALANCE_NOT_READY })
  assert.equal(provider.isConnected, true)
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
