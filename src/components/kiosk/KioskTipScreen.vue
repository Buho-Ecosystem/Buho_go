<!--
  KioskTipScreen: the till asks the customer for a tip, after the bill and
  before the payment code.

  - The amount to pay is the largest figure and follows every choice. The tip
    sits beside the bill as a pill.
  - The question heads the card and equal tiles answer it: the percentages,
    then "Or round up to" with up to three targets. One or the other.
  - A keypad tile takes the customer's own total, keyed on the till's own keys
    (no system keyboard, so it works on a locked till). It has to be more than
    the bill; until then Apply waits. A tip larger than the bill itself is
    asked about once, never refused.
  - The button names the amount. "Pay without tip" is always one tap away.
  - A discount is named once, on the seam between the amount and the question.

  Everything counts in the bill's own smallest unit (utils/kioskTips): cents
  for a bill in the till's currency, sats for one keyed in Bitcoin.
-->
<template>
  <div class="tip-screen" :class="{ 'tip-ready': interactive }">
    <div class="tip-top" :class="{ 'tip-top--saved': !!discount }">
      <div class="tip-top-bar">
        <button type="button" class="tip-back" :aria-label="$t('Back')" :disabled="!interactive" @click="$emit('back')">
          <q-icon name="arrow_back" size="20px" />
        </button>
        <span class="tip-top-label">{{ $t('To pay') }}</span>
        <span class="tip-top-spacer"></span>
      </div>
      <div class="tip-total" aria-live="polite">{{ written(grandTotal) }}</div>
      <div class="tip-top-line">
        <template v-if="tip > 0">
          <span class="tip-top-sub">{{ written(billUnits) }}</span>
          <span class="tip-top-pill">+ {{ written(tip) }} {{ $t('kiosk.tipLabel') }}</span>
        </template>
        <span v-else class="tip-top-sub">{{ $t('No tip yet') }}</span>
      </div>
    </div>

    <div v-if="discount" class="tip-seam">
      <KioskDiscountTag class="tip-seam-tag" :rate="discount.rate" :amount="discount.amount" />
    </div>

    <div class="tip-card" :class="{ 'tip-card--saved': !!discount }">
      <h2 class="tip-prompt">{{ $t('Would you like to add a tip?') }}</h2>

      <div class="tip-grid" :style="{ '--tip-cols': offer.percents.length + (offer.targets.length ? 0 : 1) }">
        <button
          v-for="option in offer.percents"
          :key="option.percent"
          type="button"
          class="tip-tile"
          :class="{ 'tip-tile--on': choice.type === 'percent' && choice.percent === option.percent }"
          :disabled="!interactive"
          @click="choice = { type: 'percent', percent: option.percent }"
        >
          <span class="tip-tile-main">{{ formatPercent(option.percent) }}</span>
          <span class="tip-tile-sub">{{ written(option.tip) }}</span>
        </button>
        <button
          v-if="!offer.targets.length"
          type="button"
          class="tip-tile tip-tile--key"
          :class="{ 'tip-tile--on': choice.type === 'own' }"
          :aria-label="$t('Enter your own total')"
          :disabled="!interactive"
          @click="openOwn"
        >
          <span v-if="choice.type === 'own'" class="tip-tile-main tip-tile-val">{{ written(choice.total) }}</span>
          <q-icon v-else name="dialpad" size="24px" />
        </button>
      </div>

      <template v-if="offer.targets.length">
        <div class="tip-or">{{ $t('Or round up to') }}</div>
        <div class="tip-grid" :style="{ '--tip-cols': offer.targets.length + 1 }">
          <button
            v-for="(target, index) in offer.targets"
            :key="target"
            type="button"
            class="tip-tile"
            :class="{ 'tip-tile--on': choice.type === 'roundup' && choice.index === index }"
            :disabled="!interactive"
            @click="choice = { type: 'roundup', index }"
          >
            <span class="tip-tile-main tip-tile-val">{{ written(target) }}</span>
          </button>
          <button
            type="button"
            class="tip-tile tip-tile--key"
            :class="{ 'tip-tile--on': choice.type === 'own' }"
            :aria-label="$t('Enter your own total')"
            :disabled="!interactive"
            @click="openOwn"
          >
            <span v-if="choice.type === 'own'" class="tip-tile-main tip-tile-val">{{ written(choice.total) }}</span>
            <q-icon v-else name="dialpad" size="24px" />
          </button>
        </div>
      </template>

      <div class="tip-grow"></div>

      <button type="button" class="tip-confirm" :disabled="!interactive || choice.type === 'none'" @click="confirm(choice)">
        {{ choice.type === 'none' ? $t('Pay') : $t('Pay {amount}', { amount: written(grandTotal) }) }}
      </button>
      <button type="button" class="tip-skip" :disabled="!interactive" @click="confirm({ type: 'none' })">
        {{ $t('Pay without tip') }}
      </button>
    </div>

    <!-- The customer's own total, on the till's own keys. -->
    <div v-if="ownOpen" class="tip-dim" @click="ownOpen = false"></div>
    <div v-if="ownOpen" class="tip-sheet" role="dialog" aria-modal="true" :aria-label="$t('Enter your own total')">
      <div class="tip-sheet-grab"></div>
      <p class="tip-sheet-q">{{ $t('How much would you like to pay in total?') }}</p>
      <div class="tip-sheet-amt" aria-live="polite">
        <span v-if="unitSign.before" class="tip-sheet-unit">{{ unitSign.before }}</span>{{ ownShown }}<span v-if="unitSign.after" class="tip-sheet-unit tip-sheet-unit--after">{{ unitSign.after }}</span>
      </div>
      <div class="tip-sheet-note" :class="{ 'tip-sheet-note--on': own.valid }">
        <template v-if="own.valid">+ {{ written(own.tip) }} {{ $t('kiosk.tipLabel') }}</template>
        <template v-else>{{ $t('More than {amount}', { amount: written(billUnits) }) }}</template>
      </div>
      <div class="tip-sheet-pad">
        <button
          v-for="(key, index) in ownKeys"
          :key="index"
          type="button"
          class="tip-sheet-key"
          :class="{ 'tip-sheet-key--blank': !key }"
          :disabled="!key"
          :aria-label="key === 'del' ? $t('Delete') : undefined"
          @click="ownEntry = keyOwnTotal(ownEntry, key, fiat)"
        >
          <q-icon v-if="key === 'del'" name="backspace" size="20px" />
          <span v-else>{{ key === '.' ? decimalMark : key }}</span>
        </button>
      </div>
      <button type="button" class="tip-confirm" :disabled="!own.valid" @click="applyOwn">{{ $t('Apply') }}</button>
    </div>

    <!-- A tip above the bill itself: asked about once, never refused. -->
    <div v-if="ownAsk" class="tip-dim tip-dim--ask" @click="ownAsk = false"></div>
    <div v-if="ownAsk" class="tip-ask" role="alertdialog" aria-modal="true" aria-labelledby="tip-ask-title" aria-describedby="tip-ask-body">
      <h3 id="tip-ask-title" class="tip-ask-title">{{ $t('A tip of {amount}?', { amount: written(own.tip) }) }}</h3>
      <p id="tip-ask-body" class="tip-ask-body">{{ $t('That is more than the bill of {amount}.', { amount: written(billUnits) }) }}</p>
      <div class="tip-ask-actions">
        <button type="button" class="tip-ask-btn" @click="ownAsk = false">{{ $t('Change') }}</button>
        <button type="button" class="tip-ask-btn tip-ask-btn--yes" @click="takeOwn">{{ $t('Yes, that is right') }}</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import KioskDiscountTag from './KioskDiscountTag.vue'
