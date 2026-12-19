<template>
  <q-dialog v-model="open" position="bottom" :aria-label="heading">
    <section class="info-sheet payment-address-sheet">
      <div class="form-sheet-grabber" aria-hidden="true" />
      <div class="info-sheet-bar">
        <button type="button" class="info-sheet-done payment-address-sheet__done" @click="open = false">{{ $t('Done') }}</button>
      </div>
      <header class="info-sheet-hero">
        <PaymentMark :address-type="addressType" :address="address" :size="28" />
        <h2>{{ heading }}</h2>
      </header>
      <code class="payment-address-sheet__value" dir="ltr">{{ address }}</code>
      <button type="button" class="form-sheet-primary" :disabled="!address" @click="copy">
        <Icon icon="tabler:copy" width="18" height="18" />
        {{ $t('Copy address') }}
      </button>
      <slot name="actions" />
    </section>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, watch } from 'vue'
import { useQuasar } from 'quasar'
import { Icon } from '@iconify/vue'
import PaymentMark from './PaymentMark.vue'

const open = defineModel({ type: Boolean, default: false })
const props = defineProps({
  address: { type: String, required: true },
  addressType: { type: String, default: '' },
  title: { type: String, default: '' },
})
const { proxy } = getCurrentInstance()
const $q = useQuasar()
const heading = computed(() => props.title || proxy.$t('Payment address'))

// A new contact or destination needs its own deliberate reveal.
watch(() => props.address, () => { open.value = false })

async function copy() {
  if (!props.address) return
  try {
    await navigator.clipboard.writeText(props.address)
    $q.notify({ type: 'positive', message: proxy.$t('Copied') })
  } catch {
    $q.notify({ type: 'negative', message: proxy.$t('Failed to copy address') })
  }
}
</script>

<style scoped>
.payment-address-sheet__value {
  display: block;
  padding: 14px;
  margin: 18px 0;
  border-radius: var(--radius-md);
  background: var(--bg-input);
  font: 0.875rem/1.6 ui-monospace, monospace;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: text;
  -webkit-user-select: text;
}
</style>
