<template>
  <button v-if="message" type="button" class="node-attention" @click="open = true">
    {{ $t(message) }} <Icon icon="tabler:chevron-right" width="14" height="14" />
  </button>
  <q-dialog v-model="open" position="bottom">
    <section class="iform-sheet node-attention-sheet" aria-labelledby="node-attention-title">
      <FormSheetStep back :title="$t(message || 'Node connection')" :subtitle="wallet.connectionData.host" title-id="node-attention-title" @back="open = false">
        <template #icon><WalletLogoTile type="lnd" :size="48" /></template>
        <p class="iform-hint">{{ $t('Your Bitcoin stays on your node.') }}</p>
        <template #footer>
          <q-btn class="iform-connect full-width" no-caps unelevated :loading="busy" :label="$t(rekey ? 'Use another key' : 'Check again')" @click="retry" />
        </template>
      </FormSheetStep>
    </section>
  </q-dialog>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useWalletStore } from '../../stores/wallet.js';
import { lndAttention } from '../../utils/lndAttention.js';
import WalletLogoTile from '../settings/WalletLogoTile.vue';
import FormSheetStep from '../sheets/FormSheetStep.vue';

const props = defineProps({wallet: {type: Object, required: true}});
const store = useWalletStore(), router = useRouter(), open = ref(false), busy = ref(false);
const code = computed(() => {
  if (!props.wallet.connectionData.trust) return 'NODE_RECONNECT';
  const state = store.connectionStates[props.wallet.id];
  return !state?.connected && state?.error ? state.error : null;
});
const message = computed(() => code.value ? lndAttention(code.value) : '');
const rekey = computed(() => ['NODE_ACCESS_DENIED','NODE_KEY_EXPIRED','NODE_RECONNECT',
  'NODE_SECRET_UNREADABLE','NODE_CERT_CHANGED','NODE_TLS_ERROR','NODE_DIFFERENT_NODE'].includes(code.value));
watch([open, () => props.wallet.id], ([shown, id], [, oldId]) => {
  if (oldId !== id) { store.showLndAttention(oldId, false); open.value = false; }
  store.showLndAttention(id, shown && oldId === id);
}, {flush:'sync'});
onBeforeUnmount(() => store.showLndAttention(props.wallet.id, false));
watch(message, value => { if (!value) open.value = false; });
async function retry() {
  if (rekey.value) { open.value = false; await router.push({path:'/lnd-setup',query:{wallet:props.wallet.id}}); return; }
  busy.value = true;
  try { await store.ensureLndConnected(props.wallet.id); }
  catch { /* The connection state supplies the next action. */ }
  finally { busy.value = false; }
}
</script>

<style scoped>
.node-attention { display: flex; align-items: center; gap: 5px; margin: 0 auto; padding: 8px; border: 0; background: transparent; color: var(--text-secondary); font: inherit; }
.node-attention-sheet { position: relative; height: auto; max-height: 85dvh; }
</style>
