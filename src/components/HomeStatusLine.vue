<!--
  HomeStatusLine: the one written line Home has for something worth knowing
  about a wallet (Spark away, a transfer that did not go out, money that can
  come back). Never a card, never a dot; tapping it says more.
-->
<template>
  <button type="button" class="home-status-line">
    <Icon :icon="icon" width="16" height="16" class="home-status-line__icon" :class="{ 'is-warn': warn }" />
    <span class="home-status-line__text"><slot /></span>
    <Icon icon="tabler:chevron-right" width="14" height="14" class="home-status-line__chevron" />
  </button>
</template>

<script setup>
import { Icon } from '@iconify/vue'

defineProps({
  icon: { type: String, required: true },
  /** Amber icon: something did not go as asked. */
  warn: { type: Boolean, default: false },
})
</script>

<style scoped>
.home-status-line {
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
.home-status-line__icon { flex-shrink: 0; }
.home-status-line__icon.is-warn { color: #8A5A00; }
.body--dark .home-status-line__icon.is-warn { color: #F5C451; }
.home-status-line__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home-status-line__chevron {
  flex-shrink: 0;
  color: var(--text-muted, var(--text-secondary));
}
.home-status-line:focus-visible {
  outline: 2px solid var(--brand-accent-text);
  outline-offset: 2px;
  border-radius: 10px;
}
</style>
