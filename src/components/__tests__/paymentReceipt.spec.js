/**
 * The payment review runs mounted, with the app's own vue-i18n setup: a
 * second payment to the same recipient waits for the answer given here, so
 * a review that does not open leaves that payment on "Sending…" for good.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as Vue from 'vue'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import enUS from '../../i18n/en-US/index.js'
import { useOpenSendsStore } from '../../stores/openSends.js'
import * as amountFormatting from '../../utils/amountFormatting.js'
import * as paymentDestination from '../../utils/paymentDestination.js'
import * as addressUtils from '../../utils/addressUtils.js'
import { SEEN } from '../../services/trackedSend.js'

const file = readFileSync(new URL('../PaymentReceipt.vue', import.meta.url), 'utf8')
const { descriptor } = parse(file)
const { code } = transformSync(compileScript(descriptor, { id: 'receipt-test', inlineTemplate: true }).content, { format: 'cjs' })

const element = (tag) => ({ tag, props: {}, children: [] })
const renderer = Vue.createRenderer({
  createElement: element, createText: (text) => ({ text }), createComment: () => ({}),
  insert(node, parent, anchor) {
    node.parent = parent
    const at = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(at < 0 ? parent.children.length : at, 0, node)
  },
  remove(node) { node.parent.children = node.parent.children.filter((child) => child !== node) },
  setElementText(node, text) { node.children = [{ text, parent: node }] },
  setText(node, text) { node.text = text },
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent.children[node.parent.children.indexOf(node) + 1] || null,
  patchProp(node, key, _old, value) { node.props[key] = value },
})
const textOf = (node) => (node.text || '') + (node.children || []).map(textOf).join(' ')
const find = (node, match) => match(node) ? node : (node.children || []).map((child) => find(child, match)).find(Boolean)
const audit = (name) => (node) => node.props?.['data-audit'] === name

function mount() {
  setActivePinia(createPinia())
  const wallet = Vue.reactive({
    isKioskRestricted: false, useBip177Format: false, denominationCurrency: 'sats',
    wallets: [{ id: 'main', name: 'Main' }], fiatValueOf: () => '',
  })
  const modules = {
    vue: Vue,
    'vue-router': { useRouter: () => ({ currentRoute: Vue.ref({ fullPath: '/' }), push() {} }) },
    '@iconify/vue': { Icon: { render: () => null } },
    '../stores/wallet': { useWalletStore: () => wallet },
    '../stores/addressBook': { useAddressBookStore: () => ({ findContactByAddress: () => null }) },
    '../stores/openSends': { useOpenSendsStore },
    '../utils/paymentDestination.js': paymentDestination,
    '../utils/amountFormatting.js': amountFormatting,
    '../utils/addressUtils.js': addressUtils,
    '../services/trackedSend.js': { SEEN },
  }
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => modules[name] ?? assert.fail(`unexpected import ${name}`), module, module.exports)
  const app = renderer.createApp(module.exports.default)
  app.use(createI18n({ legacy: true, locale: 'en-US', messages: { 'en-US': enUS } }))
  app.component('q-dialog', { props: ['modelValue', 'maximized'], setup: (props, { slots }) => () => (props.modelValue ? slots.default() : null) })
  const root = element('root')
  app.mount(root)
  return { root, ledger: useOpenSendsStore(), app }
}

const send = (amountSats) => ({ walletId: 'main', walletType: 'spark', target: { kind: 'spark', value: 'spark1recipient' }, amountSats, context: 'send' })
const press = async (root, name) => { find(root, audit(name)).props.onClick(); await Vue.nextTick() }

test('a second payment to the same recipient asks first, and goes ahead only once approved', async () => {
  const { root, ledger, app } = mount()
  const open = ledger.begin(send(210))
  ledger.keep(open.id)

  const answer = ledger.review(open, send(220))
  await Vue.nextTick()
  assert.match(textOf(root), /Payment not confirmed/)
  await press(root, 'review-separate-payment')
  assert.match(textOf(root), /Send another 220\ssats\?/)
  assert.match(textOf(root), /the recipient gets 430\ssats/)
  await press(root, 'approve-separate-payment')
  assert.equal(await answer, true)
  assert.equal(find(root, audit('payment-receipt')), undefined, 'the review closed')
  app.unmount()
})

test('closing the review sends nothing', async () => {
  const { root, ledger, app } = mount()
  const open = ledger.begin(send(210))
  ledger.keep(open.id)
  const answer = ledger.review(open, send(220))
  await Vue.nextTick()
  find(root, (node) => node.tag === 'button' && node.props['aria-label'] === 'Close').props.onClick()
  assert.equal(await answer, false)
  app.unmount()
})
