<!--
  AmountKeypad: the in-app amount entry used where someone types an amount
  to receive or to request (ReceiveModal, chat/RequestSheet).

  The typed amount sits large on top; the other unit sits underneath, and
  tapping it swaps which one is typed (sats or the preferred fiat currency).
  The default slot sits between the amount and the keys (a note, a
  description). Below, a 3x4 keypad: 000 in sats, a decimal point in fiat,
  and backspace.

  Controlled: the raw value and the unit are v-models (`modelValue`,
  `fiat`), so the parent decides when to clear them. The rules live in
  utils/amountKeypad.js.
-->
<template>
  <div class="amount-keypad" :class="{ 'amount-keypad--kiosk': presentation === 'kiosk' }">
    <div class="amount-keypad__content" :class="{ 'amount-keypad__content--scroll': scrollContent }">
    <div class="amount-keypad__amount">
      <button
        v-if="presentation === 'kiosk'"
        type="button"
        class="amount-keypad__kiosk-value"
        :disabled="disabled"
        :aria-label="`${kioskNumber} ${fiat ? fiatLabel : bitcoinUnit}. ${$t('Enter the amount in {unit}', { unit: otherUnit })}`"
        @click="swap"
      >
        <span v-if="kioskSign.before" class="amount-keypad__currency">{{ kioskSign.before }}</span>
        <span class="amount-keypad__number" aria-live="polite" aria-atomic="true" :style="{ '--amount-size': kioskFontSize }">{{ kioskNumber }}</span>
        <span v-if="kioskSign.after" class="amount-keypad__currency">{{ kioskSign.after }}</span>
        <span v-if="!fiat && !bip177" class="amount-keypad__suffix">sats</span>
      </button>
      <div
        v-else
        class="amount-keypad__primary"
        :class="{ 'amount-keypad__primary--empty': sats === 0 }"
        :style="{ fontSize: primaryFontSize }"
        aria-live="polite"
      >
        {{ primary }}<span v-if="!fiat && !bip177" class="amount-keypad__suffix">sats</span>
      </div>
      <button
        v-if="presentation !== 'kiosk'"
        type="button"
        class="amount-keypad__secondary"
        :disabled="disabled || !fiatRate"
        :aria-label="fiatRate ? $t('Enter the amount in {unit}', { unit: otherUnit }) : undefined"
        @click="swap"
      >
        <span>{{ secondary }}</span>
        <Icon v-if="fiatRate" icon="tabler:arrows-up-down" width="16" height="16" class="amount-keypad__swap" />
      </button>
      <!-- What belongs to the amount itself sits directly under it (the till's discount). -->
      <slot name="under-amount" />
    </div>

    <slot />
    </div>

    <div class="amount-keypad__keys">
      <button
        v-for="key in keys"
        :key="key"
        type="button"
        class="amount-keypad__key"
        :disabled="disabled"
        :aria-label="key === 'del' ? $t('Delete') : undefined"
        @click="tap(key)"
      >
        <Icon v-if="key === 'del'" icon="tabler:backspace" width="22" height="22" />
        <template v-else>{{ key === '.' ? decimalSeparator : key }}</template>
      </button>
    </div>
    <div v-if="$slots.actions" class="amount-keypad__actions"><slot name="actions" /></div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import { applyKeypadKey, keypadSats, satsToFiat, swapKeypadUnit } from '../utils/amountKeypad.js';
import { fiatAffixes, formatFiatAmount, formatNumber, formatPaymentAmount, withFiatSign } from '../utils/amountFormatting.js';
import { formatPaymentAmountDraft, typedDecimalMark } from '../utils/paymentAmountInput.js';

const props = defineProps({
  /** The raw typed value, in the unit `fiat` names. */
  modelValue: { type: String, default: '' },
  /** True while the amount is typed in fiat. */
  fiat: { type: Boolean, default: false },
  /** Lower-case currency code for the fiat side, e.g. 'eur'. */
  fiatCode: { type: String, default: 'usd' },
  /** Fiat per bitcoin; 0 when unknown, which leaves sats only. */
  fiatRate: { type: Number, default: 0 },
  disabled: { type: Boolean, default: false },
  scrollContent: { type: Boolean, default: false },
  /** Optional canonical amount: display rounding must not change an assigned share. */
  exactSats: { type: Number, default: null },
  /** The register shares input rules while retaining its established layout. */
  presentation: { type: String, default: 'default' },
  bip177: { type: Boolean, default: false },
  /**
   * What was typed before the unit was switched (v-model:kept), so switching
   * back restores it exactly. The parent passes the same object to keypadSats.
   */
  kept: { type: Object, default: null },
});
const emit = defineEmits(['update:modelValue', 'update:fiat', 'update:kept', 'edit', 'swap-unit', 'swap-unavailable']);

const sats = computed(() => props.exactSats ?? keypadSats(props.modelValue, { fiat: props.fiat, rate: props.fiatRate, kept: props.kept }));
// An amount below the currency's last digit: its conversion reads "0.00", so
// the field says "less than" instead, and the first key starts a new amount.
const tinyFiat = computed(() => props.fiat && sats.value > 0 && !(Number(props.modelValue) > 0));
const keys = computed(() => ['1', '2', '3', '4', '5', '6', '7', '8', '9', props.fiat ? '.' : '000', '0', 'del']);
const fiatLabel = computed(() => props.fiatCode.toUpperCase());
// The Bitcoin side follows the app's format: "₿ 2,500" or "2,500 sats".
const bitcoinUnit = computed(() => (props.bip177 ? 'Bitcoin' : 'sats'));
const otherUnit = computed(() => (props.fiat ? bitcoinUnit.value : fiatLabel.value));
// Every figure here is written as the phone writes numbers, the typed one too.
const decimalSeparator = typedDecimalMark();
/** The typed fiat value ("1234.5") as the phone writes it ("1.234,5"): grouped, with the decimals as typed. */
const typedFiat = (draft) => formatPaymentAmountDraft(draft || '0', { grouped: true });
const typedSats = computed(() => formatNumber(props.exactSats ?? (Number(props.modelValue) || 0)));

const primary = computed(() => (props.fiat
  ? `${tinyFiat.value ? '<\u00a0' : ''}${withFiatSign(typedFiat(tinyFiat.value ? '0.01' : props.modelValue), props.fiatCode)}`
  : `${props.bip177 ? '₿\u00a0' : ''}${typedSats.value}`));

const secondary = computed(() => {
  if (props.fiat) return formatPaymentAmount(sats.value, { bip177: props.bip177 });
  // No rate is "unknown", never a zero value.
  if (!props.fiatRate) return '--';
  return formatFiatAmount(satsToFiat(sats.value, props.fiatRate), props.fiatCode);
});

/**
 * The typed amount always fits on one line: 44px holds about eleven
 * characters on a 360px phone; past that the size steps down with the length.
 */
const primaryFontSize = computed(() => {
  const chars = primary.value.length + (props.fiat || props.bip177 ? 0 : 3);
  return chars <= 11 ? '44px' : `${Math.max(22, Math.floor((44 * 11) / chars))}px`;
});
// The currency's sign stands where the phone's region puts it: before the figure or after it.
const kioskSign = computed(() => {
  if (!props.fiat) return { before: props.bip177 ? '₿' : '', after: '' };
  const { before, after } = fiatAffixes(props.fiatCode);
  return { before: before.trim(), after: after.trim() };
});
const kioskNumber = computed(() => {
  if (props.fiat) {
    if (props.exactSats > 0 && satsToFiat(props.exactSats, props.fiatRate) < 0.01) return `<${typedFiat('0.01')}`;
    return typedFiat(props.modelValue);
  }
  return typedSats.value;
});
const kioskFontSize = computed(() => {
  const chars = kioskNumber.value.length + (props.fiat || props.bip177 ? 1 : 3);
  return `${chars > 10 ? Math.max(24, (48 * 10) / chars) : chars > 8 ? 48 : 64}px`;
});

function tap(key) {
  if (props.disabled) return;
  const next = applyKeypadKey(tinyFiat.value ? '' : props.modelValue, key, { fiat: props.fiat });
  if (next === props.modelValue) return;
  emit('edit');
  // An edit makes the figure on screen the amount.
  if (props.kept) emit('update:kept', null);
  emit('update:modelValue', next);
}

function swap() {
  if (props.disabled) return;
  const swapped = swapKeypadUnit(props.modelValue, { fiat: props.fiat, rate: props.fiatRate, exactSats: props.exactSats, kept: props.kept });
  if (!swapped) { emit('swap-unavailable'); return; }
  emit('swap-unit', swapped);
  emit('update:kept', swapped.kept);
  emit('update:modelValue', swapped.value);
  emit('update:fiat', swapped.fiat);
}
</script>

<style scoped>
.amount-keypad {
  flex: 1;
  width: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding-top: 0.5rem;
}

.amount-keypad__amount {
  width: 100%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 1rem 0 0.5rem;
}
.amount-keypad__content {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
}
.amount-keypad__content--scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  gap: 6px;
}
.amount-keypad__key:disabled {
  opacity: 0.4;
  cursor: default;
}

