import * as paymentDestination from '../../utils/paymentDestination.js';
/** Exercise production Wallet controller methods with real volatile ownership. */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { createPinia, setActivePinia } from 'pinia'
import { usePaymentFlowStore } from '../../stores/paymentFlow.js'
import * as paymentPreferencesModule from '../../stores/paymentPreferences.js'
import * as payingWallets from '../../utils/payingWallets.js'
import * as walletCapabilities from '../../utils/walletCapabilities.js'
import * as brantaReview from '../../services/brantaVerification.js'

const source = readFileSync(new URL('../Wallet.vue', import.meta.url), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1]
const { code } = transformSync(source, { format: 'cjs', supported: { 'dynamic-import': false } })
const module = { exports: {} }
const { usePaymentPreferencesStore } = paymentPreferencesModule
const dependencies = {  '../utils/paymentDestination.js': paymentDestination,
 '../utils/payingWallets.js': payingWallets, '../utils/walletCapabilities.js': walletCapabilities,
  '../services/brantaVerification.js': brantaReview,
  '../stores/paymentPreferences': paymentPreferencesModule,
  '../utils/haptics.js': { haptics: { success() {} } },
  '../utils/fiatRates.js': { fiatRatesService: { convertSatsToFiat: async () => null } },
}
new Function('require', 'module', 'exports', code)(name => dependencies[name] || {}, module, module.exports)
const options = module.exports.default
const t = key => key
const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const controllers = []
beforeEach(() => {
  setActivePinia(createPinia())
  const values = new Map()
  globalThis.localStorage = {
    fail: false, getItem: key => values.get(key) || null,
    setItem(key, value) { if (this.fail) throw new Error('storage full'); values.set(key, value) },
  }
})
afterEach(() => { for (const vm of controllers.splice(0)) options.beforeUnmount.call(vm) })

function controller(input = {}, { readiness = Promise.resolve(), detected } = {}) {
  const paymentFlow = usePaymentFlowStore()
  paymentFlow.begin({ address: 'anna@example.com', name: 'Anna', amountSats: 25000, note: 'Pizza', ...input })
  const paymentPreferences = usePaymentPreferencesStore()
  const activeWallet = { id: 'home', name: 'Everyday', type: 'spark' }
  const walletStore = {
    wallets: [activeWallet, { id: 'travel', name: 'Travel', type: 'lnbits' }],
    activeWalletId: 'home', activeWallet, activeWalletType: 'spark',
    balances: { home: 100000, travel: 100000 }, connectionStates: {}, exitingWalletIds: [],
    whenHydrated: () => readiness,
    initialize: () => { throw new Error('recipient preparation must not wait for all provider connections') },
    getDisplayBalance: () => ({ known: true, balance: 100000, isCached: false }),
  }
  const payloads = [], resets = [], routes = []
  const vm = {
    ...options.methods,
    ...options.data.call({ paymentOnly: true }),
    identityStore: { nostrPubkeyHex: 'alice' }, paymentOnly: true, paymentIntent: paymentFlow.intent, paymentFlow, paymentPreferences, walletStore,
    pendingDestinationType: 'lightning', addressBookStore: { getEntryById: () => null },
    $t: t, $router: { push: value => routes.push(value), replace: value => routes.push(value), back: () => routes.push('back') },
    $refs: { sendSheetRef: { resetSlide: () => resets.push(true) } },
    recipientFromContact: (contact, fallback) => ({ name: contact?.name || fallback.fallbackName }),
    _stopDeliveryPoll() {}, stopBitcoinDepositPolling() {}, stopWithdrawMonitor() {}, stopMerchantCountdown() {}, cancelBrantaLookup() {},
    onPaymentDetected: detected || async function(payload) {
      payloads.push(payload)
      this.pendingPayment = { type: payload.type, address: payload.data }
      this.sendingWalletId = this.chooseSendingWalletId('lightning', payload.sendingWalletId)
      this.finishContextualPreparation(true)
    },
  }
  for (const key of ['contextualPaymentSheet', 'payerWalletId', 'payingAmountSats', 'payingWalletEntries', 'sendingWalletBlock', 'paymentSheetWalletCanPay', 'paymentSheetWalletNotice', 'isSparkL1Payment']) {
    Object.defineProperty(vm, key, { configurable: true, get: () => options.computed[key].call(vm) })
  }
  const prepare = vm.prepareContextualPayment
  vm.prepareContextualPayment = function() { return this.preparationPromise = prepare.call(this) }
  controllers.push(vm)
  return { vm, paymentFlow, paymentPreferences, walletStore, payloads, resets, routes,
    start: () => options.created.call(vm) }
}