import { keyOwnTotal, ownTotalState, readOwnTotal, tipOf, tipOffer } from '../../utils/kioskTips.js'
import { formatPercent } from '../../utils/amountFormatting.js'

const props = defineProps({
  /** The bill after a discount, in its smallest unit: cents, or sats. */
  billUnits: { type: Number, required: true },
  /** True for a bill in the till's currency (cents); false for one in Bitcoin (sats). */
  fiat: { type: Boolean, default: false },
  /** Writes an amount in the bill's unit: `(units) => "€18.40"`. */
  format: { type: Function, required: true },
  /** The merchant's percentages. */
  percents: { type: Array, default: () => [] },
  /** Whether round-up targets are offered. */
  roundUp: { type: Boolean, default: false },
  /** The discount on this bill, `{ rate, amount }` as KioskDiscountTag takes it, or null. */
  discount: { type: Object, default: null },
  /** The decimal mark the amounts around use. */
  decimalMark: { type: String, default: '.' },
  /** False while the charge is being made: nothing can be changed. */
  interactive: { type: Boolean, default: true },
})
const emit = defineEmits(['confirm', 'back'])

const choice = ref({ type: 'none' })
const offer = computed(() => tipOffer({ billUnits: props.billUnits, fiat: props.fiat, percents: props.percents, roundUp: props.roundUp }))
const tip = computed(() => tipOf(choice.value, { billUnits: props.billUnits, targets: offer.value.targets }))
const grandTotal = computed(() => props.billUnits + tip.value)
const written = (units) => props.format(units)

