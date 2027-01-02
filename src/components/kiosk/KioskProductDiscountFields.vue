<!--
  KioskProductDiscountFields: the form for one product's discount. What it
  is (a percentage or a fixed amount) and when it runs (until switched off,
  up to a moment, or every day between two times).

  It only edits the draft (utils/kioskDiscount `discountDraftOf`); the page
  reads it with `readDiscountDraft` when the product is saved.
-->
<template>
  <div class="discount-fields">
    <div class="discount-fields__row">
      <div class="discount-fields__segment" role="group" :aria-label="$t('Discount')">
        <button type="button" :aria-pressed="draft.kind === 'percent'" :disabled="disabled" @click="set({ kind: 'percent', value: '' })">{{ $t('Percentage') }}</button>
        <button type="button" :aria-pressed="draft.kind === 'fixed'" :disabled="disabled" @click="set({ kind: 'fixed', value: '' })">{{ $t('Fixed amount') }}</button>
      </div>
      <span class="discount-fields__value">
        <input
          :value="draft.value"
          inputmode="decimal"
          autocomplete="off"
          :disabled="disabled"
          :placeholder="draft.kind === 'percent' ? '20' : zeroPrice"
          :aria-label="draft.kind === 'percent' ? $t('Percentage') : $t('Fixed amount')"
          @input="set({ value: $event.target.value })"
        /><span aria-hidden="true">{{ draft.kind === 'percent' ? '%' : currency }}</span>
      </span>
    </div>
    <label>
      {{ $t('Runs') }}<select :value="draft.when" :disabled="disabled" @change="set({ when: $event.target.value })">
        <option value="always">{{ $t('Until I switch it off') }}</option>
        <option value="until">{{ $t('Until a date and time') }}</option>
        <option value="daily">{{ $t('Every day between two times') }}</option>
      </select>
    </label>
    <label v-if="draft.when === 'until'">
      {{ $t('Ends') }}<input type="datetime-local" :value="draft.until" :disabled="disabled" @input="set({ until: $event.target.value })" />
    </label>
    <div v-else-if="draft.when === 'daily'" class="discount-fields__row">
      <label>{{ $t('From') }}<input type="time" :value="draft.from" :disabled="disabled" @input="set({ from: $event.target.value })" /></label>
      <label>{{ $t('Until') }}<input type="time" :value="draft.to" :disabled="disabled" @input="set({ to: $event.target.value })" /></label>
    </div>
  </div>
</template>

<script setup>
import { formatNumber } from '../../utils/amountFormatting.js'

const zeroPrice = formatNumber(0, { digits: 2 })
const props = defineProps({
  /** The draft, as `discountDraftOf` makes it. */
  draft: { type: Object, required: true },
  /** The catalog's currency code, shown beside a fixed amount. */
  currency: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
const emit = defineEmits(['update:draft'])
const set = (change) => emit('update:draft', { ...props.draft, ...change })
</script>

<style scoped>
.discount-fields { display: flex; flex-direction: column; gap: 14px; }
.discount-fields__row { display: flex; align-items: flex-end; gap: 8px; }
.discount-fields__row > label { flex: 1; min-width: 0; }
.discount-fields label { display: flex; flex-direction: column; gap: 7px; color: var(--text-primary); font: 600 12px/1.4 'Manrope', sans-serif; }
.discount-fields input,
.discount-fields select {
  width: 100%;
  min-height: 48px;
  padding: 11px 13px;
  border: 1px solid var(--border-card);
  border-radius: 12px;
  background: var(--bg-input);
  color: var(--text-primary);
  font: 500 16px/1.4 'Manrope', sans-serif;
}
.discount-fields__segment { flex: 1.5; display: flex; min-height: 48px; border: 1px solid var(--border-card); border-radius: 12px; overflow: hidden; }
.discount-fields__segment button { flex: 1; border: 0; background: transparent; color: var(--text-secondary); font: 600 13px 'Manrope', sans-serif; cursor: pointer; }
.discount-fields__segment button[aria-pressed='true'] { background: var(--bg-input); color: var(--text-primary); }
.discount-fields__value { flex: 1; min-width: 0; display: flex; align-items: center; padding-right: 12px; border: 1px solid var(--border-card); border-radius: 12px; background: var(--bg-input); color: var(--text-secondary); font: 600 13px 'Manrope', sans-serif; }
.discount-fields__value input { border: 0; background: transparent; outline: none; }
.discount-fields__value:focus-within { outline: 2px solid var(--brand-accent-text); outline-offset: -1px; }
</style>
