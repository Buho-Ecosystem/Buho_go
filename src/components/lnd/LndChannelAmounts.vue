<template>
  <span class="node-amounts">
    <span><span>{{ $t(row.state === 'Online' ? 'Can send' : 'Local balance') }}</span><span>{{ $t(row.state === 'Online' ? 'Can receive' : 'Remote balance') }}</span></span>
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
const left = computed(() => props.row.state === 'Online' ? props.row.send : props.row.local);
const right = computed(() => props.row.state === 'Online' ? props.row.receive : props.row.remote);
const store = useWalletStore();
const amount = value => store.balanceHidden ? '••••' : formatAmount(value, store.useBip177Format);
</script>

<style scoped>
.node-amounts { display:block; }
.node-amounts > span { display:flex; justify-content:space-between; }
.node-amounts > span > span { font-size:.8rem; color:var(--text-secondary); }
.node-bar { height:6px; margin:4px 0; border-radius:4px; background:var(--surface-2); overflow:hidden; }
.node-bar i:first-child { background:var(--color-green); }
.node-bar i:last-child { background:var(--q-info, #4c9bd8); }
</style>
