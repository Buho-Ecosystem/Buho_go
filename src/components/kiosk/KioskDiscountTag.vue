<!--
  KioskDiscountTag: the one way the till names a discount, on every screen a
  customer sees (keypad, tip screen, payment code, paid): its rate, when it
  is a percentage, and what it saves. Ink on paper, so green stays with tips
  and Bitcoin amounts.
-->
<template>
  <span class="kiosk-discount-tag">
    <span v-if="rate" class="kiosk-discount-tag__rate">{{ rate }}</span>
    <span class="kiosk-discount-tag__text">{{ $t('Discount · {amount} saved', { amount }) }}</span>
  </span>
</template>

<script setup>
defineProps({
  /** "5 %" for a percentage; '' for a fixed amount. */
  rate: { type: String, default: '' },
  /** What it saves, written with its unit ("€1.00"). */
  amount: { type: String, required: true },
})
</script>

<style scoped>
.kiosk-discount-tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  padding: 4px 14px 4px 4px;
  border: 1.5px solid var(--text-primary);
  border-radius: 999px;
  background: var(--bg-card);
  color: var(--text-primary);
  font: 700 0.8125rem/1.25 'Manrope', sans-serif;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.kiosk-discount-tag__rate {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--text-primary);
  color: var(--bg-card);
}
/* Without a rate the text starts at the pill's own edge. */
.kiosk-discount-tag__text:only-child {
  padding-left: 10px;
}
</style>
