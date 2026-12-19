<template>
  <div class="copy-option">
    <span class="copy-option-mark" aria-hidden="true">
      <PaymentMark v-if="addressType" :address-type="addressType" :size="addressType === 'lightning' ? 14 : 19" />
      <Icon v-else icon="tabler:qrcode" width="20" height="20" />
    </span>
    <span><slot /></span>
  </div>
</template>

<script setup>
import PaymentMark from './PaymentMark.vue'

// The combined request uses the QR mark. Each individual option names one method.
defineProps({ addressType: { type: String, default: '' } })
</script>

<style scoped>
.copy-option {
  display: grid;
  grid-template-columns: 27px 1fr;
  align-items: center;
  gap: 10px;
  min-height: 32px;
  font: 650 14px/1.4 'Manrope', sans-serif;
  text-align: start;
}
.copy-option-mark { display: grid; place-items: center; }
</style>
