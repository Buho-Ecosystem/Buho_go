/**
 * Batch send: every figure on the review is one the send is held to. No
 * guessed fee, and an on-chain row pays the quote the review showed, never
 * one fetched and accepted at send time.
 *
 * The real script runs mounted (its imports stubbed, the amount and wallet
 * helpers real), driven through the functions the buttons call.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as Vue from 'vue'
import * as amountFormatting from '../../utils/amountFormatting.js'
import * as amountSwitch from '../../utils/amountSwitch.js'
import * as openSends from '../../utils/openSends.js'
import * as nwcWalletUtils from '../../utils/nwcWallet.js'
import * as paymentAmountInput from '../../utils/paymentAmountInput.js'
import * as payingWallets from '../../utils/payingWallets.js'
import * as paymentOutcome from '../../utils/paymentOutcome.js'
import * as walletKinds from '../../utils/walletKinds.js'
import * as contactDisplay from '../../utils/contactDisplay.js'
import * as walletCapabilities from '../../utils/walletCapabilities.js'
import * as addressUtils from '../../utils/addressUtils.js'
import * as nwcPayment from '../../services/nwcPayment.js'
import { trackedSendsFor } from '../../stores/__tests__/openSendsHarness.js'
import { invoiceFor } from '../../utils/__tests__/lnurlPayFixtures.js'

const file = readFileSync(new URL('../BatchSendModal.vue', import.meta.url), 'utf8')
const { descriptor } = parse(file)
const { code } = transformSync(compileScript(descriptor, { id: 'batch-test' }).content, { format: 'cjs' })
const lightningCode = transformSync(readFileSync(new URL('../../utils/lightning.js', import.meta.url), 'utf8'), { format: 'cjs' }).code
const renderer = Vue.createRenderer({
  createElement: () => ({ children: [] }), createText: text => ({ text }), createComment: () => ({}),
  insert(node, parent) { node.parent = parent; parent.children.push(node) },
  remove(node) { node.parent.children = node.parent.children.filter(child => child !== node) },
  setElementText() {}, setText() {}, parentNode: node => node.parent, nextSibling: () => null, patchProp() {},
})

const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name)
const n = (value) => value.toLocaleString()
const btc = (sats) => `₿ ${n(sats)}`
const settle = async () => { for (let i = 0; i < 6; i++) await Vue.nextTick() }
const quiet = async (run) => {
  const { error, log, warn } = console
  console.error = console.log = console.warn = () => {}
  try { return await run() } finally { Object.assign(console, { error, log, warn }) }
}

const contact = (id, addressType, address = `${id}@example.com`) => ({ id, name: id, addressType, address })

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

/** The modal mounted over a wallet of `type`; `provider` is what that wallet answers with. */
function harness(ctx, { type = 'spark', balance = 100_000, provider = {}, otherProvider = {}, store = {},
  requestInvoice = (_request, { amountSats }) => ({ pr: `invoice-${amountSats}`, amountSats, successAction: null }),
} = {}) {
  const calls = []
  const record = (name, answer) => async (...args) => { calls.push([name, ...args]); return typeof answer === 'function' ? answer(...args) : answer }
  const walletProvider = {
    sendPayment: record('sendPayment', { preimage: 'proof' }),
    payLightningAddress: record('payLightningAddress', { status: 'completed' }),
    payInvoice: record('payInvoice', { status: 'completed' }),
    transferToSparkAddress: record('transferToSparkAddress', { status: 'completed' }),
    transferToArkadeAddress: record('transferToArkadeAddress', { status: 'completed' }),
    getWithdrawalFeeQuote: record('getWithdrawalFeeQuote', () => { throw new Error('no quote set up') }),
    withdrawToL1: record('withdrawToL1', { requestId: 'request', status: 'completed' }),
    ...provider,
  }
  const walletStore = Vue.reactive({
    activeWalletId: 'wallet', exitingWalletIds: [],
    wallets: [{ id: 'wallet', type, name: 'First' }, { id: 'other', type, name: 'Second' }],
    get activeWallet() { return this.wallets.find(w => w.id === this.activeWalletId) },
    isRemovingWallet: () => false,
    // No node limit unless a spec gives one (stores/wallet nodePaymentLimits).
    nodePaymentLimits: async () => null,
    // The store's tracked send, with the record's id as the wallet's payment key.
    trackedSend: record('trackedSend', (send, pay) => pay({ key: `key:${send.target.kind}:${send.target.value}:${send.amountSats}`, noteInvoice() {} })),
    balances: { wallet: balance, other: 1_000_000 },
    preferredFiatCurrency: 'EUR', useBip177Format: true,
    getProvider(id) { return this.wallets.some(w => w.id === id) ? { wallet: walletProvider, other: otherProvider }[id] : null },
    ensureWalletConnectedForTransfer(id) {
      calls.push(['connect', id])
      return Promise.resolve(this.getProvider(id))
    },
    nwcPayOptions(id) { calls.push(['nwcPayOptions', id]); return {} },
    showPaymentError: (...args) => calls.push(['showPaymentError', ...args]),
    refreshWalletData: record('refresh'),
    ...store,
  })
  const module = { exports: {} }
  const dependencies = {
    '../utils/walletKinds.js': walletKinds,
    vue: Vue,
    quasar: { useQuasar: () => ({ dark: { isActive: false } }) },
    '../utils/lud23.js': { assertPaymentInput() {} },
    '../utils/paymentAmountInput.js': paymentAmountInput,
    '../utils/amountFormatting.js': amountFormatting,
    '../utils/amountSwitch.js': amountSwitch,
    '../utils/openSends.js': openSends,
    '../utils/nwcWallet.js': nwcWalletUtils,
    '../utils/payingWallets.js': payingWallets,
    '../utils/paymentOutcome.js': paymentOutcome,
    '../utils/fiatRates.js': { fiatRatesService: { freshRate: () => 0, convertFiatToSatsSync: () => null, formatSatsAsFiat: () => '', getRates: async () => ({}) } },
    '../utils/walletCapabilities': walletCapabilities,
    '../stores/wallet': { useWalletStore: () => walletStore },
    '../stores/addressBook': { useAddressBookStore: () => ({ entries: [], initialize: async () => {}, isEntryPayable: () => true, recordPayment: async () => {} }) },
    '../stores/transactionMetadata': { useTransactionMetadataStore: () => ({ enqueuePendingContactLink: record('metadata') }) },
    '../utils/lightning.js': { default: class {} },
    '../utils/lnurlPay.js': {
      lightningAddressUrl: (address) => `https://example.com/${address}`,
      fetchPayRequest: record('fetchPayRequest', { callback: 'https://example.com/invoice' }),
      // The one way to fetch an address, recorded as the request it makes.
      fetchAddressPayRequest: async (address) => ({ payRequest: await record('fetchPayRequest', { callback: 'https://example.com/invoice' })(`https://example.com/${address}`), address }),
      linkAmountSats: (_request, sats) => sats,
      requestPayInvoice: record('requestPayInvoice', requestInvoice),
    },
    '../utils/addressUtils': { lnurlToUrl: (lnurl) => `https://example.com/${lnurl}` },
    '../utils/successAction.js': { resolveSuccessAction: async () => null, formatSuccessActionUrl: (url) => url },
    '../utils/inAppBrowser.js': { openInAppBrowser() {} },
    '../utils/userErrors': { buildPaymentError: (error) => ({ reason: error.message }), formatInsufficientBalanceBreakdown: () => 'short' },
    './AddressBook/ContactAvatar.vue': {},
    './AddressBook/ContactPaymentBadge.vue': {},
    './PaymentAddressSheet.vue': {},
    '../utils/contactDisplay.js': contactDisplay,
    './SuccessCheckmark.vue': {},
    '../utils/haptics.js': { haptics: { success() {}, warning() {}, error() {} } },
  }
  const lightning = { exports: {} }
  const lightningDeps = { './addressUtils': addressUtils, './lnurlPay.js': dependencies['../utils/lnurlPay.js'],
    './lud23.js': dependencies['../utils/lud23.js'], '../services/nwcPayment.js': nwcPayment }
  new Function('require', 'module', 'exports', lightningCode)(name => lightningDeps[name] || {}, lightning, lightning.exports)
  dependencies['../utils/lightning.js'] = lightning.exports.default
  new Function('require', 'module', 'exports', code)((name) => {
    assert.ok(name in dependencies, `unexpected import ${name}`)
    return dependencies[name]
  }, module, module.exports)
  const visible = Vue.ref(true)
  const modal = { ...module.exports.default, render: () => Vue.h('div') }
  const app = renderer.createApp({ render: () => Vue.h(modal, { modelValue: visible.value }) })
  app.config.globalProperties.$t = t
  app.config.globalProperties.$i18n = { locale: 'en-US' }
  app.mount({ children: [] })
  ctx.after(() => app.unmount())
  const state = app._instance.subTree.component.setupState
  /** Select, set one amount for all (or one each), and open the review. */
  const review = async (contacts, amount) => {
    state.selectedContacts = contacts
    state.step = 2
    await settle()
    if (typeof amount === 'object') {
      state.customAmountsMode = true
      for (const [id, sats] of Object.entries(amount)) state.updateCustomAmount(id, String(sats))
    } else {
      state.amountDisplay = String(amount)
    }
    state.nextStep()
    await settle()
    // The on-chain quotes are asked one after another.
    for (let i = 0; i < 20 && state.batchCost.state === 'loading'; i++) await settle()
  }
  const paid = (name) => calls.filter(([call]) => call === name)
  return { state, walletStore, paid, review, visible }
}

