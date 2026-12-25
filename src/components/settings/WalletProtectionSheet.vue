<template>
  <q-dialog v-model="open" position="bottom" :persistent="busy" aria-labelledby="protection-title" @before-show="reset">
    <q-card class="protection-card" :class="$q.dark.isActive ? 'card_dark_style' : 'card_light_style'">
      <div class="form-sheet-grabber" aria-hidden="true"></div>
      <header class="form-sheet-header">
        <span aria-hidden="true"></span>
        <h2 id="protection-title" class="form-sheet-title">{{ $t('Wallet protection') }}</h2>
        <button type="button" class="sheet-nav-icon" :aria-label="$t('Close')" :disabled="busy" @click="open = false">
          <Icon icon="tabler:x" width="20" />
        </button>
      </header>

      <div class="protection-body">
        <SettingsChoiceGroup
          :title="$t('When to verify')"
          :options="options"
          :model-value="choice"
          :inert="busy"
          @update:model-value="select"
        />
        <template v-if="choice !== 'off'">
          <SettingsChoiceGroup
            :title="$t('Verify with')"
            :options="methods"
            :model-value="method"
            :inert="busy"
            @update:model-value="chooseMethod"
          />
          <p v-if="needsBackup">{{ $t('Check your recovery words first. You’ll need them if you forget your PIN.') }}</p>
          <template v-else>
            <p>{{ $t('Your recovery words and secret keys also require verification.') }}</p>
            <p v-if="choice === 'sending'">{{ $t('Confirm Auto-Transfer rules once. Payments run automatically.') }}</p>
            <label v-if="needsConfirmation" class="backup-confirm">
              <input v-model="confirmed" type="checkbox" />
              {{ $t('I can recover my linked wallets, imported keys and any other recovery phrases separately.') }}
            </label>
          </template>
        </template>
        <p v-if="error" class="form-sheet-error" role="alert">{{ error }}</p>
        <button type="button" class="form-sheet-primary" :disabled="busy || (needsConfirmation && !confirmed)" @click="save()">
          <q-spinner v-if="busy" size="18px" />
          {{ actionLabel }}
        </button>
        <button v-if="unchanged && wallet.walletPinId" type="button" class="form-sheet-cancel" :disabled="busy" @click="save(true)">
          {{ $t('Change PIN') }}
        </button>
      </div>
    </q-card>
  </q-dialog>

  <RecoveryPhraseDialog v-if="backup" :model-value="true" mode="backup" :kind="backup.kind"
    :wallet-id="backup.walletId" @update:model-value="backup = null" />
</template>

<script setup>
import { computed, getCurrentInstance, ref } from 'vue'
import { Icon } from '@iconify/vue'
import { useIdentityStore } from '../../stores/identity'
import { walletBackupGroups } from '../../utils/backupStatus.js'
import RecoveryPhraseDialog from '../RecoveryPhraseDialog.vue'
import { useWalletStore } from '../../stores/wallet'
import { isBiometricAvailable } from '../../utils/biometric.js'
import { protectionOptions } from '../../utils/biometricCopy.js'
import SettingsChoiceGroup from './SettingsChoiceGroup.vue'

const open = defineModel({ type: Boolean, default: false })
const { proxy } = getCurrentInstance()
const wallet = useWalletStore()
const identity = useIdentityStore()
const t = key => proxy.$t(key)
const options = computed(() => protectionOptions(t))
const methods = computed(() => [
  { value: 'device', label: t('Phone screen lock'), caption: t('Use your face, fingerprint or phone passcode.') },
  { value: 'pin', label: t('BuhoGO PIN'), caption: t('A private 6-digit PIN just for this app.') },
])
const choice = ref(wallet.walletProtection)
const method = ref('device')
const busy = ref(false)
const error = ref('')
const confirmed = ref(false)
const backup = ref(null)
const usePin = computed(() => choice.value !== 'off' && method.value === 'pin')
const unchanged = computed(() => choice.value === wallet.walletProtection && usePin.value === !!wallet.walletPinId)
const settingPin = computed(() => usePin.value && !wallet.walletPinId)
const needsBackup = computed(() => {
  if (!settingPin.value) return null
  const group = walletBackupGroups(wallet.wallets, wallet.hasBackedUp).find(group => !group.saved)
  if (group) return { kind: 'wallet', walletId: group.walletId }
  return identity.bootstrapped && !identity.backupConfirmed ? { kind: 'identity' } : null
})
const needsConfirmation = computed(() => settingPin.value && !needsBackup.value && (
  wallet.wallets.some(w => w.type === 'nwc' || w.type === 'lnbits')
  || identity.externalIdentities.length || wallet.setAsideSparkWallets().length
))
const actionLabel = computed(() => {
  if (needsBackup.value) return t('Check recovery words')
  if (settingPin.value) return t('Create a BuhoGO PIN')
  return unchanged.value ? t('Done') : t('Verify and save')
})

function select(mode) {
  choice.value = mode
  error.value = ''
}

function chooseMethod(value) {
  method.value = value
  error.value = ''
  confirmed.value = false
}

async function reset() {
  select(wallet.walletProtection)
  chooseMethod(wallet.walletPinId ? 'pin' : 'device')
  busy.value = true
  try {
    await identity.hydrate()
    if (!wallet.protectSecrets && !(await isBiometricAvailable()).available) chooseMethod('pin')
  } finally {
    busy.value = false
  }
}

async function save(replacePin = false) {
  if (busy.value) return
  if (needsBackup.value) {
    backup.value = needsBackup.value
    return
  }
  if (unchanged.value && !replacePin) {
    open.value = false
    return
  }
  busy.value = true
  error.value = ''
  try {
    const needsDevice = (wallet.protectSecrets && !wallet.walletPinId) || (choice.value !== 'off' && !usePin.value)
    if (needsDevice && !(await isBiometricAvailable()).available) {
      error.value = proxy.$t('Check your phone’s screen lock and try again.')
    } else if (await wallet.changeWalletProtection(choice.value, { usePin: usePin.value, replacePin })) {
      open.value = false
    } else {
      error.value = proxy.$t('Unlock was not completed. Try again when you are ready.')
    }
  } catch {
    error.value = proxy.$t('Could not save wallet protection. Your previous setting is still in use.')
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.protection-card {
  width: 100%;
  max-width: 560px;
  max-height: min(90dvh, calc(100dvh - var(--safe-top, 0px) - 8px));
  overflow-y: auto;
  border-radius: 24px 24px 0 0;
  padding-bottom: max(20px, var(--safe-bottom, 0px));
}
.sheet-nav-icon { justify-self: end; }
.protection-body { padding: 4px 16px 0; }
.settings-section { margin-bottom: 14px; }
.form-sheet-cancel { width: 100%; margin-top: 6px; }
.backup-confirm { display: flex; align-items: center; gap: 12px; margin: 12px 4px; font-size: 14px; }
.backup-confirm input { width: 20px; height: 20px; flex-shrink: 0; accent-color: var(--brand-accent-text); }
.protection-body p { margin: 8px 4px; font-size: 14px; line-height: 1.45; }
.protection-body p:not(.form-sheet-error) { color: var(--text-secondary); }
.form-sheet-primary { width: 100%; margin-top: 12px; }
</style>
