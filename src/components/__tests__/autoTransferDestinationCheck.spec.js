/**
 * Auto-Transfer setup: a typed Lightning address is checked the way a
 * transfer would pay it, so a rule is never saved for a destination that
 * will refuse every run. A service that will not take a payment without
 * details about the payer (LUD-18) is said at once: no one is there to give
 * them when the rule runs.
 *
 * The sheet's real script runs with its imports stubbed; the pay request is
 * read through the real request path (utils/lnurlPay.js) and the real
 * payer-details reading (utils/lud18.js).
 *
 * Run: node --test src/components/__tests__/autoTransferDestinationCheck.spec.js
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import * as autoTransfer from '../../utils/autoTransfer.js'
import * as lud18 from '../../utils/lud18.js'
import { PAY_REQUEST, failed, fakeService, lnurlPayWith, ok } from '../../utils/__tests__/lnurlPayFixtures.js'

const source = readFileSync(new URL('../autoTransfer/AutoTransferSheet.vue', import.meta.url), 'utf8')
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]

function sheet(get) {
  const deps = { '../../utils/autoTransfer.js': autoTransfer, '../../utils/lnurlPay.js': lnurlPayWith(get), '../../utils/lud18.js': lud18,
    '../../utils/autoTransferCopy.js': { formatSats: String } }
  const { code } = transformSync(script, { format: 'cjs', supported: { 'dynamic-import': false } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => deps[name] || {}, module, module.exports)
  return module.exports.default
}

async function problemWith(...answers) {
  const { get, asked } = fakeService(...answers)
  const problem = await sheet(get).methods.lightningAddressProblem.call({}, 'savings@hub.example')
  return { problem, asked }
}

test('an address that answers and asks nothing of the payer can be a destination', async () => {
  for (const payerData of [undefined, {}, { identifier: { mandatory: false } }, { name: { mandatory: false } }]) {
    const { problem, asked } = await problemWith(ok({ ...PAY_REQUEST, payerData }))
    assert.equal(problem, null, JSON.stringify(payerData))
    assert.equal(asked.length, 1, 'only the terms are read; nothing is paid')
    assert.equal(asked[0].url, 'https://hub.example/.well-known/lnurlp/savings')
  }
})

test('one that insists on details about the payer is said at once', async () => {
  for (const payerData of [{ identifier: { mandatory: true } }, { email: { mandatory: true } }, { auth: { mandatory: true, k1: 'ab' } }]) {
    assert.equal((await problemWith(ok({ ...PAY_REQUEST, payerData }))).problem, 'details', JSON.stringify(payerData))
  }
})

test('one that does not answer, or answers with something else, is silent', async () => {
  assert.equal((await problemWith(failed(404))).problem, 'silent')
  assert.equal((await problemWith(ok({ status: 'ERROR', reason: 'No such user' }))).problem, 'silent')
  assert.equal((await problemWith(ok({ tag: 'withdrawRequest' }))).problem, 'silent')
  const { get, asked } = fakeService()
  assert.equal(await sheet(get).methods.lightningAddressProblem.call({}, 'not an address'), 'silent')
  assert.equal(asked.length, 0)
})

test('the sheet says why, in the words a failed transfer would use', () => {
  const { computed } = sheet(() => {})
  const said = []
  const self = { candidateState: 'details', candidate: { address: 'savings@hub.example' }, reason: (problem, destination) => { said.push([problem, destination]); return problem }, $t: (x) => x }
  assert.equal(computed.candidateMessage.call(self), 'details')
  assert.deepEqual(said, [['details', { address: 'savings@hub.example' }]])
})

test('what would move to a Bitcoin address is named with its quoted fee, or not at all', async () => {
  const { computed, methods } = sheet(() => {})
  const vm = {
    draft: { walletId: 'shop', threshold: { sats: 1000 }, keep: null, feeSpeed: 'medium', destination: { kind: 'bitcoin', address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh' } },
    wallet: { id: 'shop', name: 'Shop', type: 'spark' }, route: 'bitcoin', paysOnchain: true, onchainFee: null, feeKey: 'medium', available: 3000,
    destinationLimits: { minSats: 294, maxSats: Infinity }, rateFor: () => 0, ctx: {},
    walletStore: { getDisplayBalance: () => ({ balance: 3000 }) },
    $t: (key, values) => `${key} ${values.amount ?? ''}`.trim(),
  }
  const answers = [{ totalFee: 1400 }, null]
  const said = []
  vm.autoTransfer = { bitcoinQuote: async () => answers.shift() || Promise.reject(new Error('no quote')) }
  for (let i = 0; i < 2; i++) {
    await methods.askFee.call(vm, 'medium')
    said.push(computed.preview.call(vm))
  }
  assert.deepEqual(said, ['{holds}, so about {amount} moves once it is on. 1600', '{name} holds {amount} now 3000.'])
  // An answer for a speed that was changed meanwhile is dropped.
  answers.push({ totalFee: 1400 })
  const asked = methods.askFee.call(vm, 'medium')
  vm.feeKey = 'high'
  await asked
  assert.equal(vm.onchainFee, null)
})

test('inspecting the destination keeps the draft intact and a replacement gets its own check', () => {
  const { methods, data } = sheet(() => {})
  const saved = { kind: 'bitcoin', address: 'original' }
  const vm = { ...methods, ...data(), draft: { destination: saved } }
  vm.openDestination()
  assert.equal(vm.addressOpen, true)
  assert.equal(vm.draft.destination, saved)
  vm.changeDestination()
  assert.equal(vm.addressOpen, false)
  assert.equal(vm.view, 'destination')
  const attempt = vm.candidateAttempt
  const replacement = { kind: 'bitcoin', address: 'replacement' }
  vm.choose(replacement)
  assert.equal(vm.draft.destination, replacement)
  assert.equal(vm.addressOpen, true)
  assert.ok(vm.candidateAttempt > attempt, 'an earlier paste can no longer replace the choice')
  assert.equal(saved.address, 'original')
  vm.reset()
  assert.equal(vm.addressOpen, false)
})
