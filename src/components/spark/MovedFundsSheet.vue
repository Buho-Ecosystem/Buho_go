<!--
  MovedFundsSheet: Bitcoin of this wallet that took a detour over the Bitcoin
  network. It answers, in this order: whose is it, how much, is something
  wrong, what do I do. It keeps up with the wallet: after the tap the same
  sheet says the money is on its way. Why it happened and the exact figures wait behind
  "What happened?". The amount is a round "about": the fee for adding it to
  the balance is only known once it has arrived.
-->
<template>
  <q-dialog :model-value="modelValue" position="bottom" :persistent="sending" @update:model-value="$emit('update:modelValue', $event)" @before-show="reset">
    <section v-if="shown" class="info-sheet moved-sheet" :aria-labelledby="titleId">
      <div class="form-sheet-grabber" aria-hidden="true" />
      <div class="info-sheet-bar">
        <button type="button" class="info-sheet-done" :disabled="sending" @click="$emit('update:modelValue', false)">{{ asks ? $t('Not now') : $t('Done') }}</button>
      </div>

      <header class="info-sheet-hero">
        <span class="moved-sheet__icon" aria-hidden="true"><Icon icon="tabler:arrow-loop-left" width="28" height="28" /></span>
        <h2 :id="titleId">{{ title }}</h2>
        <div class="moved-sheet__amount">{{ $t('about {amount}', { amount: roundAmount(shown.arrivesSat ?? shown.amountSat) }) }}</div>
        <div v-if="hasFee" class="moved-sheet__after">{{ afterFees }}</div>
        <p class="moved-sheet__lead">{{ lead }}</p>
      </header>

      <p v-if="problem" class="form-sheet-error moved-sheet__problem" role="alert">{{ problem }}</p>
      <button v-if="asks" type="button" class="form-sheet-primary moved-sheet__button" :disabled="sending" :aria-busy="sending" @click="bringBack">
        <q-spinner v-if="sending" size="18px" />
        <template v-else>{{ $t('Get it back') }}</template>
      </button>

      <button type="button" class="moved-sheet__why" :aria-expanded="explained" @click="explained = !explained">
        {{ $t('What happened?') }}
        <Icon icon="tabler:chevron-down" width="16" height="16" :class="{ 'is-open': explained }" />
      </button>
      <div v-if="explained" class="moved-sheet__details">
        <p>{{ $t('As a precaution, Spark sometimes moves a piece of a balance to the Bitcoin network. Nobody took it and no payment went wrong. It only has to be added to your balance again.') }}</p>
        <dl v-if="hasFee">
          <div><dt>{{ $t('Took the detour') }}</dt><dd>{{ amount(shown.amountSat) }}</dd></div>
          <div><dt>{{ $t('Network fees') }}</dt><dd>− {{ amount(shown.feeSat) }}</dd></div>
          <div class="is-total"><dt>{{ $t('Comes back') }}</dt><dd>{{ amount(shown.arrivesSat) }}</dd></div>
        </dl>
        <p v-if="hasFee">{{ $t('Adding it to your balance costs a small fee at the end, so the amount above says "about".') }}</p>
      </div>
    </section>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, ref } from 'vue'
import { Icon } from '@iconify/vue'
import { useMovedFundsStore } from '../../stores/movedFunds'
import { useWalletStore } from '../../stores/wallet'
import { movedFundsDriver } from '../../services/movedFunds.js'
import { fiatRatesService } from '../../utils/fiatRates.js'
import { formatAmount, formatFiatAmount, formatRoundAmount } from '../../utils/amountFormatting.js'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  walletId: { type: String, default: '' },
  /** What there is to say (MovedFundsLine), null once the money is back. */
  view: { type: Object, default: null },
})
defineEmits(['update:modelValue'])

// vue-i18n runs in legacy mode: translate only inside computeds and handlers.
const { proxy } = getCurrentInstance()
const wallets = useWalletStore()
const moved = useMovedFundsStore()

