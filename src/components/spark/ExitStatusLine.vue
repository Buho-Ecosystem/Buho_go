<!--
  ExitStatusLine: the wallet in view has an emergency exit under way, said in
  one written line under the balance. Sending from it is off until the exit
  is done (utils/sendingHold), so the wallet says so before a payment is
  started. Tapping it opens the exit's own page. Nothing shows otherwise, and
  there is nothing to dismiss: the line leaves once the exit is done.
-->
<template>
  <button
    v-if="running"
    type="button"
    class="exit-status-line"
    data-audit="exit-status-line"
    @click="$router.push(`/security/exit/${walletId}`)"
  >
    <Icon icon="tabler:door-exit" width="16" height="16" class="exit-status-line__icon" />
    <span class="exit-status-line__text">{{ $t('Emergency exit running. Sending is off.') }}</span>
    <Icon icon="tabler:chevron-right" width="14" height="14" class="exit-status-line__chevron" />
  </button>
</template>

<script setup>
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { useWalletStore } from '../../stores/wallet'

const props = defineProps({
  /** The wallet in view. */
  walletId: { type: String, default: '' },
})

const walletStore = useWalletStore()
const running = computed(() => walletStore.exitingWalletIds.includes(props.walletId))
</script>

<style scoped>
/* The same quiet line as SparkStatusLine, beside which it can stand. */
.exit-status-line {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  max-width: 100%;
  min-height: 44px;
  margin: 2px auto 0;
  padding: 0 12px;
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: 500 14px 'Manrope', sans-serif;
  cursor: pointer;
}
.exit-status-line__icon {
  flex-shrink: 0;
}
.exit-status-line__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.exit-status-line__chevron {
  flex-shrink: 0;
  color: var(--text-muted, var(--text-secondary));
}
.exit-status-line:focus-visible {
  outline: 2px solid var(--brand-accent-text);
  outline-offset: 2px;
  border-radius: 10px;
}
</style>