const tick = async () => { await Promise.resolve(); await Promise.resolve() }

test('the sheet and stable preview exist immediately, while wallet readiness gates all resolver work', async () => {
  const ready = deferred()
  let lookups = 0
  const resolve = async () => { lookups += 1; return { address: 'lnbc1fresh', addressType: 'invoice', context: 'chat-context', contactId: 'anna-id' } }
  const { vm, start, payloads, routes } = controller({ fixedAmount: true, resolve }, { readiness: ready.promise })
  assert.equal(vm.showSendSheet, true)
  assert.equal(vm.preparationState, 'preparing')
  assert.deepEqual(vm.contextualPaymentSheet, { recipient: { name: 'Anna' }, amount: { mode: 'fixed', fixedSats: 25000 }, description: 'Pizza' })
  await start()
  assert.equal(lookups, 0)
  assert.deepEqual(payloads, [])
  assert.deepEqual(routes, [])
  ready.resolve()
  await vm.preparationPromise
  assert.equal(lookups, 1)
  assert.equal(vm.preparationState, 'ready')
  assert.equal(payloads[0].data, 'lnbc1fresh')
  assert.equal(payloads[0].type, 'lightning_invoice')
  assert.equal(payloads[0].firstParty, true)
  assert.equal(payloads[0].paymentContactId, 'anna-id')
  assert.equal(payloads[0].paymentContext, 'chat-context')
  assert.deepEqual(payloads[0].prefill, { amountSats: 25000, note: 'Pizza', payout: null })
})

test('cancelling before readiness prevents lookup and cannot reopen the origin payment', async () => {
  const ready = deferred()
  let lookups = 0
  const { vm, start, payloads, paymentFlow, routes } = controller({ resolve: async () => { lookups += 1; return { address: 'lnbc1late' } } }, { readiness: ready.promise })
  await start()
  vm.onSendSheetCancel()
  ready.resolve()
  await vm.preparationPromise
  assert.equal(lookups, 0)
  assert.equal(vm.showSendSheet, false)
  assert.equal(vm.pendingPayment, null)
  assert.equal(paymentFlow.active, false)
  assert.deepEqual(payloads, [])
  assert.deepEqual(routes, [])
})

test('cancelled, replaced and unmounted controllers ignore a resolver that finishes late', async () => {
  for (const abandon of ['cancel', 'supersede', 'unmount']) {
    const response = deferred()
    const { vm, start, payloads, paymentFlow } = controller({ resolve: () => response.promise })
    await start(); await tick()
    const old = vm.paymentIntent
    if (abandon === 'cancel') vm.onSendSheetCancel()
    if (abandon === 'supersede') paymentFlow.begin({ address: 'bob@example.com' })
    if (abandon === 'unmount') options.beforeUnmount.call(vm)
    response.resolve({ address: 'lnbc1late', addressType: 'invoice' })
    await vm.preparationPromise
    assert.deepEqual(payloads, [], abandon)
    assert.equal(vm.preparationError, '', abandon)
    if (abandon !== 'unmount') assert.equal(old.signal.aborted, true)
  }
})

test('a retry owns its own attempt; an earlier rejection cannot replace its ready result', async () => {
  const first = deferred(), second = deferred()
  let lookups = 0
  const { vm, start, payloads } = controller({ resolve: () => (++lookups === 1 ? first.promise : second.promise) })
  await start(); await tick()
  const original = vm.preparationPromise
  const retry = vm.prepareContextualPayment()
  await tick()
  second.resolve({ address: 'lnbc1retry', addressType: 'invoice' })
  await retry
  assert.equal(vm.preparationState, 'ready')
  first.reject(new Error('earlier attempt failed'))
  await original
  assert.equal(vm.preparationState, 'ready')
  assert.equal(vm.preparationError, '')
  assert.deepEqual(payloads.map(payload => payload.data), ['lnbc1retry'])
})

