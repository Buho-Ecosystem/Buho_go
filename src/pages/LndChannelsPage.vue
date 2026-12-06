<template>
  <q-page class="channels-page">
    <header class="channels-header">
      <q-btn flat round :aria-label="$t('Back')" @click="$router.back()"><Icon icon="tabler:chevron-left" width="20" height="20" /></q-btn>
      <h1>{{ $t('Channels') }}<span v-if="list"> ({{ list.rows.length }})</span></h1>
      <q-btn flat round :disable="busy || !allowed" :aria-label="$t('Refresh')" @click="load()"><Icon icon="tabler:refresh" width="20" height="20" /></q-btn>
    </header>
    <q-pull-to-refresh :disable="busy || !allowed" @refresh="load">
      <div class="channels-body">
        <p v-if="!allowed">{{ $t('This key does not allow that action') }}</p>
        <p v-else-if="error" role="alert">{{ $t(error) }}</p>
        <q-spinner v-else-if="!list" :aria-label="$t('Loading')" />
        <template v-else-if="list.rows.length">
          <div class="iform-group">
            <div v-for="[key, label] in summaryFields" :key="key" class="iform-line">
              <span class="iform-line-label">{{ $t(label) }}</span><strong>{{ amount(list.summary[key]) }}</strong>
            </div>
          </div>
          <div class="iform-group channels-list">
            <button v-for="row in list.rows" :key="row.point" type="button" class="channel-row" :class="{inactive:row.state !== 'Online'}" @click="selected = row">
              <span class="channel-heading"><strong>{{ row.name }}</strong>
                <span>{{ $t(row.state) }} <i :class="row.state.toLowerCase()" /></span>
              </span>
              <LndChannelAmounts :row="row" />
            </button>
          </div>
        </template>
        <div v-else class="channels-empty">
          <h2>{{ $t('No channels yet') }}</h2>
          <p>{{ $t('Open a channel on your node to pay and receive Bitcoin.') }}</p>
        </div>
      </div>
    </q-pull-to-refresh>
    <q-dialog :model-value="!!selected" position="bottom" @update:model-value="value => { if (!value) selected = null; }">
      <section v-if="selected" class="iform-sheet channel-detail" aria-labelledby="channel-name">
        <FormSheetStep back :title="selected.name" title-id="channel-name" :subtitle="$t(selected.state)" @back="selected = null">
          <template #icon><WalletLogoTile type="lnd" :size="48" /></template>
          <LndChannelAmounts :row="selected" />
          <div class="iform-group channel-details">
            <div v-for="line in detailLines" :key="line.label" class="iform-line">
              <span class="iform-line-label">{{ $t(line.label) }}</span>
              <span v-if="line.value != null" class="iform-line-value">{{ line.value }}</span>
            </div>
          </div>
          <div class="iform-group channel-details">
            <button type="button" class="iform-secondary" @click="copy(selected.peer, 'Peer ID copied')">{{ $t('Copy peer ID') }}</button>
            <button type="button" class="iform-secondary" @click="copy(selected.point.split(':')[0], 'Transaction ID copied')">{{ $t('Copy funding transaction ID') }}</button>
            <button v-if="selected.closingTx" type="button" class="iform-secondary" @click="copy(selected.closingTx, 'Transaction ID copied')">{{ $t('Copy closing transaction ID') }}</button>
          </div>
          <p v-if="copyStatus" role="status" class="iform-hint">{{ $t(copyStatus) }}</p>
          <p class="iform-hint">{{ $t('Channels are opened and closed on your node.') }}</p>
        </FormSheetStep>
      </section>
    </q-dialog>
  </q-page>
</template>

<script setup>
import { computed, getCurrentInstance, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useWalletStore } from '../stores/wallet.js';
import { canReadNodeChannels } from '../utils/nodeChannels.js';
import { formatAmount } from '../utils/amountFormatting.js';
import { lndAttention } from '../utils/lndAttention.js';
import { copyToClipboard } from 'quasar';
import { Icon } from '@iconify/vue';
import LndChannelAmounts from '../components/lnd/LndChannelAmounts.vue';
import WalletLogoTile from '../components/settings/WalletLogoTile.vue';
import FormSheetStep from '../components/sheets/FormSheetStep.vue';