.amount-keypad__primary {
  max-width: 100%;
  box-sizing: border-box;
  padding: 0 1rem;
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 0.4rem;
  font: 700 44px/1 'Manrope', sans-serif;
  letter-spacing: -0.02em;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
  transition: font-size 0.12s ease;
}
.amount-keypad__primary--empty { opacity: 0.35; }

.amount-keypad__suffix {
  font-size: 18px;
  font-weight: 500;
  letter-spacing: 0;
  opacity: 0.6;
}

.amount-keypad__secondary {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 44px;
  padding: 0 0.8rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font: 500 15px 'Manrope', sans-serif;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.15s ease;
}
.amount-keypad__secondary:disabled { cursor: default; }
.amount-keypad__secondary:not(:disabled):active { background: rgba(128, 128, 128, 0.12); }
.amount-keypad__swap { opacity: 0.6; }

.amount-keypad__keys {
  width: 100%;
  max-width: 360px;
  margin-top: auto;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.5rem;
  padding-bottom: 0.5rem;
}

.amount-keypad__key {
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 14px;
  background: rgba(0, 0, 0, 0.04);
  color: #1A1A1A;
  font: 600 26px 'Manrope', sans-serif;
  letter-spacing: -0.01em;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, transform 0.08s ease;
}
.amount-keypad__key:active { transform: scale(0.96); background: rgba(0, 0, 0, 0.09); }
body.body--dark .amount-keypad__key { background: rgba(255, 255, 255, 0.06); color: #FFFFFF; }
body.body--dark .amount-keypad__key:active { background: rgba(255, 255, 255, 0.12); }

button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }

