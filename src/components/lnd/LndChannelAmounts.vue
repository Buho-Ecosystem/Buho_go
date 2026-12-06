<template>
  <span class="node-amounts" :class="{ 'node-amounts--idle': !online }">
    <span><span>{{ $t(online ? 'Can send' : 'Local balance') }}</span><span>{{ $t(online ? 'Can receive' : 'Remote balance') }}</span></span>
    <span v-if="!store.balanceHidden" class="node-bar" aria-hidden="true">
      <i :style="{flexGrow:left}" /><i :style="{flexGrow:right}" />
    </span>
    <span><strong>{{ amount(left) }}</strong><strong>{{ amount(right) }}</strong></span>
  </span>
</template>

<script setup>
import { computed } from 'vue';
import { useWalletStore } from '../../stores/wallet.js';
import { formatAmount } from '../../utils/amountFormatting.js';
const props = defineProps({row:{type:Object, required:true}});
// Only an online channel can move Bitcoin now; any other shows what it holds.
const online = computed(() => props.row.state === 'Online');
const left = computed(() => online.value ? props.row.send : props.row.local);
const right = computed(() => online.value ? props.row.receive : props.row.remote);
const store = useWalletStore();
const amount = value => store.balanceHidden ? '••••' : formatAmount(value, store.useBip177Format);
</script>

<style scoped>
.node-amounts { display:block; }
.node-amounts > span { display:flex; justify-content:space-between; }
.node-amounts > span > span { font-size:.8rem; color:var(--text-secondary); }
/* Send side in the brand green, receive side neutral, on the input track: theme tokens only. */
.node-bar { display:flex; gap:2px; height:6px; margin:4px 0; border-radius:4px; background:var(--bg-input); overflow:hidden; }
.node-bar i { min-width:0; }
.node-bar i:first-child { background:var(--color-green); }
.node-bar i:last-child { background:var(--text-muted); }
.node-amounts--idle .node-bar { opacity:.45; }
</style>