test('failed readiness or resolution becomes a brief retry message inside the existing sheet', async () => {
  for (const failure of ['readiness', 'resolver']) {
    const ready = deferred()
    const { vm, start, payloads } = controller({ resolve: async () => { throw new Error('private service detail') } }, { readiness: ready.promise })
    await start()
    if (failure === 'readiness') ready.reject(new Error('wallet details'))
    else ready.resolve()
    await vm.preparationPromise
    assert.equal(vm.preparationState, 'error')
    assert.equal(vm.preparationError, 'Please try again in a moment.')
    assert.equal(vm.showSendSheet, true)
    assert.deepEqual(payloads, [])
  }
})

test('a default wallet that is gone is forgotten; a blocked one stays selected; an explicit choice wins and Home stays unchanged', async () => {
  const { vm, paymentPreferences, walletStore, start } = controller()
  paymentPreferences.setPreferred('removed')
  // A stale id never names the paying wallet, and is cleared once the saved wallets are known.
  assert.equal(vm.chooseSendingWalletId('lightning'), 'home')
  walletStore.hydrated = true
  await start(); await vm.preparationPromise
  assert.equal(paymentPreferences.preferredWalletId, null)
  assert.equal(paymentPreferences.shouldPrompt, true, 'the offer may be made again')
  assert.equal(vm.chooseSendingWalletId('lightning', 'travel'), 'travel')
  paymentPreferences.setPreferred('travel')
  walletStore.connectionStates.travel = { connected: false, error: 'offline' }
  vm.pendingPayment = { type: 'lightning_invoice', amount: 25000 }
  vm.sendingWalletId = vm.chooseSendingWalletId('lightning')
  assert.equal(vm.sendingWalletId, 'travel')
  assert.equal(vm.paymentSheetWalletCanPay, false)
  assert.equal(vm.paymentSheetWalletNotice, '')
  assert.equal(vm.chooseSendingWalletId('lightning', 'home'), 'home')
  assert.equal(paymentPreferences.preferredWalletId, 'travel')
  assert.equal(walletStore.activeWalletId, 'home')
})

test('a default wallet that cannot reach this kind of destination steps aside, and one line says who pays', () => {
  const { vm, paymentPreferences, walletStore } = controller()
  paymentPreferences.setPreferred('travel')
  vm.pendingDestinationType = 'spark_address'
  vm.pendingPayment = { type: 'spark_address', amount: 25000 }
  vm.sendingWalletId = vm.chooseSendingWalletId('spark_address')
  assert.equal(vm.sendingWalletId, 'home', 'the automatic pick pays')
  assert.equal(vm.paymentSheetWalletCanPay, true)
  assert.equal(vm.paymentSheetWalletNotice, "{wallet} can't make this payment. {other} pays this time.")
  assert.equal(paymentPreferences.preferredWalletId, 'travel', 'the preference itself is kept')
  // The person picks for themselves: nothing left to explain.
  vm.sendingWalletPicked = true
  assert.equal(vm.paymentSheetWalletNotice, '')
  vm.sendingWalletPicked = false
  // A destination the default wallet can pay: it pays, without a line.
  vm.pendingDestinationType = 'lightning'
  vm.pendingPayment = { type: 'lightning_invoice', amount: 25000 }
  vm.sendingWalletId = vm.chooseSendingWalletId('lightning')
  assert.equal(vm.sendingWalletId, 'travel')
  assert.equal(vm.paymentSheetWalletNotice, '')
  // The default wallet's emergency exit is under way: it sits out, and the line says so.
  walletStore.exitingWalletIds = ['travel']
  vm.sendingWalletId = vm.chooseSendingWalletId('lightning')
  assert.equal(vm.sendingWalletId, 'home')
  assert.equal(vm.paymentSheetWalletNotice, '{wallet} has an emergency exit running. {other} pays this time.')
  walletStore.exitingWalletIds = []
})

