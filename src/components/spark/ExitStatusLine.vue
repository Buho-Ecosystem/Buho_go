<!--
  ExitStatusLine: the wallet in view has an emergency exit under way, said in
  one written line under the balance. Sending from it is off until the exit
  is done (utils/sendingHold), so the wallet says so before a payment is
  started. Tapping it opens the exit's own page. Nothing shows otherwise, and
  there is nothing to dismiss: the line leaves once the exit is done.
-->
<template>
  <HomeStatusLine
    v-if="running"
    icon="tabler:door-exit"
    data-audit="exit-status-line"
    @click="$router.push(`/security/exit/${walletId}`)"
  >
    {{ $t('Emergency exit running. Sending is off.') }}
  </HomeStatusLine>
</template>

<script setup>
import { computed } from 'vue'
import HomeStatusLine from '../HomeStatusLine.vue'
import { useWalletStore } from '../../stores/wallet'

const props = defineProps({
  /** The wallet in view. */
  walletId: { type: String, default: '' },
})

const walletStore = useWalletStore()
const running = computed(() => walletStore.exitingWalletIds.includes(props.walletId))
</script>