const store = useWalletStore(), route = useRoute();
// vue-i18n runs in legacy mode here: translate through the component.
const { proxy } = getCurrentInstance();
const t = (key, values) => proxy.$t(key, values);
const wallet = computed(() => store.wallets.find(w => w.id === route.params.walletId));
const allowed = computed(() => !store.isKioskRestricted && wallet.value?.type === 'lnd' && !!wallet.value.connectionData?.trust && canReadNodeChannels(wallet.value.connectionData));
const list = shallowRef(null), selected = shallowRef(null), busy = ref(false), error = ref(''), copyStatus = ref('');
const summaryFields = [['send','Can send now'], ['receive','Can receive now'], ['offline','Offline'], ['held','Held back']];
const amount = value => store.balanceHidden ? '••••' : formatAmount(value, store.useBip177Format);
// The detail sheet's lines: a label, and a value when the line has one.
const detailLines = computed(() => {
  const row = selected.value;
  if (!row) return [];
  return [
    { label: 'Channel size', value: amount(row.capacity) },
    row.state !== 'Closing' && { label: 'Held back', value: amount(row.held) },
    row.locked != null && { label: 'Awaiting settlement', value: amount(row.locked) },
    row.forceClosing && { label: 'Force close in progress', value: null },
    row.advertised != null && { label: 'Shown to the network', value: t(row.advertised ? 'Yes' : 'No') },
    row.opener && { label: 'Opened by', value: t(row.opener) },
  ].filter(Boolean);
});
let generation = 0;
async function load(done) {
  const id = wallet.value?.id, run = ++generation;
  try {
    if (!allowed.value) return;
    busy.value = true; error.value = '';
    const provider = await store.ensureLndConnected(id);
    const result = await provider.listChannels();
    if (run === generation && allowed.value && wallet.value?.id === id) {
      list.value = result;
      if (selected.value) selected.value = result.rows.find(row => row.point === selected.value.point) || null;
    }
  } catch (e) {
    if (run === generation) { list.value = selected.value = null; error.value = lndAttention(e); }
  } finally { if (run === generation) busy.value = false; if (typeof done === 'function') done(); }
}
watch([() => wallet.value?.id, () => wallet.value?.connectionData?.keyRevision, allowed], () => {
  list.value = selected.value = null;
  load();
}, {immediate:true, flush:'sync'});
watch(selected, () => { copyStatus.value = ''; });
onBeforeUnmount(() => { generation++; });
// Peer and transaction IDs are public: a plain copy that stays on the clipboard.
async function copy(value, done) {
  try { await copyToClipboard(value); copyStatus.value = done; }
  catch { copyStatus.value = 'Could not copy'; }
}
</script>

<style scoped>
.channels-page { color:var(--text-primary); }
.channels-header { display:flex; align-items:center; justify-content:space-between; padding:8px 12px; }
.channels-header h1, .channels-empty h2 { font-size:1.2rem; line-height:1.4; font-weight:650; margin:0; }
.channels-body { max-width:42rem; margin:auto; padding:12px 18px 48px; min-height:65vh; }
.channels-empty { text-align:center; margin:25vh auto 0; color:var(--text-secondary); }
.channels-list, .channel-details { margin-top:18px; }
.channel-row { display:block; width:100%; padding:16px; border:0; border-bottom:1px solid var(--border-card); background:transparent; color:inherit; font:inherit; text-align:start; }
.channel-row:last-child { border-bottom:0; }
.channel-row.inactive { color:var(--text-secondary); }
.channel-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; }
.channel-heading strong { overflow-wrap:anywhere; }
.channel-heading > span { flex-shrink:0; font-size:.85rem; }
.channel-heading i { display:inline-block; width:8px; height:8px; border-radius:50%; margin-inline-start:4px; background:var(--text-muted); }
.channel-heading .online { background:var(--color-green); }
.channel-heading .opening { background:var(--color-warn); }
.channel-heading .closing { background:var(--color-red); }
.channel-detail { position:relative; height:auto; max-height:90dvh; }
.channel-details .iform-secondary { display:block; width:100%; padding:12px; }
</style>