test('picking a wallet in the sheet is remembered for the default offer; a refused pick is not', () => {
  const { vm } = controller()
  vm.pendingPayment = { type: 'lightning_invoice', amount: 25000 }
  vm.sendingWalletId = 'home'
  assert.equal(vm.sendingWalletPicked, false)
  vm.onSendingWalletChange('unknown')
  assert.equal(vm.sendingWalletPicked, false)
  vm.onSendingWalletChange('travel')
  assert.equal(vm.sendingWalletId, 'travel')
  assert.equal(vm.sendingWalletPicked, true)
})

function readyToConfirm() {
  const state = controller()
  state.vm._preparationAttempt = 1
  state.vm.preparationState = 'ready'
  state.vm.pendingPayment = { type: 'lightning_invoice', amount: 25000 }
  state.vm.sendingWalletId = 'home'
  state.paymentFlow.setStage(state.vm.paymentIntent.id, 'ready')
  return state
}

test('confirm locks ownership synchronously before executor awaits; duplicate tap and Cancel cannot interrupt', async () => {
  const { vm, paymentFlow, resets } = readyToConfirm()
  const executor = deferred()
  let sends = 0
  vm.confirmPayment = () => { sends += 1; return executor.promise }
  const sent = vm.onSendSheetConfirm({ amountSats: 25000, comment: 'Pizza' })
  assert.equal(paymentFlow.committed, true)
  assert.equal(paymentFlow.stage, 'sending')
  await vm.onSendSheetConfirm({ amountSats: 25000 })
  vm.onSendSheetCancel()
  assert.equal(sends, 1)
  assert.equal(vm.showSendSheet, true)
  assert.equal(vm.paymentAmount, '25000')
  executor.resolve()
  await sent
  assert.equal(paymentFlow.stage, 'ready', 'an early executor return releases the lock for retry')
  assert.equal(resets.length, 1)
})

test('early PIN/validation return and thrown executor release ownership without losing payment draft', async () => {
  for (const throws of [false, true]) {
    const { vm, paymentFlow } = readyToConfirm()
    const draft = vm.pendingPayment
    vm.confirmPayment = async () => { if (throws) throw new Error('provider exception') }
    const result = vm.onSendSheetConfirm({ amountSats: 25000, comment: 'Keep me', payout: { code: 'KES', amount: 5 } })
    if (throws) await assert.rejects(result)
    else await result
    assert.equal(paymentFlow.stage, 'ready')
    assert.equal(paymentFlow.committed, false)
    assert.equal(vm.pendingPayment, draft)
    assert.equal(vm.paymentComment, 'Keep me')
    assert.deepEqual(vm.sendPayout, { code: 'KES', amount: 5 })
  }
})

test('successful payment keeps ownership for its receipt instead of reopening another send', async () => {
  const { vm, paymentFlow } = readyToConfirm()
  vm.confirmPayment = async () => { vm.pendingPayment = null; vm.showSendSuccess = true }
  await vm.onSendSheetConfirm({ amountSats: 25000 })
  assert.equal(paymentFlow.stage, 'complete')
  assert.equal(paymentFlow.begin({ address: 'bob@example.com' }), false)
  vm.returnAfterPayment()
  assert.equal(paymentFlow.active, false)
})

test('on-chain submission locks while pending, then releases only after the submission succeeds', async () => {
  for (const succeeds of [false, true]) {
    const { vm, paymentFlow } = readyToConfirm()
    const submitted = deferred()
    Object.defineProperty(vm, 'isSparkL1Payment', { value: true })
    vm.executeSparkL1Withdrawal = async amount => {
      assert.equal(amount, 25000)
      await submitted.promise
      if (succeeds) vm.pendingPayment = null
    }
    const sending = vm.onSendSheetConfirm({ amountSats: 25000 })
    assert.equal(paymentFlow.committed, true)
    submitted.resolve()
    await sending
    assert.equal(paymentFlow.active, !succeeds)
    assert.equal(paymentFlow.stage, succeeds ? 'idle' : 'ready')
  }
})

