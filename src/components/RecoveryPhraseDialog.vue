<template>
  <q-dialog
    :model-value="modelValue"
    :maximized="pinSetup || $q.screen.lt.sm"
    :persistent="busy"
    class="recovery-dialog"
    :aria-label="title"
    @update:model-value="close"
    @hide="$emit('closed')"
  >
    <q-card class="recovery-card" :class="{ 'pin-backup': pinSetup }">
      <BackupSuccessScreen v-if="!pinSetup && step === 'done'" :kind="kind" @done="close" />
      <template v-else>
        <header v-if="pinSetup" class="recovery-header">
          <button type="button" class="recovery-nav sheet-nav-icon" :disabled="busy" :aria-label="$t('Back')"
            @click="step === 'prepare' || step === 'done' ? close() : goBack()">
            <Icon icon="tabler:arrow-left" width="22" />
          </button>
          <BuhoWordmark />
        </header>
        <header v-else class="recovery-header">
          <button v-if="step !== 'prepare'" type="button" class="recovery-nav" :disabled="busy" :aria-label="$t('Back')" @click="goBack">
            <Icon icon="tabler:arrow-left" width="24" height="24" />
          </button>
          <h1 ref="heading" tabindex="-1" :class="{ 'recovery-sr-only': step !== 'prepare' }">{{ title }}</h1>
          <button v-if="step === 'prepare'" type="button" class="recovery-nav" :disabled="busy" :aria-label="$t('Close')" @click="close">
            <Icon icon="tabler:x" width="26" height="26" />
          </button>
        </header>

        <div ref="body" class="recovery-body" :class="`recovery-body--${step}`">
          <template v-if="pinSetup">
            <BackupIllustration v-if="step === 'prepare' || step === 'done'" :variant="step" />
            <h1 ref="heading" tabindex="-1">{{ title }}</h1>
          </template>
          <template v-if="pinSetup && step === 'prepare'">
            <p class="pin-explanation">{{ $t(isIdentity
              ? 'If you forget your PIN, you’ll need these words to recover your identity.'
              : 'If you forget your PIN, you’ll need these words to get your wallet back.') }}</p>
            <p class="paper-tip">{{ $t('Use pen and paper. Never take a photo or screenshot.') }}</p>
          </template>
          <p v-else-if="step === 'done'" class="pin-explanation">
            {{ $t(moreBackups ? 'Keep this list safe. Check your other backups before setting a PIN.'
              : 'Keep your paper somewhere safe. You’re ready to set your 6-digit PIN.') }}
          </p>
          <template v-else-if="step === 'prepare'">
            <p class="recovery-intro">{{ $t('wosBackup.intro') }}</p>
            <div class="recovery-notice">
              <p>{{ $t(wallet.protectSecrets ? 'wosBackup.revealWithUnlock' : 'wosBackup.reveal') }}</p>
              <p>{{ $t(isIdentity ? 'wosBackup.keepIdentity' : 'wosBackup.keepWallet') }}</p>
              <p>{{ $t('wosBackup.privatePlace') }}</p>
              <p>{{ $t('wosBackup.noPhoto') }} <strong>{{ $t('wosBackup.usePaper') }}</strong></p>
            </div>
            <div class="recovery-art">
              <svg class="recovery-illustration" viewBox="0 0 96 96" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 8h34l18 18v62H12zM46 8v20h18M23 23h12M23 40h29M23 52h29M23 64h29M23 76h29M77 10h10v58l-5 18-5-18zM77 23h10M82 23v45M77 68h10" />
              </svg>
            </div>
          </template>

          <template v-else-if="step === 'write'">
            <p class="recovery-instruction">{{ $t(pinSetup ? 'Copy the label and each word in order.' : 'wosBackup.write') }}</p>
            <p class="recovery-paper-label">{{ paperLabel }}</p>
            <ol class="recovery-word-grid recovery-words" :aria-label="$t('Recovery words')">
              <li v-for="(word, index) in words" :key="index" class="recovery-word-tile">
                <span class="recovery-word-number" aria-hidden="true">{{ index + 1 }}</span>
                <span v-if="visible"><span class="recovery-sr-only">{{ $t('Word {number}', { number: index + 1 }) }}: </span>{{ word }}</span>
                <span v-else aria-hidden="true">••••••</span>
              </li>
            </ol>
            <button v-if="!visible" type="button" class="recovery-show" @click="reveal">{{ $t('Show words') }}</button>
            <p v-if="mode === 'backup' && !pinSetup" class="recovery-footnote">{{ $t('wosBackup.checkNext') }}</p>
          </template>

          <template v-else-if="step === 'check'">
            <p class="recovery-instruction">{{ $t(pinSetup ? 'Tap each word in the order you wrote it down.' : 'wosBackup.check') }}</p>
            <MnemonicOrderVerify :mnemonic="words" :busy="busy" :show-progress="pinSetup" @complete="checkComplete = $event" />
          </template>

          <div v-if="error" class="recovery-error" role="alert">{{ errorMessage }}</div>
        </div>

        <footer class="recovery-footer">
          <label v-if="step === 'prepare'" class="recovery-acknowledgement">
            <input v-model="acknowledged" type="checkbox" role="switch" :disabled="busy" />
            <span class="recovery-consent-track" aria-hidden="true"><span /></span>
            <span>{{ $t(pinSetup ? 'I’m somewhere private' : 'wosBackup.understand') }}</span>
          </label>
          <q-btn
            unelevated no-caps class="recovery-primary" :loading="busy" :disable="!canContinue"
            :label="actionLabel"
            @click="advance"
          />
        </footer>
      </template>
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import { useWalletStore } from '../stores/wallet';
import { useIdentityStore } from '../stores/identity';
import { useRecoveryPhraseFlow } from '../composables/useRecoveryPhraseFlow.js';
import { walletBackupGroups } from '../utils/backupStatus.js';
import { translateErrorCode } from '../utils/userErrors';
import MnemonicOrderVerify from './MnemonicOrderVerify.vue';
import BackupIllustration from './BackupIllustration.vue';
import BuhoWordmark from './BuhoWordmark.vue';
import BackupSuccessScreen from './BackupSuccessScreen.vue';