const tiers = (id, fee) => Object.fromEntries(['slow', 'medium', 'fast'].map((speed, index) => [speed, { feeQuoteId: id, serviceFee: 100, networkFee: fee - 100 + index, totalFee: fee + index }]))

test('the review shows the real on-chain quote and the limit each address payment is held to, and the send pays that quote', async (ctx) => {
  const quoted = []
  let fails = false
  const h = harness(ctx, {
    provider: {
      getWithdrawalFeeQuote: async (amount, address) => {
        quoted.push([amount, address])
        if (fails) throw new Error('No quote')
        return tiers(`quote-${quoted.length}`, 1900)
      },
    },
  })
  await h.review([contact('ann', 'lightning'), contact('bob', 'bitcoin', 'bc1-bob')], { ann: 500, bob: 20_000 })
  assert.deepEqual(quoted, [[20_000, 'bc1-bob']], 'asked before the confirm')
  // The old review printed 1 % of 500 (5) and a flat 500. A Spark wallet holds
  // this address payment to 10, and the on-chain row costs what its quote says.
  assert.equal(payingWallets.unquotedFeeLimitSats(500), 10)
  assert.equal(h.state.batchCost.feeText, `Up to ${btc(1901 + 10)}`, 'the medium quote plus the limit')
  assert.equal(h.state.batchCost.totalText, `Up to ${btc(20_500 + 1911)}`)

  // Without a quote on the review nothing can be sent.
  fails = true
  await quiet(() => h.state.loadOnchainQuotes())
  assert.equal(h.state.batchCost.ready, false)
  assert.equal(h.state.batchCost.totalText, '', 'no total without the fee')
  await quiet(() => h.state.startBatch())
  assert.equal(h.state.step, 3, 'still on the review')
  assert.deepEqual(h.paid('withdrawToL1'), [])

  // The quote now on the review is the one submitted: none is fetched at send time.
  fails = false
  await h.state.loadOnchainQuotes()
  assert.equal(h.state.batchCost.ready, true)
  const asked = quoted.length
  await quiet(() => h.state.startBatch())
  assert.equal(quoted.length, asked, 'no quote is fetched and accepted unseen')
  assert.deepEqual(h.paid('withdrawToL1')[0][1], {
    amountSats: 20_000, destinationAddress: 'bc1-bob', speed: 'medium',
    feeQuoteId: `quote-${asked}`, feeAmountSats: 1901, deductFeeFromWithdrawalAmount: false,
    // Each row is handed over under its own payment's key (services/trackedSend).
    idempotencyKey: 'key:bitcoin:bc1-bob:20000',
  })
  assert.deepEqual(h.paid('payLightningAddress')[0].slice(1), ['ann@example.com', 500, '', null, { idempotencyKey: 'key:address:ann@example.com:500' }])
  assert.equal(h.state.totalSent, 20_500)

  // A wallet that cannot say what a payment costs says so in words: no figure is made up.
  const other = harness(ctx, { type: 'lnbits' })
  await other.review([contact('cyd', 'lightning')], 1000)
  assert.equal(other.state.batchCost.feeText, '')
  assert.equal(other.state.batchCost.feeNote, 'Fee calculated when sending.')
  assert.equal(other.state.batchCost.totalText, `${btc(1000)} + fees`)
})