test('confirmation refuses a preparing, unavailable or stale payment before invoking the executor', async () => {
  for (const blockedBy of ['preparing', 'unavailable', 'stale', 'quoting']) {
    const { vm, paymentFlow } = readyToConfirm()
    let sends = 0
    vm.confirmPayment = async () => { sends += 1 }
    if (blockedBy === 'preparing') vm.preparationState = 'preparing'
    if (blockedBy === 'unavailable') vm.sendingWalletId = 'removed'
    if (blockedBy === 'quoting') vm.isEstimatingFee = true
    if (blockedBy === 'stale') paymentFlow.begin({ address: 'bob@example.com' })
    await vm.onSendSheetConfirm({ amountSats: 25000 })
    assert.equal(sends, 0, blockedBy)
    assert.equal(paymentFlow.committed, false, blockedBy)
  }
})

test('a default-wallet popup keeps a failed save open and lets the user retry', () => {
  const { vm, paymentPreferences, paymentFlow } = readyToConfirm()
  vm._paymentIdentity = 'alice'
  paymentPreferences.initialize()
  vm.defaultWalletCandidate = { id: 'travel', name: 'Travel' }
  vm.showDefaultWalletPrompt = true
  paymentFlow.setStage(vm.paymentIntent.id, 'choosing-default')
  globalThis.localStorage.fail = true
  assert.equal(vm.savePaymentWalletPreference('travel'), false)
  assert.equal(paymentPreferences.preferredWalletId, null)
  assert.equal(vm.showDefaultWalletPrompt, true)
  assert.equal(vm.walletPreferenceError, "Couldn't save this choice. Try again.")
  globalThis.localStorage.fail = false
  assert.equal(vm.savePaymentWalletPreference('travel'), true)
  assert.equal(paymentPreferences.preferredWalletId, 'travel')
  assert.equal(vm.showDefaultWalletPrompt, false)
  assert.equal(vm.walletPreferenceError, '')
})


test('Home shortcuts cannot stack over a contextual payment', () => {
  assert.equal(options.computed.openActionWouldInterrupt.call({ paymentFlow: { active: true } }), true)
})

test('a changed identity cannot announce or save the old payment under its signer', () => {
  const { vm, paymentFlow } = controller()
  vm._paymentIdentity = 'alice'
  vm.identityStore.nostrPubkeyHex = 'carol'
  assert.equal(vm.isPaymentIdentityCurrent(), false)
  // The EventBus dependency deliberately has no emit: a changed identity
  // must return before touching it. The money/receipt owner remains current.
  vm.emitPaymentSent({ context: 'chat:alice-bob', amountSats: 500 })
  assert.equal(paymentFlow.active, true)
  vm.onSendSaveContactClicked()
  assert.equal(vm.showSaveContactDialog, false)
  assert.equal(paymentFlow.active, false)
})


async function successfulPayment(input = {}, status = 'completed', { picked = true } = {}) {
  const h = controller(input)
  await h.start(); await h.vm.preparationPromise
  h.vm.sendingWalletId = 'travel'
  h.vm.sendingWalletPicked = picked
  await h.vm.openSendSuccess({ amount: 500, recipient: 'Anna', status })
  h.paymentFlow.setStage(h.vm.paymentIntent.id, 'complete')
  return h
}

test('the default question waits until the successful receipt is fully hidden and remembers the actual payer', async () => {
  const { vm, paymentFlow, walletStore } = await successfulPayment()
  assert.equal(vm.showDefaultWalletPrompt, false)
  assert.deepEqual(vm.defaultWalletCandidate, { id: 'travel', name: 'Travel', type: 'lnbits' })
  vm.sendingWalletId = null // the executor clears it behind the receipt
  walletStore.activeWalletId = 'home'
  vm.onSendSuccessClosed()
  assert.equal(vm.showDefaultWalletPrompt, false, 'no overlapping dialogs during the receipt transition')
  assert.equal(paymentFlow.stage, 'choosing-default')
  vm.onSendFollowupHidden()
  assert.equal(vm.showDefaultWalletPrompt, true)
  options.watch.isSendingPayment.call(vm, false)
  assert.equal(paymentFlow.stage, 'choosing-default', 'late balance refresh cannot downgrade the optional popup to ready')
  vm.dismissDefaultWalletPrompt()
  assert.equal(vm.paymentPreferences.promptDismissed, true)
  assert.equal(vm.paymentPreferences.preferredWalletId, null)
  vm.returnAfterPayment() // popup hide transition finished
  assert.equal(paymentFlow.active, false)
})

