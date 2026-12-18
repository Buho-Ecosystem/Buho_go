<!--
  KioskIconPicker: pick an icon for a product or a category by looking, from
  the till's own short list (utils/kioskIcons). No typing, no network.
  With `withColors`, a row of colours sits above it (a category's tile colour).
  Tapping what is chosen again takes it off.
-->
<template>
  <div class="icon-picker">
    <div v-if="withColors" class="icon-picker__colors" role="group" :aria-label="$t('Colour')">
      <button
        v-for="(value, name) in colors"
        :key="name"
        type="button"
        class="icon-picker__color"
        :class="{ 'is-on': name === color }"
        :style="{ background: value }"
        :aria-label="$t('Colour {n}', { n: Object.keys(colors).indexOf(name) + 1 })"
        :aria-pressed="name === color"
        @click="$emit('update:color', name === color ? '' : name)"
      ><Icon v-if="name === color" icon="tabler:check" width="18" height="18" /></button>
    </div>
    <section v-for="group in groups" :key="group.label">
      <h3>{{ $t(group.label) }}</h3>
      <div class="icon-picker__grid">
        <button
          v-for="name in group.icons"
          :key="name"
          type="button"
          class="icon-picker__icon"
          :class="{ 'is-on': name === modelValue }"
          :aria-label="name"
          :aria-pressed="name === modelValue"
          @click="$emit('update:modelValue', name === modelValue ? '' : name)"
        ><Icon :icon="`tabler:${name}`" width="26" height="26" /></button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { Icon } from '@iconify/vue'
import { KIOSK_ICON_GROUPS, KIOSK_TILE_COLORS } from '../../utils/kioskIcons.js'

defineProps({
  modelValue: { type: String, default: '' },
  color: { type: String, default: '' },
  withColors: { type: Boolean, default: false },
})
defineEmits(['update:modelValue', 'update:color'])
const groups = KIOSK_ICON_GROUPS
const colors = KIOSK_TILE_COLORS
</script>

<style scoped>
.icon-picker { display: flex; flex-direction: column; gap: 16px; }
.icon-picker h3 { margin: 0 0 8px; color: var(--text-secondary); font: 600 12px/1.4 'Manrope', sans-serif; }
.icon-picker__grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
.icon-picker__icon { display: grid; place-items: center; aspect-ratio: 1 / 1; min-height: 44px; border: 1.5px solid transparent; border-radius: 12px; background: var(--bg-input); color: var(--text-primary); cursor: pointer; }
.icon-picker__icon.is-on { border-color: var(--brand-accent); background: var(--brand-accent-soft); color: var(--brand-accent-text); }
.icon-picker__colors { display: flex; gap: 10px; }
.icon-picker__color { display: grid; place-items: center; width: 44px; height: 44px; border: 1.5px solid var(--border-card); border-radius: 50%; color: #1a1a1c; cursor: pointer; }
.icon-picker__color.is-on { border-color: var(--text-primary); }
</style>
