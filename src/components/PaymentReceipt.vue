<template>
  <q-dialog :model-value="!!record && !blocked" maximized @update:model-value="open => { if (!open) close() }">
    <div v-if="record" class="receipt" data-audit="payment-receipt">
      <section aria-labelledby="receipt-title">
        <header>
          <button type="button" class="sheet-nav-icon" :aria-label="reviewing ? t('Back') : t('Close')" @click="reviewing ? reviewing = false : close()">
            <Icon :icon="reviewing ? 'tabler:chevron-left' : 'tabler:x'" width="22" />
          </button>
          <strong>{{ reviewing ? t('Review payment') : automatic ? t('Auto-Transfer') : t('Payment details') }}</strong>
        </header>

        <div aria-live="polite">
          <div class="symbol" :class="record.state">
            <Icon :icon="paid ? 'tabler:check' : failed ? 'tabler:x' : 'tabler:clock'" width="28" />
          </div>
          <h1 id="receipt-title">{{ reviewing ? t('Send another {amount}?', { amount: amount(draft) }) : title }}</h1>
          <template v-if="!reviewing">
            <div class="amount">{{ amount(record) }}</div>
            <div class="muted">{{ secondaryAmount(record) }}</div>
          </template>
          <p v-else>{{ risk }}</p>
        </div>

        <dl>
          <div>
            <dt>{{ t('To') }}</dt>
            <dd>
              <button v-if="shown.target.kind !== 'wallet'" type="button" class="destination" :aria-expanded="expanded" @click="expanded = !expanded">
                <span>{{ recipient }}</span>
                <Icon :icon="expanded ? 'tabler:chevron-up' : 'tabler:chevron-down'" width="16" />
              </button>
              <span v-else>{{ name(shown.target.value) }}</span>
              <small v-if="expanded" class="full" dir="ltr">{{ shown.target.value }}</small>
            </dd>
          </div>
          <div><dt>{{ t('From') }}</dt><dd>{{ name(shown.walletId) }}</dd></div>
          <div v-if="!reviewing"><dt>{{ t('When') }}</dt><dd>{{ when }}</dd></div>
          <template v-else>
            <div><dt>{{ t('New payment') }}</dt><dd>{{ amount(draft) }}<small>{{ secondaryAmount(draft) }}</small></dd></div>
            <template v-if="fee !== null">
              <div><dt>{{ t('Network fee') }}</dt><dd>{{ withLimit(fee) }}</dd></div>
              <div><dt>{{ t('Total for this payment') }}</dt><dd>{{ withLimit(draft.amountSats + fee) }}</dd></div>
            </template>
            <div v-else><dt>{{ t('Fee calculated when sending.') }}</dt></div>
          </template>
        </dl>

        <p v-if="!reviewing">{{ message }}</p>
        <footer v-if="reviewing">
          <button type="button" class="form-sheet-primary" @click="close">{{ t('Cancel') }}</button>
          <button type="button" class="separate" data-audit="approve-separate-payment" @click="approve">
            {{ t('Send another {amount}', { amount: amount(draft) }) }}
          </button>
        </footer>
        <footer v-else>
          <button type="button" class="form-sheet-primary" @click="history">{{ t('Check History') }}</button>
          <button v-if="canReview" type="button" data-audit="review-separate-payment" @click="reviewing = true">
            {{ t('Review another payment') }}
          </button>
          <button v-else type="button" @click="close">{{ t('Done') }}</button>
          <button v-if="!paid && !draft" type="button" @click="$emit('support')">{{ t('Report a problem') }}</button>
        </footer>
      </section>
    </div>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
import { useWalletStore } from '../stores/wallet'
import { useAddressBookStore } from '../stores/addressBook'
import { useOpenSendsStore } from '../stores/openSends'
import { isRawPaymentIdentifier, paymentDestinationLabel } from '../utils/paymentDestination.js'
import { formatFiatAmount, formatSatoshis } from '../utils/amountFormatting.js'
import { lnurlDomain } from '../utils/addressUtils.js'
import { SEEN } from '../services/trackedSend.js'