const props = defineProps({
  modelValue: Boolean,
  pinSetup: Boolean,
  moreBackups: Boolean,
  kind: { type: String, required: true, validator: value => ['wallet', 'identity'].includes(value) },
  mode: { type: String, required: true, validator: value => ['backup', 'view'].includes(value) },
  walletId: { type: String, default: null },
});
const emit = defineEmits(['update:modelValue', 'verified', 'closed', 'continue']);
const { proxy } = getCurrentInstance();
const t = (key, params) => proxy.$t(key, params);
const wallet = useWalletStore();
const identity = useIdentityStore();
const target = ref(null);
const fingerprint = ref(null);
const acknowledged = ref(false);
const checkComplete = ref(false);
// Why the wallet store refused to save the confirmation (WALLET_STATE_*), if it said.
const saveRefusal = ref('');
const heading = ref(null);
const body = ref(null);
const isIdentity = computed(() => props.kind === 'identity');
const title = computed(() => {
  if (!props.pinSetup) return t(isIdentity.value ? 'wosBackup.identityTitle' : 'wosBackup.walletTitle');
  if (step.value === 'write') return t('Write down all {count} words', { count: words.value.length });
  if (step.value === 'check') return t('Check your backup');
  if (step.value === 'done') return t('Backup checked');
  return t(isIdentity.value ? 'Back up your identity' : 'Back up before you set a PIN');
});
const actionLabel = computed(() => {
  if (!props.pinSetup) return props.mode === 'view' && step.value === 'write' ? t('Done') : t('wosBackup.next');
  if (step.value === 'prepare') return t(isIdentity.value ? 'Show my recovery words' : 'Show my 12 words');
  if (step.value === 'write') return t('I wrote them down');
  if (step.value === 'check') return t('Confirm backup');
  return t(props.moreBackups ? 'Continue backup' : 'Create my PIN');
});
const sparkNames = computed(() => walletBackupGroups(wallet.wallets, wallet.hasBackedUp).find(group => group.type === 'spark')?.names || []);
// One phrase covers every Spark wallet, so with several the count stands in for a list of names.
const detail = computed(() => isIdentity.value ? t('Identity')
  : target.value?.setAside ? `${target.value.name || t('Wallet')} · Spark`
  : target.value?.type === 'spark'
    ? (sparkNames.value.length > 1 ? t('{count} Spark wallets', { count: sparkNames.value.length }) : `${sparkNames.value[0] || t('Wallet')} · Spark`)
    : `${target.value?.name || t('Wallet')} · Arkade`);