// Another bill is another question.
watch(() => props.billUnits, () => { choice.value = { type: 'none' } })

/** `{ type, units, percent }`: what was chosen and what it adds, in the bill's unit. */
function confirm(chosen) {
  emit('confirm', {
    type: chosen.type,
    units: tipOf(chosen, { billUnits: props.billUnits, targets: offer.value.targets }),
    percent: chosen.type === 'percent' ? chosen.percent : null,
  })
}

// ── The customer's own total ──
const ownOpen = ref(false)
const ownAsk = ref(false)
const ownEntry = ref('')
const ownKeys = computed(() => ['1', '2', '3', '4', '5', '6', '7', '8', '9', props.fiat ? '.' : '', '0', 'del'])
const ownTotal = computed(() => readOwnTotal(ownEntry.value, props.fiat))
const own = computed(() => ownTotalState(ownTotal.value, props.billUnits))
// What is keyed, as keyed: the mark the amounts around use, and nothing rounded or padded.
const ownShown = computed(() => (ownEntry.value ? ownEntry.value.replace('.', props.decimalMark) : '0'))
// The unit's sign, on the side the amounts around carry it: read off how `format` writes nothing ("€0.00", "0,00 €", "₿ 0").
const unitSign = computed(() => {
  // Without the marks that only steer the direction of the text, and in whatever digits the region writes.
  const written = String(props.format(0)).replace(/\p{Cf}/gu, '').trim()
  const sign = written.replace(/[\p{Nd}\p{Z}.,'’٫٬]/gu, '')
  return /^\p{Nd}/u.test(written) ? { before: '', after: sign } : { before: sign, after: '' }
})

function openOwn() {
  ownEntry.value = ''
  ownAsk.value = false
  ownOpen.value = true
}
function applyOwn() {
  if (!own.value.valid) return
  if (own.value.unusual) ownAsk.value = true
  else takeOwn()
}
function takeOwn() {
  choice.value = { type: 'own', total: ownTotal.value }
  ownAsk.value = false
  ownOpen.value = false
}
</script>

<style scoped>
.tip-screen {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--btn-primary-bg);
  opacity: 0;
  transition: opacity 0.3s ease;
  font-family: 'Manrope', sans-serif;
}
.tip-screen.tip-ready { opacity: 1; }

/* ── Top: the amount ── */
.tip-top {
  flex-shrink: 0;
  padding: 14px 16px 32px;
  color: var(--btn-primary-fg);
  text-align: center;
}
.tip-top-bar { display: flex; align-items: center; justify-content: space-between; min-height: 44px; }
.tip-back,
.tip-top-spacer { width: 44px; height: 44px; flex-shrink: 0; }
.tip-back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 12px;
  background: color-mix(in srgb, var(--btn-primary-fg) 14%, transparent);
  color: var(--btn-primary-fg);
  cursor: pointer;
}
.tip-back:disabled { opacity: 0.5; }
.tip-top-label { font-size: 0.8125rem; font-weight: 600; opacity: 0.85; }
.tip-total {
  margin-top: 4px;
  font-size: clamp(2rem, 11vw, 2.75rem);
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.tip-top-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 8px;
  min-height: 24px;
  margin-top: 8px;
  font-size: 0.8125rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.tip-top-sub { opacity: 0.8; }
.tip-top-pill { padding: 2px 10px; border-radius: 999px; background: var(--brand-accent); color: var(--brand-accent-fg); }
/* On the dark theme the top itself is the accent: there the pill is ink, so it still stands apart. */
.body--dark .tip-top-pill { background: var(--btn-primary-fg); color: var(--brand-accent); }
/* Room above the discount tag, which rises into the top. */
.tip-top--saved { padding-bottom: 48px; }

/* ── A discount, named on the seam between the top and the card ── */
.tip-seam { position: relative; z-index: 2; height: 0; flex-shrink: 0; }
.tip-seam-tag { position: absolute; left: 50%; top: -18px; transform: translate(-50%, -50%); max-width: calc(100% - 32px); }

/* ── Card: the question and its answers ── */
.tip-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  margin-top: -18px;
  padding: 20px 16px calc(16px + var(--safe-bottom, 0px));
  border-radius: 22px 22px 0 0;
  background: var(--bg-primary);
  overflow-y: auto;
}
.tip-card--saved { padding-top: 34px; }
.tip-prompt {
  margin: 0 0 14px;
  font-size: 1.1875rem;
  font-weight: 800;
  line-height: 1.3;
  letter-spacing: -0.01em;
  color: var(--text-primary);
  text-align: center;
  text-wrap: balance;
}
.tip-grid { display: grid; grid-template-columns: repeat(var(--tip-cols, 4), minmax(0, 1fr)); gap: 8px; }
.tip-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  min-height: 60px;
  padding: 8px 2px;
  border-radius: 14px;
  border: 1.5px solid var(--border-card);
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease, transform 0.1s ease;
}
.tip-tile:active { transform: scale(0.96); }
.tip-tile-main { max-width: 100%; font-size: 1.0625rem; font-weight: 700; overflow-wrap: anywhere; text-align: center; }
.tip-tile-val { font-size: 0.9375rem; letter-spacing: -0.01em; }
.tip-tile-sub { font-size: 0.6875rem; font-weight: 600; color: var(--text-muted); }
.tip-tile--key { color: var(--text-secondary); }
.tip-tile--on { border-color: var(--brand-accent); background: var(--brand-accent); color: var(--brand-accent-fg); }
.tip-tile--on .tip-tile-sub { color: inherit; opacity: 0.85; }
.tip-or {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 2px 8px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
}
.tip-or::before,
.tip-or::after { content: ''; flex: 1; height: 1px; background: var(--border-card); }
.tip-grow { flex: 1; min-height: 14px; }