test('selection, balance, exit checks and an on-chain quote belong to the wallet that opened the batch', async (ctx) => {
  const fee = deferred()
  const h = harness(ctx, { provider: { getWithdrawalFeeQuote: () => fee.promise } })
  const row = contact('bob', 'bitcoin', 'bc1-bob')
  h.walletStore.wallets[1].type = 'nwc'
  h.walletStore.balances.other = 0
  h.walletStore.activeWalletId = 'other'
  h.state.toggleContact(row)
  h.state.nextStep()
  h.state.amountDisplay = '20000'
  h.state.nextStep()
  assert.equal(h.state.step, 3)
  assert.equal(h.state.payer.wallet.name, 'First')
  assert.equal(h.state.walletBalance, 100_000)
  assert.equal(h.state.batchCost.ready, false)
  await h.state.startBatch()
  assert.equal(h.paid('trackedSend').length, 0)

  fee.resolve(tiers('first-wallet-quote', 1200))
  await settle()
  h.walletStore.exitingWalletIds = ['wallet']
  assert.equal(h.state.batchCost.ready, false)
  h.walletStore.exitingWalletIds = ['other']
  assert.equal(h.state.batchCost.ready, true)
  await h.state.startBatch()
  assert.equal(h.paid('withdrawToL1')[0][1].feeQuoteId, 'first-wallet-quote')
  assert.deepEqual(h.paid('connect'), [['connect', 'wallet'], ['connect', 'wallet']])
  assert.equal(h.paid('metadata')[0][1].walletId, 'wallet')
  assert.deepEqual(h.paid('refresh'), [['refresh', 'wallet']])
})

