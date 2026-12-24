<template>
  <div class="iform-secrow lnd-access"><span class="iform-seclabel">{{ title || $t('This connection can') }}</span></div>
  <div class="iform-group">
    <div v-for="line in lines" :key="line.key" class="iform-line">
      <span class="iform-line-label">{{ $t(line.label) }}</span>
      <span>{{ $t(line.answer) }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { lndAccessLines } from '../../utils/lndMacaroon.js';

const props = defineProps({ title: { type: String, default: '' }, permissions: { type: Array, required: true } });
const lines = computed(() => lndAccessLines(props.permissions));
</script>

<style scoped>
.lnd-access { margin-top: 20px; }
</style>