/* ── Pay: the one primary action, naming the amount once something is chosen ── */
.tip-confirm {
  flex-shrink: 0;
  width: 100%;
  min-height: 56px;
  padding: 0 16px;
  border: none;
  border-radius: 14px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-fg);
  font: 700 1rem 'Manrope', sans-serif;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: transform 0.1s ease, opacity 0.15s ease;
}
.tip-confirm:active { transform: scale(0.97); }
.tip-confirm:disabled { opacity: 0.35; pointer-events: none; }
.tip-skip {
  flex-shrink: 0;
  min-height: 44px;
  margin-top: 4px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font: 600 0.875rem 'Manrope', sans-serif;
  text-align: center;
  cursor: pointer;
}

/* ── Own total: a sheet with the till's own keys ── */
.tip-dim { position: absolute; inset: 0; z-index: 3; background: rgba(0, 0, 0, 0.45); }
.tip-dim--ask { z-index: 5; }
.tip-sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 100%;
  padding: 10px 16px calc(16px + var(--safe-bottom, 0px));
  border-radius: 22px 22px 0 0;
  background: var(--bg-primary);
  overflow-y: auto;
  animation: tip-sheet-up 0.22s ease-out;
}
@keyframes tip-sheet-up {
  from { transform: translateY(24px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .tip-sheet { animation: none; }
}
.tip-sheet-grab { width: 36px; height: 4px; margin: 0 auto; border-radius: 4px; background: var(--border-card); }
.tip-sheet-q { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--text-secondary); text-align: center; }
.tip-sheet-amt {
  font-size: 2.125rem;
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.02em;
  color: var(--text-primary);
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.tip-sheet-unit { margin-right: 0.12em; font-size: 0.6em; font-weight: 700; color: var(--text-secondary); }
.tip-sheet-unit--after { margin: 0 0 0 0.25em; }
.tip-sheet-note {
  align-self: center;
  padding: 2px 12px;
  border-radius: 999px;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--text-secondary);
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.tip-sheet-note--on { background: var(--brand-accent-soft); color: var(--brand-accent-text); font-weight: 700; }
.tip-sheet-pad { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.tip-sheet-key {
  min-height: 48px;
  border: none;
  border-radius: 12px;
  background: var(--bg-input);
  color: var(--text-primary);
  font: 700 1.25rem 'Manrope', sans-serif;
  cursor: pointer;
}
.tip-sheet-key:active { transform: scale(0.97); }
.tip-sheet-key--blank { background: transparent; }

/* ── "A tip of …?" ── */
.tip-ask {
  position: absolute;
  left: 16px;
  right: 16px;
  top: 50%;
  z-index: 6;
  transform: translateY(-50%);
  padding: 20px 16px 16px;
  border-radius: 18px;
  background: var(--bg-primary);
  text-align: center;
}
.tip-ask-title { margin: 0 0 6px; font-size: 1.0625rem; font-weight: 800; color: var(--text-primary); }
.tip-ask-body { margin: 0 0 16px; font-size: 0.875rem; color: var(--text-secondary); }
.tip-ask-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.tip-ask-btn {
  min-height: 48px;
  border: 1.5px solid var(--border-card);
  border-radius: 12px;
  background: transparent;
  color: var(--text-primary);
  font: 700 0.9375rem 'Manrope', sans-serif;
  cursor: pointer;
}
.tip-ask-btn--yes { border-color: var(--btn-primary-bg); background: var(--btn-primary-bg); color: var(--btn-primary-fg); }
</style>
