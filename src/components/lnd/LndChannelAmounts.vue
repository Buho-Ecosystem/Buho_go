<template>
  <div class="node-amounts">
    <div><span>{{ $t('Can send') }}</span><span>{{ $t('Can receive') }}</span></div>
    <div v-if="!store.balanceHidden" class="node-bar" aria-hidden="true">
      <i :style="{flexGrow:row.send}" /><i :style="{flexGrow:row.receive}" />
    </div>
    <div><strong>{{ amount(row.send) }}</strong><strong>{{ amount(row.receive) }}</strong></div>
  </div>
</template>

<script setup>
import { useWalletStore } from '../../stores/wallet.js';
import { formatAmount } from '../../utils/amountFormatting.js';
defineProps({row:{type:Object, required:true}});
const store = useWalletStore();
const amount = value => store.balanceHidden ? '••••' : formatAmount(value, store.useBip177Format);
</script>

<style scoped>
.node-amounts > div { display:flex; justify-content:space-between; }
.node-amounts span { font-size:.8rem; color:var(--text-secondary); }
.node-bar { height:6px; margin:4px 0; border-radius:4px; background:var(--surface-2); overflow:hidden; }
.node-bar i:first-child { background:var(--color-green); }
.node-bar i:last-child { background:var(--q-info, #4c9bd8); }
</style>
