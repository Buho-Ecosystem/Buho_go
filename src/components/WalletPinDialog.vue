<template>
  <q-dialog :model-value="true" persistent maximized class="wallet-pin-dialog" aria-labelledby="pin-purpose">
    <div class="wallet-pin">
      <header>
        <button type="button" class="sheet-nav-icon" :aria-label="$t('Cancel')" @click="prompt.finish()">
          <Icon icon="tabler:x" width="20" />
        </button>
        <h2 id="pin-purpose" class="form-sheet-title">{{ help ? $t('Forgot your PIN?') : prompt.reason }}</h2>
      </header>
      <section v-if="help" class="recovery-help" aria-labelledby="pin-purpose">
        <h3 ref="helpHeading" tabindex="-1">{{ $t('Recover your wallet') }}</h3>
        <p>{{ $t('BuhoGO can’t reset your PIN.') }}</p>
        <ol>
          <li>
            <Icon icon="tabler:device-mobile-check" width="23" />
            <div>
              <strong>{{ $t('Keep BuhoGO installed') }}</strong>
              <p>{{ $t('Don’t erase the app’s data.') }}</p>
            </div>
          </li>
          <li>
            <Icon icon="tabler:device-mobile-plus" width="23" />
            <div>
              <strong>{{ $t('Use another trusted phone') }}</strong>
              <p>{{ $t('More ways to start') }} → {{ $t('Restore from backup') }}</p>
            </div>
          </li>
          <li>
            <Icon icon="tabler:key" width="23" />
            <div>
              <strong>{{ $t('Enter your 12 words') }}</strong>
              <p>{{ $t('Choose your wallet type and use its recovery words.') }}</p>
            </div>
          </li>
        </ol>
        <details>
          <summary>{{ $t('Other wallets, identities or keys?') }}<Icon icon="tabler:chevron-down" width="18" /></summary>
          <p>{{ $t('Use each wallet’s or identity’s own words. Reconnect linked wallets through their providers and import saved keys separately.') }}</p>
        </details>
        <p class="safety-note"><Icon icon="tabler:shield-lock" width="19" />{{ $t('Never share your PIN or recovery words, even with support.') }}</p>
        <button type="button" class="form-sheet-primary" @click="backToPin">{{ $t('Back to PIN') }}</button>
      </section>
      <div v-else class="pin-content">
        <Icon icon="tabler:lock" width="32" class="pin-mark" />
        <KioskPinPad ref="pad" :digits="6" :title="heading" :subtitle="hint" :disabled="busy || remaining > 0 || unavailable"
          :error-message="error" @complete="entered" />
        <button v-if="prompt.id" ref="helpButton" type="button" class="form-sheet-cancel" :disabled="busy" @click="showHelp">
          {{ $t('Forgot your PIN?') }}
        </button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Icon } from '@iconify/vue'
import { walletPins } from '../services/walletPin.js'
import { discardWalletPin, pinPrompt } from '../composables/useWalletPin.js'
import KioskPinPad from './KioskPinPad.vue'

const props = defineProps({ prompt: { type: Object, required: true } })
const { proxy } = getCurrentInstance()
const t = (key, args) => proxy.$t(key, args)
const pad = ref(null)
const busy = ref(true)
const confirming = ref(false)
const unavailable = ref(false)
const error = ref('')
const help = ref(false)
const helpHeading = ref(null)
const helpButton = ref(null)
const remaining = ref(0)
let first = ''
let timer

const heading = computed(() => props.prompt.id ? t('Enter your BuhoGO PIN')
  : confirming.value ? t('Confirm your PIN') : t('Choose a 6-digit PIN'))
const hint = computed(() => remaining.value > 0
  ? t('Try again in {seconds} s', { seconds: remaining.value })
  : props.prompt.id ? props.prompt.details || t('Use the PIN you chose in BuhoGO.') : t('Keep your PIN private. BuhoGO can’t reset it.'))

function countdown(until) {
  clearInterval(timer)
  const tick = () => {
    remaining.value = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    if (!remaining.value) clearInterval(timer)
  }
  tick()
  if (remaining.value) timer = setInterval(tick, 1000)
}

function showHelp() {
  pad.value?.reset()
  error.value = ''
  help.value = true
  nextTick(() => helpHeading.value?.focus())
}