defineEmits(['support'])
const props = defineProps({ suspended: Boolean })
const { proxy } = getCurrentInstance()
// Looked up on each call: vue-i18n puts $t on the component after setup has run.
const t = (key, params) => proxy.$t(key, params)
const wallet = useWalletStore()
const contacts = useAddressBookStore()
const ledger = useOpenSendsStore()
const router = useRouter()
const expanded = ref(false)
const reviewing = ref(false)
const blocked = computed(() => props.suspended || wallet.isKioskRestricted)
const record = computed(() => ledger.receipt(ledger.presentation?.id))
const draft = computed(() => ledger.presentation?.draft)
const paid = computed(() => record.value?.state === SEEN.SETTLED)
const failed = computed(() => record.value?.state === SEEN.FAILED)
const automatic = computed(() => record.value?.context === 'auto-transfer')
const canReview = computed(() => !!draft.value && !paid.value && !failed.value && !blocked.value)
const shown = computed(() => reviewing.value && canReview.value ? draft.value : record.value)
const name = id => wallet.wallets.find(w => w.id === id)?.name || t('Wallet')
const bitcoin = sats => formatSatoshis(sats, wallet.useBip177Format)
// Exchange rates can move after a handover. Only a fixed payout is exact in fiat.
const prefersFiat = computed(() => !['sats', 'btc'].includes(wallet.denominationCurrency || 'sats'))
function estimate(sats) {
  const value = wallet.fiatValueOf(sats)
  return value ? '≈ ' + value : ''
}
function secondaryAmount(item) {
  if (item.payoutKey || (prefersFiat.value && estimate(item.amountSats))) return bitcoin(item.amountSats)
  return estimate(item.amountSats)
}
function amount(item) {
  if (!item.payoutKey) return (prefersFiat.value && estimate(item.amountSats)) || bitcoin(item.amountSats)
  const [currency, value] = item.payoutKey.split(':')
  return formatFiatAmount(Number(value), currency)
}
const when = computed(() => new Date(record.value.createdAt).toLocaleString(proxy.$i18n.locale, {
  dateStyle: 'medium', timeStyle: 'short',
}))
const recipient = computed(() => {
  const { value, kind } = shown.value.target
  const contact = contacts.findContactByAddress(value)
  if (contact?.name && !isRawPaymentIdentifier(contact.name) && contact.name.toLowerCase() !== value.toLowerCase()) return contact.name
  return kind === 'link' ? lnurlDomain(value) || t('Payment link') : paymentDestinationLabel(value, t)
})
const fee = computed(() => {
  const info = draft.value?.fee
  const sats = draft.value?.payoutKey ? info?.payoutSats : info?.sats
  return Number.isSafeInteger(sats) && sats >= 0 ? sats : null
})
const withLimit = sats => draft.value.fee.isLimit ? t('Up to {amount}', { amount: bitcoin(sats) }) : bitcoin(sats)
const title = computed(() => {
  if (paid.value) return automatic.value ? t('Transfer sent') : t('Payment sent')
  if (failed.value) return automatic.value ? t('Transfer failed') : t('Payment failed')
  return automatic.value ? t('Transfer not confirmed') : t('Payment not confirmed')
})
const message = computed(() => {
  if (paid.value) return t('Your wallet confirmed the payment went through.')
  if (failed.value) return t('Your wallet confirmed the payment didn’t go through.')
  if (canReview.value) return t('This payment may have gone through. If you send again, the recipient could get both payments.')
  if (automatic.value) return t('The money may have moved. Check History before sending it yourself. This rule will wait for confirmation.')
  return t('This payment may have gone through. Check History before you pay again, so you do not pay twice.')
})
const risk = computed(() => {
  const first = record.value
  const next = draft.value
  let total
  if (first.payoutKey || next.payoutKey) {
    if (!first.payoutKey || !next.payoutKey) return message.value
    const [code, a] = first.payoutKey.split(':')
    const [currency, b] = next.payoutKey.split(':')
    if (code !== currency) return message.value
    total = formatFiatAmount(Number(a) + Number(b), code)
  } else {
    total = amount({ amountSats: first.amountSats + next.amountSats })
  }
  return t('Your first payment of {first} may have gone through. If both go through, the recipient gets {total}.', {
    first: amount(first), total,
  })
})

function close() { ledger.dismiss() }
function approve() {
  if (reviewing.value && canReview.value) ledger.dismiss(true)
}
function history() {
  const id = record.value.id
  close()
  router.push({ path: '/transactions', query: { receipt: id } })
}

// If the wallet answers while the confirmation is visible, return to its
// receipt. Neither navigating away nor unlocking can approve a payment.
watch([record, canReview, blocked], ([item, , hidden]) => {
  reviewing.value = false
  expanded.value = false
  if (hidden || !item) close()
})
watch(() => router.currentRoute.value.fullPath, () => { if (ledger.presentation) close() })
watch(reviewing, () => { expanded.value = false })
onBeforeUnmount(close)
</script>

<style scoped>
.receipt {
  overflow-y: auto;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-family: 'Manrope', sans-serif;
  text-align: center;
  padding: calc(var(--safe-top, 0px) + 10px) 18px calc(var(--safe-bottom, 0px) + 20px);
}
section { width: min(100%, 460px); margin: auto; }
header { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; }
button { cursor: pointer; border: 0; background: none; color: inherit; font: inherit; }
button:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 3px; }
.symbol { display: grid; place-items: center; margin: clamp(16px, 5vh, 60px) auto 16px; border-radius: 50%; width: 60px; height: 60px; background: #c48c1426; color: #885900; }
.body--dark .symbol { color: #f5c451; }
.symbol.settled { background: var(--brand-accent-soft); color: var(--brand-accent-text); }
.symbol.failed { background: #e3515120; color: var(--q-negative); }
h1 { margin: 0; font: 800 22px/1.26 'Manrope', sans-serif; letter-spacing: -.025em; text-wrap: balance; }
.amount { margin-top: 8px; font-size: clamp(26px, 8vw, 38px); line-height: 1.3; font-weight: 800; letter-spacing: -.04em; overflow-wrap: anywhere; }
p, .muted, dt, small { color: var(--text-secondary); }
p { font-size: 15px; line-height: 1.5; margin: 16px auto; max-width: 36ch; text-wrap: pretty; }
dl { margin: 22px 0 16px; padding: 0 15px; border-radius: 18px; border: 1px solid var(--border-card); background: var(--bg-card); text-align: left; }
dl > div { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 8px 0; }
dl > div + div { border-top: 1px solid var(--border-card); }
dd { text-align: right; font-weight: 650; margin: 0; min-width: 0; overflow-wrap: anywhere; }
.destination { display: inline-flex; gap: 5px; align-items: center; text-align: right; min-height: 44px; max-width: 100%; }
small { display: block; font-size: 13px; font-weight: 500; }
.full { max-height: 120px; overflow-y: auto; user-select: text; }
footer { margin-top: 22px; display: grid; gap: 8px; }
footer button { min-height: 50px; border-radius: 14px; padding: 10px; font: 650 16px/1.3 'Manrope', sans-serif; }
footer .form-sheet-primary { background: var(--btn-primary-bg); color: var(--btn-primary-fg); }
.separate { border: 1px solid var(--border-card); }
</style>
