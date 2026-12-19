<template>
  <span
    v-if="kind"
    class="contact-payment-badge"
    :class="{ 'contact-payment-badge--bolt': kind === 'lightning' }"
    :style="{ width: size + 'px', height: size + 'px' }"
    role="img"
    :aria-label="method"
  >
    <!-- The combined Lightning mark is too wide at avatar scale. -->
    <Icon v-if="kind === 'lightning'" icon="tabler:bolt-filled" :width="size - 6" :height="size - 6" />
    <PaymentMark v-else :address-type="kind" :size="kind === 'spark' ? size - 6 : size" />
  </span>
</template>

<script setup>
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import PaymentMark from '../PaymentMark.vue'
import { paymentMarkKind } from '../../utils/paymentMark.js'

const props = defineProps({
  entry: { type: Object, required: true },
  size: { type: Number, default: 18 },
})
const kind = computed(() => {
  const { address, lightningAddress, addressType } = props.entry
  return (address || lightningAddress) && paymentMarkKind(addressType, address || lightningAddress)
})
const method = computed(() => ({ lightning: 'Lightning', bitcoin: 'Bitcoin', spark: 'Spark', arkade: 'Arkade' })[kind.value])
</script>

<style scoped>
.contact-payment-badge {
  position: absolute;
  bottom: -2px;
  right: -3px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--bg-card);
  box-shadow: 0 0 0 2px var(--bg-card);
  pointer-events: none;
}

.contact-payment-badge--bolt {
  color: #fff;
  background: #713ac6;
}
</style>