function backToPin() {
  help.value = false
  nextTick(() => helpButton.value?.focus())
}

function failed() {
  unavailable.value = true
  error.value = t('Could not access your PIN. Close this screen and try again.')
}

async function entered(pin) {
  if (busy.value || remaining.value || unavailable.value) return
  const prompt = props.prompt
  busy.value = true
  error.value = ''
  pad.value.reset()
  try {
    if (prompt.id) {
      const result = await walletPins.check(prompt.id, pin)
      if (pinPrompt.value !== prompt) return
      if (result.ok) return prompt.finish(true)
      countdown(result.retryAt)
      error.value = t('Incorrect PIN')
    } else if (!confirming.value) {
      first = pin
      confirming.value = true
    } else if (first !== pin) {
      first = ''
      confirming.value = false
      error.value = t('PINs didn’t match. Choose your PIN again.')
    } else {
      first = ''
      const id = await walletPins.create(pin)
      if (pinPrompt.value === prompt) prompt.finish(id)
      else discardWalletPin(id)
    }
  } catch {
    failed()
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  const { prompt } = props
  try {
    if (prompt.id) {
      const until = await walletPins.retryAt(prompt.id)
      if (pinPrompt.value === prompt) countdown(until)
    }
  } catch {
    failed()
  } finally {
    busy.value = false
  }
})

onBeforeUnmount(() => {
  clearInterval(timer)
  first = ''
  props.prompt.finish()
})
</script>

<style scoped>
/* The app remains locked underneath this prompt until verification succeeds. */
:global(.q-dialog.wallet-pin-dialog) { z-index: 100001; }
.wallet-pin {
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
  color: var(--text-primary);
  padding: max(12px, var(--safe-top, 0px)) 20px max(16px, var(--safe-bottom, 0px));
  overflow-y: auto;
}
header { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; flex-shrink: 0; }
.pin-content { width: 100%; max-width: 360px; margin: auto; padding: 16px 0; text-align: center; }
.pin-mark { color: var(--brand-accent-text); margin-bottom: 16px; }
.recovery-help { width: 100%; max-width: 380px; margin: auto; padding: 20px 0; }
.recovery-help h3 { font: 700 22px/1.3 'Manrope', sans-serif; margin: 0; outline: none; }
.recovery-help ol { display: grid; gap: 20px; list-style: none; margin: 22px 0 0; padding: 0; }
.recovery-help li, .safety-note { display: flex; align-items: flex-start; gap: 12px; }
.recovery-help li svg {
  flex: none; color: var(--brand-accent-text); background: var(--brand-accent-soft);
  width: 40px; height: 40px; padding: 9px; border-radius: 14px;
}
.recovery-help strong { font: 650 16px/1.35 'Manrope', sans-serif; }
.recovery-help p { margin: 4px 0 0; font-size: 14px; line-height: 1.45; color: var(--text-secondary); }
.recovery-help details { margin: 16px 0; border-block: 1px solid var(--border-card); }
.recovery-help summary::-webkit-details-marker { display: none; }
.recovery-help summary svg { flex: none; }
.recovery-help details[open] summary svg { transform: rotate(180deg); }
.recovery-help summary { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 14px 0; cursor: pointer; font-weight: 600; color: var(--brand-accent-text); }
.recovery-help details p { margin: 0 0 14px; }
.recovery-help .safety-note { margin: 0 0 24px; gap: 8px; }
.safety-note svg { flex: none; }
.form-sheet-primary { width: 100%; }
.form-sheet-cancel { margin-top: 16px; }
.pin-content :deep(.pin-subtitle) { overflow-wrap: anywhere; color: var(--text-secondary); margin: 6px 0 24px; }
.pin-content :deep(.pin-dot-filled) { background: var(--brand-accent-text); border-color: var(--brand-accent-text); }
@media (max-height: 670px) {
  .recovery-help { padding: 8px 0; }
  .recovery-help ol { gap: 12px; margin-top: 16px; }
  .recovery-help details { margin: 10px 0; }
  .recovery-help .safety-note { margin-bottom: 14px; }
  .pin-mark { display: none; }
  .pin-content :deep(.pin-keypad) { max-width: 260px; }
  .form-sheet-cancel { margin-top: 4px; }
}
</style>