// What gets written next to the words: it must stay true when wallets are added or renamed later.
const paperLabel = computed(() => (target.value?.type === 'spark' && !isIdentity.value && !target.value.setAside ? 'BuhoGO · Spark' : `BuhoGO · ${detail.value}`));

const flow = useRecoveryPhraseFlow({
  async authorize() {
    if (!wallet.protectSecrets) return true;
    return wallet.verifyWallet(t('Verify it is you to reveal your recovery phrase'));
  },
  async load() {
    if (isIdentity.value) {
      await identity.ensureIdentity();
      fingerprint.value = identity.fingerprint;
      return identity.getMnemonic();
    }
    if (!target.value) throw new Error('Wallet missing');
    return wallet.getMnemonicForWallet(target.value.id);
  },
  async save() {
    saveRefusal.value = '';
    if (isIdentity.value) {
      if (!fingerprint.value || fingerprint.value !== identity.fingerprint) throw new Error('Identity changed');
      await identity.confirmBackup();
    } else {
      if (!wallet.wallets.some(w => w.id === target.value?.id)) throw new Error('Wallet removed');
      try {
        await wallet.confirmBackup(target.value.id);
      } catch (failure) {
        saveRefusal.value = translateErrorCode(failure, t) || '';
        throw failure;
      }
    }
  },
  onVerified: () => emit('verified'),
});
const { step, words, visible, busy, error, reset, start, reveal, check, back, confirm } = flow;
const canContinue = computed(() => {
  if (step.value === 'prepare') return acknowledged.value;
  if (step.value === 'write') return visible.value;
  if (step.value === 'check') return checkComplete.value;
  return step.value === 'done' && props.pinSetup;
});
const errorMessage = computed(() => error.value === 'auth'
  ? t('Unlock was not completed. Try again when you are ready.')
  : error.value === 'save' ? (saveRefusal.value || t('Backup status could not be saved. Your paper is unchanged. Try confirming again.'))
    : t('Recovery words could not be opened. Try again.'));

