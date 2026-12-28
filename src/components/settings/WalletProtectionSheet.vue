<template>
  <q-dialog v-model="open" position="bottom" :persistent="busy" aria-labelledby="protection-title" @before-show="home">
    <q-card class="protection-card" :class="$q.dark.isActive ? 'card_dark_style' : 'card_light_style'">
      <div class="form-sheet-grabber" aria-hidden="true"></div>
      <header class="form-sheet-header">
        <button v-if="pending" type="button" class="sheet-nav-icon" :aria-label="$t('Back')" :disabled="busy" @click="home">
          <Icon icon="tabler:chevron-left" width="22" />
        </button>
        <span v-else></span>
        <h2 id="protection-title" class="form-sheet-title" aria-live="polite">{{ title }}</h2>
        <button type="button" class="sheet-nav-icon" :aria-label="$t('Close')" :disabled="busy" @click="open = false">
          <Icon icon="tabler:x" width="20" />
        </button>
      </header>

      <div class="protection-body" :aria-busy="busy">
        <template v-if="!pending">
          <SettingsSection>
            <SettingsRow v-for="item in checks" :key="item.key" :label="$t(item.label)" :caption="$t(item.caption)"
              :tile="item.tile" :icon="item.icon" role="switch" :aria-label="$t(item.label)"
              :aria-checked="wallet.walletProtection[item.key]" :disabled="busy" @click="toggle(item.key)">
              <template #right><span class="switch" aria-hidden="true"></span></template>
            </SettingsRow>
          </SettingsSection>

          <SettingsSection v-if="wallet.protectSecrets">
            <SettingsRow :icon="wallet.verificationMethod === 'pin' ? 'tabler:dialpad' : 'tabler:fingerprint'" tile="#4A5568"
              :label="$t('Verify with')" :inline-value="wallet.verificationMethod === 'pin' ? $t('BuhoGO PIN') : $t('Phone lock')"
              :disabled="busy" @click="pending = { ...wallet.walletProtection }" />
          </SettingsSection>
          <div class="note">
            <Icon :icon="wallet.protectSecrets ? 'tabler:shield-check' : 'tabler:info-circle'" width="18" />
            <span>{{ wallet.protectSecrets ? $t('Recovery words and keys are also protected.') : $t('Use your phone lock or a private BuhoGO PIN.') }}</span>
          </div>
        </template>

        <template v-else-if="preparingPin">
          <div class="prepare">
            <Icon icon="tabler:key" width="32" />
            <h3>{{ $t('Keep your recovery words safe') }}</h3>
            <p>{{ $t('If you forget your PIN, you’ll need them to restore your wallet.') }}</p>
          </div>
          <label class="backup-confirm">
            <input v-model="confirmed" type="checkbox" />
            {{ $t('I have separate backups for linked wallets, imported keys and other recovery words.') }}
          </label>
          <button type="button" class="form-sheet-primary" :disabled="busy || !confirmed"
            @click="continuePin">
            {{ $t('Create a BuhoGO PIN') }}
          </button>
        </template>

        <template v-else>
          <SettingsChoiceGroup :title="title" hide-title :options="methods" :model-value="wallet.verificationMethod"
            :inert="busy" @update:model-value="choose">
            <template #indicator="{ checked }">
              <span class="method-radio" :class="{ 'is-selected': checked }" aria-hidden="true"></span>
            </template>
          </SettingsChoiceGroup>
          <SettingsSection v-if="wallet.verificationMethod === 'pin'">
            <SettingsRow :label="$t('Change PIN')" icon="tabler:key" tile="#557089"
              :disabled="busy" @click="save('pin', true)" />
          </SettingsSection>
        </template>
        <p v-if="hasRules && (pending?.sending || wallet.spendingCheckEnabled)" class="method-hint">{{ $t('Auto-Transfers run as usual. Rule changes need approval.') }}</p>
        <p v-if="error" class="form-sheet-error" role="alert">{{ error }}</p>
      </div>
    </q-card>
  </q-dialog>
  <RecoveryPhraseDialog v-if="backup" :key="backup.walletId || backup.kind" :model-value="true"
    mode="backup" pin-setup :kind="backup.kind" :wallet-id="backup.walletId"
    :more-backups="!!needsBackup || needsConfirmation"
    @update:model-value="backup = null" @continue="continuePin" />
</template>

<script setup>
import { computed, getCurrentInstance, nextTick, ref } from 'vue'
import { Icon } from '@iconify/vue'
import { useAutoWithdrawStore } from '../../stores/autoWithdraw'
import { useIdentityStore } from '../../stores/identity'
import { useWalletStore } from '../../stores/wallet'
import { walletBackupGroups } from '../../utils/backupStatus.js'
import { isBiometricAvailable } from '../../utils/biometric.js'
import RecoveryPhraseDialog from '../RecoveryPhraseDialog.vue'
import SettingsSection from './SettingsSection.vue'
import SettingsRow from './SettingsRow.vue'
import SettingsChoiceGroup from './SettingsChoiceGroup.vue'