const titleId = `moved-funds-${proxy.$.uid}`
const sending = ref(false)
const problem = ref('')
const explained = ref(false)

/** The last thing said stays readable while the sheet slides away. */
const shown = computed((before) => props.view || before)
const asks = computed(() => shown.value.kind === 'ask')
/** What only waits has no fee yet. */
const hasFee = computed(() => shown.value.arrivesSat != null)
const bip177 = computed(() => wallets.useBip177Format !== false)
const amount = (sats) => formatAmount(sats, bip177.value)
const roundAmount = (sats) => formatRoundAmount(sats, bip177.value)

const title = computed(() => shown.value.kind === 'coming' ? proxy.$t('Your Bitcoin is coming back') : proxy.$t('This Bitcoin is yours'))
const lead = computed(() => ({
  ask: proxy.$t('It took a detour and is missing from your balance right now. One tap brings it back. Your payments are not affected.'),
  coming: proxy.$t("It took a detour and is usually back in your balance in about an hour. You don't need to do anything, and your payments are not affected."),
  waiting: proxy.$t("It took a detour and is missing from your balance. Network fees are too high right now to bring it back, so BuhoGO waits for lower ones. You don't need to do anything, and your payments are not affected."),
}[shown.value.kind]))
const afterFees = computed(() => {
  const fee = amount(shown.value.feeSat)
  const code = wallets.preferredFiatCurrency || 'USD'
  const value = fiatRatesService.convertSatsToFiatSync(shown.value.arrivesSat, code)
  return value == null
    ? proxy.$t('after {fee} in network fees', { fee })
    : proxy.$t('{fiat}, after {fee} in network fees', { fiat: formatFiatAmount(value, code), fee })
})

async function bringBack() {
  const offer = moved.offerFor(props.walletId)
  if (sending.value || !offer) return
  sending.value = true
  problem.value = ''
  try {
    await movedFundsDriver().bringBack(props.walletId, offer)
    explained.value = false
  } catch (error) {
    console.warn('moved funds not sent:', error?.message || error)
    problem.value = proxy.$t('Nothing was lost. You can try again.')
  } finally {
    sending.value = false
  }
}

function reset() {
  problem.value = ''
  explained.value = false
}
</script>

<style scoped>
.moved-sheet__icon {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  margin-bottom: 8px;
  border-radius: 50%;
  background: var(--brand-accent-soft);
  color: var(--brand-accent-text);
}
.moved-sheet__amount {
  margin-top: 10px;
  font-size: 32px;
  font-weight: 800;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  color: var(--brand-accent-text);
}
.moved-sheet__after {
  font-size: 14px;
  color: var(--text-secondary);
}
.moved-sheet__lead { margin-top: 8px; }
.moved-sheet__problem { margin: 14px 4px 0; text-align: center; }
.moved-sheet__button { width: 100%; margin-top: 24px; }
.moved-sheet__why {
  display: inline-flex;
  align-items: center;
  align-self: center;
  gap: 4px;
  min-height: 44px;
  margin-top: 8px;
  padding: 0 12px;
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: 500 14px 'Manrope', sans-serif;
  cursor: pointer;
}
.moved-sheet__why:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: -4px; border-radius: 10px; }
.moved-sheet__why svg { transition: transform 0.2s ease; }
.moved-sheet__why .is-open { transform: rotate(180deg); }
.moved-sheet__details {
  padding: 4px 4px 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.moved-sheet__details p { margin: 0; }
.moved-sheet__details dl {
  margin: 14px 0;
  border: 1px solid var(--border-card);
  border-radius: 14px;
}
.moved-sheet__details dl > div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 14px;
}
.moved-sheet__details dl > div + div { border-top: 1px solid var(--border-card); }
.moved-sheet__details dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--text-primary); }
.moved-sheet__details .is-total dt { font-weight: 700; color: var(--text-primary); }
.moved-sheet__details .is-total dd { font-weight: 700; }
@media (prefers-reduced-motion: reduce) { .moved-sheet__why svg { transition: none; } }
</style>