test('pending, explicit-wallet, automatic-pick and already-answered payments do not ask the default question', async () => {
  for (const reason of ['pending', 'explicit', 'answered', 'identity', 'deleted', 'automatic']) {
    const { vm, paymentPreferences, paymentFlow, walletStore } = await successfulPayment(reason === 'explicit' ? { walletId: 'travel' } : {}, reason === 'pending' ? 'pending' : 'completed', { picked: reason !== 'automatic' })
    if (reason === 'answered') paymentPreferences.dismissPrompt()
    if (reason === 'identity') vm.identityStore.nostrPubkeyHex = 'carol'
    if (reason === 'deleted') walletStore.wallets = [walletStore.wallets[0]]
    vm.onSendSuccessClosed(); vm.onSendFollowupHidden()
    assert.equal(vm.showDefaultWalletPrompt, false, reason)
    assert.equal(paymentFlow.active, false, reason)
  }
})

test('tapping beside the default popup decides nothing: it closes, and the offer may be made again', async () => {
  const { vm, paymentFlow } = await successfulPayment()
  vm.onSendSuccessClosed(); vm.onSendFollowupHidden()
  assert.equal(vm.showDefaultWalletPrompt, true)
  vm.postponeDefaultWalletPrompt()
  assert.equal(vm.showDefaultWalletPrompt, false)
  assert.equal(vm.paymentPreferences.promptDismissed, false)
  assert.equal(vm.paymentPreferences.preferredWalletId, null)
  assert.equal(vm.paymentPreferences.shouldPrompt, true)
  vm.returnAfterPayment() // popup hide transition finished
  assert.equal(paymentFlow.active, false)
})

test('Home has no lease: a second confirm before the executor is busy is ignored', async () => {
  const { vm } = readyToConfirm()
  vm.paymentOnly = false
  const executor = deferred()
  let sends = 0
  vm.confirmPayment = () => { sends += 1; return executor.promise }
  const first = vm.onSendSheetConfirm({ amountSats: 25000 })
  await vm.onSendSheetConfirm({ amountSats: 25000 })
  assert.equal(sends, 1)
  executor.resolve()
  await first
  // Released afterwards: a payment that returned early can be confirmed again.
  await vm.onSendSheetConfirm({ amountSats: 25000 })
  assert.equal(sends, 2)
})

test('the identity in use cannot change while a payment is being sent, and can the moment that send has ended', async () => {
  const { useIdentityStore } = await import('../../stores/identity.js')
  const identity = useIdentityStore()
  const mine = 'a'.repeat(64), other = 'b'.repeat(64)
  identity.$patch({ bootstrapped: true, nostrPubkeyHex: mine,
    externalIdentities: [{ id: 'x1', kind: 'nip07', pubkeyHex: other, npub: 'npub1other', nip05Handles: [] }] })
  const { vm, paymentFlow } = readyToConfirm()
  const wallet = deferred()
  // What the chat is told when the send ends, and under which identity.
  const told = []
  vm.confirmPayment = async () => { await wallet.promise; told.push(identity.nostrPubkeyHex) }
  const sending = vm.onSendSheetConfirm({ amountSats: 25000 })
  assert.equal(paymentFlow.paymentBeingSent, true)
  assert.throws(() => identity.switchToExternalIdentity('x1'), { code: 'IDENTITY_WAITS_FOR_PAYMENT' })
  await assert.rejects(identity.reset(), { code: 'IDENTITY_WAITS_FOR_PAYMENT' })
  // The page that sent it is torn down: the send is still running, so the identity still waits.
  options.beforeUnmount.call(vm)
  assert.equal(paymentFlow.paymentBeingSent, true)
  wallet.resolve()
  await sending
  assert.deepEqual(told, [mine], 'the payment ended under the identity that started it')
  assert.equal(paymentFlow.paymentBeingSent, false)
  identity.switchToExternalIdentity('x1')
  assert.equal(identity.nostrPubkeyHex, other)
})