const open = defineModel({ type: Boolean, default: false })
const { proxy } = getCurrentInstance()
const t = key => proxy.$t(key)
const wallet = useWalletStore()
const identity = useIdentityStore()
const transfers = useAutoWithdrawStore()
const hasRules = computed(() => transfers.rulesOf(wallet.wallets).length > 0)
const checks = [
  { key: 'sending', label: 'Confirm payments', caption: 'Before you send money', icon: 'tabler:send', tile: '#0A8F6C' },
  { key: 'opening', label: 'Lock app', caption: 'When you open or return to BuhoGO', icon: 'tabler:lock', tile: '#5A4FCF' },
]
const methods = computed(() => [
  { value: 'device', label: t('Phone lock'), caption: t('Face, fingerprint or phone passcode'), icon: 'tabler:fingerprint', tile: '#2F7BD9' },
  { value: 'pin', label: t('BuhoGO PIN'), caption: t('Six digits just for BuhoGO'), icon: 'tabler:dialpad', tile: '#4A5568' },
])
const pending = ref(null)
const preparingPin = ref(false)
const busy = ref(false)
const error = ref('')
const confirmed = ref(false)
const backup = ref(null)
const title = computed(() => !pending.value ? t('Wallet protection') : preparingPin.value ? t('BuhoGO PIN') : t('Choose one method'))
const needsBackup = computed(() => {
  const group = walletBackupGroups(wallet.wallets, wallet.hasBackedUp).find(group => !group.saved)
  if (group) return { kind: 'wallet', walletId: group.walletId }
  return identity.bootstrapped && !identity.backupConfirmed ? { kind: 'identity' } : null
})
const needsConfirmation = computed(() => wallet.wallets.some(w => w.type === 'nwc' || w.type === 'lnbits')
  || identity.externalIdentities.length > 0 || wallet.setAsideSparkWallets().length > 0)

function home() {
  pending.value = null
  preparingPin.value = false
  error.value = ''
  confirmed.value = false
}

// Only the first switch needs a method. Both switches reflect the saved state
// throughout verification, so cancelling never leaves protection looking active.
async function toggle(key) {
  if (busy.value) return
  const next = { ...wallet.walletProtection, [key]: !wallet.walletProtection[key] }
  if (wallet.protectSecrets) return save(wallet.verificationMethod, false, next)
  error.value = ''
  busy.value = true
  const { available } = await isBiometricAvailable()
  busy.value = false
  pending.value = next
  if (!available) await choose('pin')
}

async function choose(method) {
  if (busy.value) return
  if (method === 'pin') {
    busy.value = true
    try {
      await identity.hydrate()
      confirmed.value = false
    } catch {
      error.value = t('Could not save wallet protection. Your previous setting is still in use.')
      return
    } finally {
      busy.value = false
    }
    return continuePin()
  }
  await save(method)
}

// Keep the current phrase mounted through its success screen. Recheck the
// remaining wallets and identity only when the user chooses to continue.
async function continuePin() {
  backup.value = needsBackup.value
  if (backup.value) return
  preparingPin.value = needsConfirmation.value && !confirmed.value
  if (preparingPin.value) return
  await nextTick()
  if (open.value && pending.value) await save('pin')
}

async function save(method, replacePin = false, next = pending.value) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const needsDevice = wallet.verificationMethod === 'device' || ((next.opening || next.sending) && method === 'device')
    if (needsDevice && !(await isBiometricAvailable()).available) {
      error.value = t('Check your phone’s screen lock and try again.')
    } else if (await wallet.changeWalletProtection(next, { method, replacePin })) {
      home()
    } else {
      error.value = t('Unlock was not completed. Try again when you are ready.')
    }
  } catch {
    error.value = t('Could not save wallet protection. Your previous setting is still in use.')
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
  padding-bottom: max(24px, var(--safe-bottom, 0px));
}
.form-sheet-header { grid-template-columns: 48px 1fr 48px; }
.sheet-nav-icon:last-child { justify-self: end; }
.protection-body { padding: 14px 16px 0; }
.settings-section { margin: 0 0 12px; }
.settings-section :deep(.settings-row) { min-height: 64px; flex-wrap: nowrap; gap: 12px; }
.settings-section :deep(.settings-row-body) { min-width: 0; }
.settings-section :deep(.settings-row-label) { font-weight: 600; overflow-wrap: anywhere; }
.settings-section :deep(.settings-row-caption) { font-size: 13px; }
.settings-section :deep(.settings-row:focus-visible) { outline: 2px solid var(--brand-accent-text); outline-offset: -3px; border-radius: 14px; }
.switch {
  display: block; width: 48px; height: 28px; padding: 3px; border-radius: 99px;
  background: color-mix(in srgb, var(--text-primary) 30%, var(--bg-card));
  transition: background .16s ease;
}
.switch::after {
  content: ''; display: block; width: 22px; height: 22px; border-radius: 50%;
  background: white; box-shadow: 0 1px 3px #0003; transition: transform .16s ease;
}
[aria-checked=true] .switch { background: var(--brand-accent-text); }
[aria-checked=true] .switch::after { transform: translateX(20px); }
@media (prefers-reduced-motion: reduce) { .switch, .switch::after { transition: none; } }
.note, .method-hint { color: var(--text-secondary); font-size: 13px; line-height: 1.45; margin: 4px; }
.note { display: flex; align-items: flex-start; gap: 8px; }
.note svg { flex: none; }
.method-radio { display: block; width: 22px; height: 22px; border: 2px solid var(--text-muted); border-radius: 50%; }
.method-radio.is-selected { border: 7px solid var(--brand-accent-text); }
.prepare svg { color: var(--brand-accent-text); }
.prepare { text-align: center; padding: 4px 12px 0; }
.prepare h3 { font: 700 19px/1.35 'Manrope', sans-serif; margin: 10px 0 6px; }
.prepare p { color: var(--text-secondary); font-size: 15px; }
.backup-confirm { display: flex; align-items: center; gap: 12px; margin: 12px 4px; font-size: 14px; }
.backup-confirm input { width: 20px; height: 20px; flex-shrink: 0; accent-color: var(--brand-accent-text); }
.form-sheet-primary { width: 100%; margin-top: 8px; }
.form-sheet-error { margin: 12px 4px 0; }
</style>
