<!--
  MovedFundsLine: part of the wallet's balance took a detour over the Bitcoin
  network (services/movedFunds). One line on Home that says it can come back,
  is coming back, or waits for lower fees, and opens MovedFundsSheet. It
  leaves on its own once the money is in the balance again.
-->
<template>
  <HomeStatusLine v-if="view" icon="tabler:arrow-loop-left" data-audit="moved-funds-line" @click="open = true">{{ text }}</HomeStatusLine>
  <MovedFundsSheet v-model="open" :wallet-id="walletId" :view="view" />
</template>

<script setup>
import { computed, getCurrentInstance, ref, watch } from 'vue'
import HomeStatusLine from '../HomeStatusLine.vue'
import MovedFundsSheet from './MovedFundsSheet.vue'
import { useBitcoinDepositsStore } from '../../stores/bitcoinDeposits'
import { useMovedFundsStore } from '../../stores/movedFunds'
import { useWalletStore } from '../../stores/wallet'
import { formatRoundAmount } from '../../utils/amountFormatting.js'
import { movedFundsTotal } from '../../utils/breezExit.js'

const props = defineProps({
  /** The Spark wallet in view. */
  walletId: { type: String, default: '' },
})

// vue-i18n runs in legacy mode: translate only inside computeds and handlers.
const { proxy } = getCurrentInstance()
const wallets = useWalletStore()
const moved = useMovedFundsStore()
const deposits = useBitcoinDepositsStore()
const open = ref(false)

/** What there is to say: `{ kind: 'ask'|'coming'|'waiting', amountSat, feeSat, arrivesSat }`, or null. What needs the person comes first. */
const view = computed(() => {
  const offer = moved.offerFor(props.walletId)
  if (offer) return { kind: 'ask', ...movedFundsTotal(offer.quotes) }
  // Without a txid it was sent from another phone: its fee is not known here. One that
  // costs too much to add asks for the person itself, as "Ready to claim" on Home.
  const coming = moved.returnsOf(props.walletId)
    .filter(({ txid }) => txid && !deposits.needsManual({ txId: txid, confirmed: true }, props.walletId))
  if (coming.length) return { kind: 'coming', ...movedFundsTotal(coming) }
  const waitingSat = moved.waitingSatOf(props.walletId)
  return waitingSat ? { kind: 'waiting', amountSat: waitingSat } : null
})

const text = computed(() => {
  const { kind, arrivesSat, amountSat } = view.value
  if (wallets.balanceHidden) {
    return {
      ask: proxy.$t('Get your Bitcoin back'),
      coming: proxy.$t('Your Bitcoin is coming back'),
      waiting: proxy.$t('Your Bitcoin waits for lower fees'),
    }[kind]
  }
  const amount = formatRoundAmount(arrivesSat ?? amountSat, wallets.useBip177Format !== false)
  return {
    ask: proxy.$t('Get about {amount} back', { amount }),
    coming: proxy.$t('About {amount} is coming back', { amount }),
    waiting: proxy.$t('About {amount} waits for lower fees', { amount }),
  }[kind]
})

watch(() => props.walletId, () => { open.value = false })
// Back in the balance while the sheet was open: the receipt says so.
watch(view, (now) => { if (!now) open.value = false })
</script>