/* The register retains its established amount and keycaps. Size against
   the space left by the register header, including in short preview frames. */
.amount-keypad--kiosk {
  container: kiosk-entry / size;
  align-self: stretch;
  gap: 0;
  padding: 0;
}
.amount-keypad--kiosk .amount-keypad__content {
  flex: 1;
  min-height: 86px;
  justify-content: center;
  gap: 0;
}
.amount-keypad--kiosk .amount-keypad__amount { padding: 12px 0; overflow: visible; }
.amount-keypad__kiosk-value {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  max-width: 100%;
  min-height: 72px;
  padding: 4px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.amount-keypad__currency { font: 600 32px/1 'Manrope', sans-serif; }
.amount-keypad__number { font: 800 var(--amount-size, 64px)/1 'Manrope', sans-serif; letter-spacing: -.03em; }
.amount-keypad--kiosk .amount-keypad__keys { max-width: none; flex-shrink: 0; margin: 0; gap: 10px; padding: 0 0 12px; }
.amount-keypad--kiosk .amount-keypad__key {
  height: 56px;
  border: 1px solid var(--border-card);
  background: var(--bg-input);
  color: var(--text-primary);
  font: 700 22px 'Manrope', sans-serif;
}
.amount-keypad--kiosk .amount-keypad__key:last-child { border-color: transparent; background: transparent; color: var(--text-secondary); }
.amount-keypad__actions { width: 100%; flex-shrink: 0; }
@container kiosk-entry (max-height: 466px) {
  .amount-keypad--kiosk .amount-keypad__keys { gap: 8px; }
  .amount-keypad--kiosk .amount-keypad__key { height: 48px; }
}
@container kiosk-entry (max-height: 410px) {
  .amount-keypad--kiosk .amount-keypad__keys { gap: 6px; padding-bottom: 8px; }
  .amount-keypad--kiosk .amount-keypad__key { height: 44px; }
  .amount-keypad--kiosk .amount-keypad__amount { padding: 4px 0; }
}

@media (prefers-reduced-motion: reduce) { .amount-keypad__key,.amount-keypad__primary { transition:none; } }

@media (max-width: 360px) {
  .amount-keypad__suffix { font-size: 15px; }
  .amount-keypad__key { height: 52px; font-size: 22px; }
}
</style>