test('a late quote from a closed review cannot authorize a new batch for the same address and amount', async (ctx) => {
  const first = deferred()
  const second = deferred()
  const withdrawals = []
  const h = harness(ctx, {
    provider: { getWithdrawalFeeQuote: () => first.promise },
    otherProvider: {
      getWithdrawalFeeQuote: () => second.promise,
      withdrawToL1: async (request) => { withdrawals.push(request) },
    },
  })
  const rows = [contact('bob', 'bitcoin', 'bc1-bob')]
  await h.review(rows, 20_000)
  h.visible.value = false
  await settle()
  h.walletStore.activeWalletId = 'other'
  h.visible.value = true
  await settle()
  await h.review(rows, 20_000)
  first.resolve(tiers('old-quote', 100))
  await settle()
  assert.equal(h.state.batchCost.ready, false)
  await h.state.startBatch()
  assert.equal(h.paid('trackedSend').length, 0)

  second.resolve(tiers('new-quote', 1200))
  await settle()
  h.walletStore.activeWalletId = 'wallet'
  await h.state.startBatch()
  assert.deepEqual(withdrawals.map(w => w.feeQuoteId), ['new-quote'])
  assert.deepEqual(h.paid('withdrawToL1'), [])
  assert.equal(h.paid('trackedSend')[0][1].walletId, 'other')
})

