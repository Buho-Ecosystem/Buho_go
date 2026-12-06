<template>
  <div class="iform-secrow"><span class="iform-seclabel">{{ title || $t('This connection can') }}</span></div>
  <div class="iform-group">
    <div v-for="[key, label] in lines" :key="key" class="iform-line">
      <span class="iform-line-label">{{ $t(label) }}</span>
      <span>{{ $t(access[key] ? 'Yes' : 'No') }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { lndAccess } from '../../utils/lndMacaroon.js';

const props = defineProps({ title: {type:String, default:''}, permissions: { type: Array, required: true } });
const access = computed(() => lndAccess(props.permissions));
const lines = [
  ['see', 'See balance and history'], ['receive', 'Receive payments'],
  ['send', 'Send payments'], ['manage', 'Manage the node'],
];
</script>
