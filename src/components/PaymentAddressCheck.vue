<template>
  <button type="button" class="address-check" aria-haspopup="dialog" @click="open = true">
    {{ $t('Check address') }}
    <template v-if="comparison"> · <bdi dir="ltr">{{ comparison }}</bdi></template>
    <Icon icon="tabler:chevron-right" width="16" height="16" />
  </button>
  <PaymentAddressSheet v-model="open" :address="address" />
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { compactDestination } from '../utils/paymentDestination.js'
import { paymentMarkKind } from '../utils/paymentMark.js'
import PaymentAddressSheet from './PaymentAddressSheet.vue'

const props = defineProps({ address: { type: String, required: true } })
const open = ref(false)
watch(() => props.address, () => { open.value = false })

// Comparing the ends helps with direct destinations. An encoded invoice
// or pay link is only useful as a whole, inside the sheet.
const comparison = computed(() => {
  const kind = paymentMarkKind(null, props.address)
  return kind && kind !== 'lightning' ? compactDestination(props.address) : ''
})
</script>

<style scoped>
.address-check {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-height: 44px;
  max-width: 100%;
  padding: 0;
  border: none;
  background: none;
  font: 650 0.875rem/1.36 'Manrope', sans-serif;
  color: var(--brand-accent-text);
  overflow-wrap: anywhere;
  cursor: pointer;
}
</style>