for (const type of ['lnbits', 'nwc']) {
  test(`${type} keeps the payer for later rows, metadata, balance refresh and retry`, async (ctx) => {
    const started = deferred()
    const firstAnswer = deferred()
    let attempts = 0
    async function pay() {
      attempts++
      if (attempts === 1) { started.resolve(); await firstAnswer.promise }
      if (attempts === 2) throw new Error('Declined')
      if (attempts === 3) throw paymentOutcome.unconfirmedPayment('Still pending')
      return { status: 'completed' }
    }
    const h = harness(ctx, { type, provider: { sendPayment: pay, payInvoice: pay } })
    await h.review([contact('ann', 'lightning'), contact('bob', 'lnurl', 'LNURL1BOB'), contact('cyd', 'lightning')], 1000)
    await quiet(async () => {
      const sending = h.state.startBatch()
      await started.promise
      h.walletStore.activeWalletId = 'other'
      await h.state.startBatch()
      firstAnswer.resolve()
      await sending
    })
    assert.deepEqual(h.state.paymentResults.map(r => r.status), ['success', 'failed', 'unconfirmed'])
    h.state.retryFailed()
    assert.deepEqual(h.state.selectedContacts.map(c => c.id), ['bob'])
    h.state.nextStep()
    h.state.nextStep()
    await h.state.startBatch()
    assert.equal(h.state.paymentResults[0].status, 'success')
    assert.equal(attempts, 4)
    const records = h.paid('trackedSend').map(([, send]) => send)
    assert.deepEqual(records.map(s => [s.walletId, s.walletType]), Array(4).fill(['wallet', type]))
    assert.deepEqual(records[3], records[1], 'retry can find the original ledger entry')
    assert.deepEqual(h.paid('connect').map(([, id]) => id), Array(4).fill('wallet'))
    assert.deepEqual(h.paid('metadata').map(([, m]) => [m.contactId, m.walletId]), [['ann', 'wallet'], ['bob', 'wallet']])
    assert.deepEqual(h.paid('refresh'), [['refresh', 'wallet'], ['refresh', 'wallet']])
    if (type === 'nwc') assert.deepEqual(h.paid('nwcPayOptions').map(([, id]) => id), Array(4).fill('wallet'))
  })
}

test('replacing the reviewed wallet during a reconnect blocks the handoff and a retry', async (ctx) => {
  const connecting = deferred()
  const connection = deferred()
  let transfers = 0
  const h = harness(ctx, { store: {
    ensureWalletConnectedForTransfer() { connecting.resolve(); return connection.promise },
  } })
  await h.review([contact('ann', 'spark', 'spark-ann')], 500)
  await quiet(async () => {
    const sending = h.state.startBatch()
    await connecting.promise
    h.walletStore.wallets[0] = { ...h.walletStore.wallets[0] }
    connection.resolve({ transferToSparkAddress: async () => { transfers++ } })
    await sending
  })
  assert.equal(transfers, 0)
  assert.equal(h.state.paymentResults[0].status, 'failed')
  h.state.retryFailed()
  h.state.nextStep()
  h.state.nextStep()
  assert.equal(h.state.batchCost.ready, false)
  await h.state.startBatch()
  assert.equal(h.paid('trackedSend').length, 1)
})