function resetSession() {
  reset();
  acknowledged.value = false;
  checkComplete.value = false;
}
function close() { if (!busy.value) { resetSession(); emit('update:modelValue', false); } }
async function advance() {
  if (busy.value || !canContinue.value) return;
  if (step.value === 'prepare') {
    await start();
    // A native unlock can background the document. Never reveal until it is visible.
    if (document.hidden) resetSession();
    else if (props.modelValue) reveal();
  } else if (step.value === 'write') {
    if (props.mode === 'view') close();
    else { checkComplete.value = false; check(); }
  } else if (step.value === 'check') await confirm();
  else if (step.value === 'done') emit('continue');
}
function goBack() {
  back();
  checkComplete.value = false;
  if (step.value === 'prepare') acknowledged.value = false;
  else if (!document.hidden) reveal();
}
watch(() => props.modelValue, (open) => {
  resetSession();
  if (open) {
    const active = wallet.activeWallet;
    // A wallet set aside on another phrase (view only) is not on the list.
    const setAside = () => wallet.setAsideSparkWallets().find(w => w.id === props.walletId);
    target.value = props.walletId ? (wallet.wallets.find(w => w.id === props.walletId) || { ...setAside(), type: 'spark', setAside: true })
      : (['spark', 'arkade'].includes(active?.type) ? active : wallet.sparkWallet || wallet.arkadeWallet);
    fingerprint.value = identity.fingerprint;
  }
}, { immediate: true });
watch(() => identity.fingerprint, (value, previous) => {
  if (props.modelValue && isIdentity.value && previous && value !== previous) resetSession();
});
watch(step, async () => { await nextTick(); if (body.value) body.value.scrollTop = 0; heading.value?.focus(); });
function onVisibilityChange() {
  if (document.hidden && props.modelValue && step.value !== 'done' && (step.value !== 'prepare' || !busy.value)) resetSession();
}
onMounted(() => document.addEventListener('visibilitychange', onVisibilityChange));
onBeforeUnmount(() => { document.removeEventListener('visibilitychange', onVisibilityChange); resetSession(); });
</script>

<style src="../css/recovery.css"></style>

<style scoped>
.pin-backup {
  background: radial-gradient(ellipse at 50% 25%, var(--brand-accent-soft), transparent 49%), var(--bg-card);
  height: 100dvh;
  max-height: 100dvh;
}
.pin-backup > * { width: 100%; max-width: 478px; margin-inline: auto; }
.pin-backup .recovery-header { display: grid; grid-template-columns: 44px 1fr 44px; }
.pin-backup .recovery-body { text-align: center; padding-block: 12px; }
.pin-backup h1 {
  margin: 0 auto; max-width: 17ch; outline: none;
  font: 780 clamp(27px, 8vw, 38px)/1.13 'Manrope', sans-serif;
  letter-spacing: -.04em; text-wrap: balance; overflow-wrap: anywhere;
}
.pin-backup .recovery-body--done { display: flex; flex-direction: column; }
.pin-backup .art { flex: none; margin-top: auto; font-size: clamp(10px, min(4.5vw, 2dvh), 20px); }
.pin-explanation, .paper-tip { margin: 16px auto 0; max-width: 34ch; font-size: 16px; line-height: 1.45; text-wrap: balance; }
.pin-explanation, .pin-backup .recovery-instruction { color: var(--text-secondary); }
.paper-tip { font-weight: 650; }
.pin-backup .recovery-body--prepare .paper-tip, .pin-backup .recovery-body--done p { margin-bottom: auto; }
.pin-backup .recovery-instruction { margin: 12px auto 18px; text-wrap: balance; }
.pin-backup .recovery-paper-label { margin: 0 auto 16px; font-size: 16px; font-weight: 700; color: var(--brand-accent-text); }
.pin-backup .recovery-acknowledgement { margin-inline: auto; }
.pin-backup .recovery-primary { border-radius: 16px; font-size: 16px; }
.pin-backup :deep(.recovery-word-grid) { row-gap: 12px; }
@media (max-height: 740px) {
  .pin-backup .art { font-size: 10px; margin-bottom: 1.6em; }
  .pin-backup h1 { font-size: 25px; }
  .pin-explanation, .paper-tip, .pin-backup .recovery-instruction { font-size: 15px; margin: 10px auto; }
  .pin-backup .recovery-paper-label { margin-bottom: 8px; }
  .pin-backup :deep(.recovery-word-grid) { row-gap: 6px; }
  .pin-backup :deep(.recovery-word-tile) { min-height: 44px; }
}
@media (max-height: 590px) {
  .pin-backup .art { font-size: 8px; }
  .pin-backup .recovery-body { padding-block: 6px; }
}
@media (max-height: 520px) { .pin-backup .art { display: none; } }
</style>