test('Save Contact finishes before the default popup, and cancellation cannot reopen it', async () => {
  const { vm, paymentFlow } = await successfulPayment()
  vm.onSendSaveContactClicked()
  vm.onSendFollowupHidden()
  assert.equal(vm.showDefaultWalletPrompt, false)
  vm.showSaveContactDialog = false
  options.watch.showSaveContactDialog.call(vm, false, true)
  assert.equal(vm.showDefaultWalletPrompt, false)
  assert.equal(paymentFlow.stage, 'choosing-default')
  paymentFlow.cancel() // navigation, lock, or another intent supersedes the optional question
  vm.onSendFollowupHidden()
  assert.equal(vm.showDefaultWalletPrompt, false)
  assert.equal(vm.paymentPreferences.promptDismissed, false, 'automatic dismissal is not a user choice')
})

test('the only wallet failed to connect: the sheet offers Try again, which connects it, and never "choose another"', async () => {
  const { vm, walletStore } = controller()
  for (const key of ['sendingWalletRetryable', 'paymentSheetWalletHint']) {
    Object.defineProperty(vm, key, { configurable: true, get: () => options.computed[key].call(vm) })
  }
  walletStore.wallets = [walletStore.activeWallet]
  walletStore.connectionStates.home = { connected: false, error: 'offline' }
  vm.pendingPayment = { type: 'lightning_invoice', amount: 25000 }
  vm.sendingWalletId = 'home'
  assert.deepEqual([vm.paymentSheetWalletCanPay, vm.sendingWalletRetryable], [false, true])
  assert.equal(vm.paymentSheetWalletHint, "This wallet isn't available right now. Try again in a moment.")
  // Try again connects that wallet; whether it can pay follows from the store's state.
  const connected = []
  walletStore.ensureWalletConnectedForTransfer = async id => { connected.push(id); walletStore.connectionStates.home = { connected: true, error: null } }
  await vm.retrySendingWallet()
  assert.deepEqual(connected, ['home'])
  assert.deepEqual([vm.paymentSheetWalletCanPay, vm.sendingWalletRetryable, vm.walletReconnecting], [true, false, false])
})

test('a cancelled or stale spending check never reaches either payment executor', async () => {
  for (const change of ['cancel', 'wallet', 'payment', 'closed', 'approved', 'l1']) {
    const { vm, walletStore, paymentFlow, resets } = readyToConfirm()
    const unlock = deferred()
    let prompts = 0
    walletStore.walletProtection = 'sending'
    walletStore.authorizeSpending = () => { prompts++; return unlock.promise }
    vm.sendSheetCommitGate = true
    const sends = []
    vm.confirmPayment = async () => sends.push('approved')
    vm.executeSparkL1Withdrawal = async () => sends.push('l1')
    Object.defineProperty(vm, 'isSparkL1Payment', { value: change === 'l1' })
    const sending = vm.onSendSheetConfirm({ amountSats: 25000 })
    await vm.onSendSheetConfirm({ amountSats: 25000 })
    assert.deepEqual(sends, [])
    assert.equal(prompts, 1)
    if (change === 'wallet') vm.sendingWalletId = 'travel'
    if (change === 'payment') vm.pendingPayment = { ...vm.pendingPayment }
    if (change === 'closed') vm.showSendSheet = false
    unlock.resolve(change !== 'cancel')
    await sending
    assert.deepEqual(sends, ['approved', 'l1'].includes(change) ? [change] : [])
    assert.equal(paymentFlow.stage, 'ready')
    if (change === 'cancel') assert.equal(resets.length, 1)
  }
})