test('a receive-only NWC batch stops before lookup, invoice resolution or payment', async (ctx) => {
  const h = harness(ctx, { type: 'nwc' })
  h.walletStore.wallets[0].metadata = { methods: ['make_invoice', 'get_balance'] }
  await h.review([contact('ann', 'lightning'), contact('bob', 'lnurl', 'LNURL1BOB')], 1000)
  h.walletStore.activeWalletId = 'other'
  assert.equal(h.state.batchCost.blocked, 'First allows this connection to receive only. Allow sending in First.')
  assert.equal(h.state.batchCost.ready, false)
  await h.state.startBatch()
  assert.equal(h.state.step, 3)
  for (const call of ['trackedSend', 'connect', 'fetchPayRequest', 'requestPayInvoice', 'payInvoice', 'sendPayment']) {
    assert.deepEqual(h.paid(call), [], call)
  }
})

test('dispatch reads the non-reactive removal flag at confirmation and again after connecting', async (ctx) => {
  const removing = new Set()
  let transfers = 0
  const h = harness(ctx, { store: {
    isRemovingWallet: id => removing.has(id),
    async ensureWalletConnectedForTransfer(id) {
      removing.add(id)
      return { transferToSparkAddress: async () => { transfers++ } }
    },
  } })
  await h.review([contact('ann', 'spark', 'spark-ann')], 500)
  assert.equal(h.state.batchCost.ready, true)
  removing.add('wallet')
  await h.state.startBatch()
  assert.equal(h.state.step, 3)
  assert.deepEqual(h.paid('trackedSend'), [])

  removing.delete('wallet')
  await quiet(() => h.state.startBatch())
  assert.equal(h.paid('trackedSend').length, 1)
  assert.equal(h.state.paymentResults[0].error, 'Wallet unavailable')
  assert.equal(transfers, 0)
  assert.deepEqual(h.paid('refresh'), [])
})

test('revoking the paying grant during a batch prevents a request for the next row', async (ctx) => {
  const h = harness(ctx, { type: 'nwc', provider: {
    async sendPayment() { h.walletStore.wallets[0].metadata.methods = ['make_invoice']; return { preimage: 'proof' } },
  } })
  h.walletStore.wallets[0].metadata = { methods: ['pay_invoice', 'make_invoice'] }
  await h.review([contact('ann', 'lightning'), contact('bob', 'lnurl', 'LNURL1BOB')], 1000)
  await quiet(() => h.state.startBatch())
  assert.deepEqual(h.state.paymentResults.map(r => r.status), ['success', 'failed'])
  assert.equal(h.paid('trackedSend').length, 1)
  assert.equal(h.paid('connect').length, 1)
  assert.equal(h.paid('fetchPayRequest').length, 1)
  assert.equal(h.paid('requestPayInvoice').length, 1)
})

test('a pending LNbits result counts as sent, keeps its invoice in the ledger and a repeated batch checks it first', async ctx => {
  const invoice = invoiceFor(1000)
  let state = 'pending'
  const tracked = trackedSendsFor(undefined, async () => ({ state, result: { status: 'completed' } }))
  let payments = 0
  const h = harness(ctx, {
    type: 'lnbits', store: { trackedSend: tracked.trackedSend },
    requestInvoice: () => ({ pr: invoice, amountSats: 1000 }),
    provider: { async payInvoice() { payments++; return { status: 'pending' } } },
  })
  const row = contact('ann', 'lightning')
  // Accepted by the wallet, still on its way: sent, as a single send says.
  await h.review([row], 1000)
  await quiet(() => h.state.startBatch())
  assert.equal(h.state.paymentResults[0].status, 'success')
  assert.equal(h.state.totalSent, 1000)
  assert.equal(h.paid('metadata').length, 1)
  assert.equal(tracked.ledger.live[0].paymentHash, nwcWalletUtils.readInvoice(invoice).paymentHash)
  // The same batch again while the wallet still says pending: checked, not paid twice.
  await h.review([row], 1000)
  await quiet(() => h.state.startBatch())
  assert.equal(h.state.paymentResults[0].status, 'unconfirmed')
  assert.equal(h.state.failedResults.length, 0)
  // Once settled, the repeat ends with the earlier payment.
  state = 'settled'
  await h.review([row], 1000)
  await quiet(() => h.state.startBatch())
  assert.equal(h.state.paymentResults[0].status, 'success')
  assert.equal(payments, 1)
  assert.equal(h.paid('requestPayInvoice').length, 1)
  assert.equal(tracked.ledger.live.length, 0)
})

test('pending Spark transfers and withdrawals count as sent and retain their payment keys', async ctx => {
  const tracked = trackedSendsFor()
  const keys = []
  const h = harness(ctx, { store: { trackedSend: tracked.trackedSend }, provider: {
    async transferToSparkAddress(_address, _amount, { idempotencyKey }) {
      keys.push(idempotencyKey)
      return { status: 'pending' }
    },
    async getWithdrawalFeeQuote() { return tiers('quote', 100) },
    async withdrawToL1({ idempotencyKey }) {
      keys.push(idempotencyKey)
      return { requestId: idempotencyKey, status: 'pending' }
    },
  } })
  await h.review([contact('ann', 'spark', 'spark-ann'), contact('bob', 'bitcoin', 'bc1-bob')], 1000)
  await quiet(() => h.state.startBatch())
  assert.deepEqual(tracked.ledger.live.map(entry => entry.id), keys)
  assert.equal(h.state.unconfirmedResults.length, 0)
  assert.equal(h.state.successCount, 2)
  assert.equal(h.state.totalSent, 2000)
  assert.equal(h.state.failedResults.length, 0)
  assert.equal(h.paid('metadata').length, 2)
})

test('an NWC grant revoked while the address invoice is being fetched stops the wallet handoff', async ctx => {
  const requested = deferred()
  const invoice = deferred()
  const h = harness(ctx, { type: 'nwc', requestInvoice() { requested.resolve(); return invoice.promise } })
  const wallet = h.walletStore.wallets[0]
  wallet.metadata = { methods: ['pay_invoice', 'get_balance'] }
  await h.review([contact('ann', 'lightning')], 1000)
  await quiet(async () => {
    const sending = h.state.startBatch()
    await requested.promise
    wallet.metadata.methods = ['make_invoice', 'get_balance']
    invoice.resolve({ pr: invoiceFor(1000) })
    await sending
  })
  assert.equal(h.state.paymentResults[0].status, 'failed')
  assert.deepEqual(h.paid('sendPayment'), [])
  assert.deepEqual(h.paid('metadata'), [])
})

test('an NWC payer that withholds its balance can authorize the typed amount', async ctx => {
  const h = harness(ctx, { type: 'nwc', balance: null })
  h.walletStore.wallets[0].metadata = { methods: ['pay_invoice'] }
  await h.review([contact('ann', 'lightning')], 1200)
  assert.equal(h.state.step, 3)
  assert.equal(h.state.availableBalanceText, 'Not shared')
  assert.equal(h.state.remainingBalance, null)
  h.walletStore.balances.wallet = 50 // A balance cached under an earlier grant.
  assert.equal(h.state.availableBalanceText, 'Not shared')
  assert.equal(h.state.batchCost.warning, '')
  await h.state.startBatch()
  assert.deepEqual(h.paid('sendPayment'), [['sendPayment', 'invoice-1200']])
  assert.equal(h.state.totalSent, 1200)
})

test('a missing shared balance blocks the amount step and a previously opened review', async ctx => {
  const h = harness(ctx, { type: 'nwc', balance: null })
  const wallet = h.walletStore.wallets[0]
  await h.review([contact('ann', 'lightning')], 1000)
  assert.equal(h.state.step, 2, 'unknown grants do not authorize spending without a balance')
  wallet.metadata = { methods: ['pay_invoice', 'get_balance'] }
  assert.equal(h.state.canProceedFromAmount, false)
  assert.equal(h.state.availableBalanceText, 'Unavailable')
  assert.equal(h.state.remainingBalance, null)
  h.walletStore.balances.wallet = 0
  assert.equal(h.state.isOverBalance, true)
  h.walletStore.balances.wallet = 2000
  h.state.nextStep()
  await settle()
  assert.equal(h.state.batchCost.ready, true)
  delete h.walletStore.balances.wallet
  assert.equal(h.state.batchCost.ready, false)
  await h.state.startBatch()
  assert.deepEqual(h.paid('trackedSend'), [])
})


test('node batch rows forward the approved invoice amount and fee ceiling', async ctx => {
  const h = harness(ctx, {type: 'lnd'})
  h.walletStore.wallets[0].connectionData = {trust: {mode: 'system'}, permissions: ['offchain:write', 'offchain:read']}
  await h.review([contact('ann', 'lightning'), contact('bob', 'lnurl', 'LNURL1BOB')], 1000)
  await quiet(() => h.state.startBatch())
  const pays = h.paid('payInvoice')
  assert.equal(pays.length, 2)
  for (const [, request] of pays) {
    assert.equal(request.amountSats, 1000)
    assert.equal(request.feeLimitSats, 10)
  }
})

test('a node payer cannot start a batch above what its channels can send now', async ctx => {
  const h = harness(ctx, { type: 'lnd', store: { nodePaymentLimits: async () => ({ send: 1500, receive: 0 }) } })
  await h.review([contact('ann', 'lightning'), contact('bob', 'lightning')], 1000)
  await Vue.nextTick()
  assert.equal(h.state.isOverNodeLimit, true, 'two rows of 1000 exceed 1500')
  assert.equal(h.state.canProceedFromAmount, false)
})

test('a silent payment contact is quoted and paid like a Bitcoin one, and only from a Spark wallet', async (ctx) => {
  const maria = contact('maria', 'silent_payment', 'sp1-maria')
  const h = harness(ctx, { provider: { getWithdrawalFeeQuote: async () => tiers('quote', 1900) } })
  await h.review([maria], 20_000)
  assert.equal(h.state.batchCost.ready, true)
  await quiet(() => h.state.startBatch())
  const { destinationAddress, amountSats, feeAmountSats } = h.paid('withdrawToL1')[0][1]
  assert.deepEqual([destinationAddress, amountSats, feeAmountSats], ['sp1-maria', 20_000, 1901])
  assert.equal(h.paid('payLightningAddress').length, 0)
  for (const type of ['arkade', 'lnbits', 'nwc']) assert.equal(harness(ctx, { type }).state.canSelectContact(maria), false, type)
})

test('a withdrawal the wallet marks as failed is a failed row, never a paid one', async (ctx) => {
  const h = harness(ctx, { provider: { getWithdrawalFeeQuote: async () => tiers('quote', 1900), withdrawToL1: async () => ({ requestId: 'request', status: 'failed' }) } })
  await h.review([contact('ben', 'bitcoin', 'bc1-ben')], 20_000)
  await quiet(() => h.state.startBatch())
  assert.deepEqual(h.state.paymentResults.map(row => row.status), ['failed'])
})

test('duplicate contact names keep independent selection and routine progress icons get spoken labels', (ctx) => {
  const { state } = harness(ctx);
  const first = { ...contact('first', 'lightning'), name: 'Maya' };
  const second = { ...contact('second', 'lightning'), name: ' MAYA ' };
  state.addressBookStore.entries = [first, second];
  assert.deepEqual([...state.duplicateIds].sort(), ['first', 'second']);
  state.toggleContact(first);
  state.toggleContact(second);
  state.toggleContact(first);
  assert.deepEqual(state.selectedContacts.map(c => c.id), ['second']);
  assert.equal(state.selectedContacts[0].address, second.address);
  assert.deepEqual(['pending', 'sending', 'success'].map(state.progressLabel), ['Waiting…', 'Sending…', 'Sent']);
  for (const status of ['failed', 'skipped', 'unconfirmed']) assert.equal(state.progressLabel(status), null);
});
