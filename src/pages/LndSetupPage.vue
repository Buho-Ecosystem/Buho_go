<template>
  <q-page class="iform-sheet-page">
    <div class="iform-sheet-scrim" aria-hidden="true" @click="back"></div>
    <div class="iform-sheet" role="dialog" aria-modal="true" aria-labelledby="node-setup-title">
      <div class="iform-sheet-grab" aria-hidden="true"></div>
      <FormSheetStep back :title="$t(title)" :subtitle="subtitle" title-id="node-setup-title" @back="back">
        <template #icon><WalletLogoTile type="lnd" :size="48" /></template>
        <template v-if="showBeta" #title-extra><span class="iform-beta">{{ $t('Beta') }}</span></template>
        <template v-if="step === 'web'">
          <div class="node-download"><VueQrcode value="https://home.mybuho.de" :options="{ width: 140, margin: 3 }" /></div>
          <StoreBadges class="node-badges" />
        </template>
        <template v-else-if="step === 'code' || step === 'manual'">
          <div class="iform-secrow">
            <span class="iform-seclabel">{{ $t(step === 'code' ? 'Connection code' : 'Node details') }}</span>
            <button type="button" class="iform-scan" :disabled="busy" @click="scanning = true">{{ $t('Scan') }}</button>
          </div>
          <template v-if="step === 'code'">
            <div class="iform-group">
              <button type="button" class="iform-line" :disabled="busy" @click="paste">
                <span class="iform-line-label">{{ parsed ? parsed.host : $t('Paste connection code') }}
                  <small>{{ parsed ? $t('Code read') + ' · ' + parsed.port : 'lndconnect://' }}</small>
                </span>
              </button>
            </div>
            <p class="iform-hint">{{ $t('Find the connection code in your node software. BuhoGO shows what its key allows.') }}</p>
            <p v-if="showBeta" class="iform-hint">{{ $t('Beta. Connecting your own node is new in BuhoGO and still being tested.') }}</p>
            <button type="button" class="iform-secondary" :disabled="busy" @click="manual">{{ $t('Enter details by hand') }}</button>
            <button type="button" class="iform-secondary" :disabled="busy" @click="step = 'help'">{{ $t('Which key do I need?') }}</button>
          </template>
          <template v-else>
            <div class="iform-group">
              <label class="iform-row">{{ $t('Address') }}<input v-model.trim="form.host" autocomplete="off" autocapitalize="off" spellcheck="false" @blur="splitAddress"></label>
              <label class="iform-row">{{ $t('Port') }}<input v-model="form.port" inputmode="numeric" maxlength="5"></label>
              <label class="iform-row">{{ $t('Access key (macaroon)') }}<input v-model="form.macaroon" type="password" autocomplete="off" data-1p-ignore data-lpignore="true" spellcheck="false"></label>
              <label class="iform-row">{{ $t('Choose a macaroon file') }}<input type="file" accept=".macaroon,application/octet-stream" @change="keyFile"></label>
              <label class="iform-row">{{ $t('Certificate (optional)') }}<textarea v-model="form.certificate" rows="2" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
            </div>
          </template>
        </template>
        <template v-else-if="step === 'help'">
          <p class="iform-hint">{{ $t('A full-access key can also manage your node. An invoice key can receive payments. You can make a pay-and-receive key with this command.') }}</p>
          <div class="iform-group"><code class="node-command">{{ keyCommand }}</code>
            <button class="iform-secondary" type="button" @click="copyCommand(keyCommand)">{{ $t(copied ? 'Copied' : 'Copy command') }}</button>
          </div>
          <p class="iform-hint">{{ $t('Run it on your node. Then choose Enter details by hand and paste the key it prints.') }}</p>
        </template>
        <template v-else-if="step === 'fingerprint'">
          <template v-if="previousFingerprint && previousFingerprint !== fingerprint"><p class="iform-seclabel">{{ $t('Previous certificate fingerprint') }}</p>
            <code class="node-command">{{ fingerprintLines(previousFingerprint) }}</code></template>
          <p class="iform-seclabel">{{ $t('Certificate fingerprint') }}</p>
          <code class="node-command">{{ fingerprintLines(fingerprint) }}</code>
          <p class="iform-hint">{{ $t('This command shows it on your node.') }}</p>
          <div class="iform-group"><code class="node-command">{{ fingerprintCommand }}</code>
            <button class="iform-secondary" type="button" @click="copyCommand(fingerprintCommand)">{{ $t(copied ? 'Copied' : 'Copy command') }}</button>
          </div>
        </template>
        <template v-else-if="step === 'found' || step === 'insufficient'">
          <div v-if="step === 'found'" class="iform-group">
            <label class="iform-row">{{ $t('Name') }}<input v-model.trim="name" maxlength="80" :readonly="!!replaceId"></label>
            <div v-if="balance != null" class="iform-line"><span class="iform-line-label">{{ $t('Balance') }}</span>{{ wallet.balanceHidden ? '••••' : formatAmount(balance, wallet.useBip177Format) }}</div>
            <div v-if="network && network !== 'mainnet'" class="iform-line"><span class="iform-line-label">{{ $t('Network') }}</span>{{ network }}</div>
          </div>
          <LndAccess v-if="oldWallet" :title="$t('Previous access')" :permissions="oldWallet.connectionData.permissions || []" />
          <LndAccess :permissions="parsed?.permissions || []" />
          <p v-if="oldWallet" class="iform-hint">{{ $t('The old key stays valid until you revoke it on your node.') }}</p>
          <p v-if="step === 'found'" class="iform-hint">{{ $t(accessHint) }}</p>
          <p v-if="parsed?.expiresAt" class="iform-hint">{{ $t('Works until') }} {{ new Date(parsed.expiresAt).toLocaleString($i18n.locale) }}</p>
          <p v-if="parsed?.caveats?.ipBound" class="iform-hint">{{ $t('This key works from its permitted network only.') }}</p>
        </template>
        <p v-if="error" role="alert" class="iform-hint">{{ $t(error) }}</p>
        <template #footer>
          <q-btn v-if="action" no-caps unelevated class="iform-connect full-width" :class="$q.dark.isActive ? 'dialog_add_btn_dark' : 'dialog_add_btn_light'"
            :disable="disabled" :loading="busy" :label="$t(action)" @click="next" />
        </template>
      </FormSheetStep>
    </div>
    <ScannerOverlay v-if="scanning" active :title="$t('Scan QR code')" :prompt="$t('Scan the connection code your node shows')" @scanned="scan" @close="scanning = false" />
  </q-page>
</template>

<script setup>
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { Capacitor } from '@capacitor/core';
import VueQrcode from '@chenfengyuan/vue-qrcode';
import FormSheetStep from '../components/sheets/FormSheetStep.vue';
import ScannerOverlay from '../components/ScannerOverlay.vue';
import StoreBadges from '../components/StoreBadges.vue';
import WalletLogoTile from '../components/settings/WalletLogoTile.vue';
import LndAccess from '../components/lnd/LndAccess.vue';
import { useWalletStore } from '../stores/wallet.js';
import { connectWallet } from '../utils/connectWallets.js';
import { formatAmount } from '../utils/amountFormatting.js';
import { bytesHex } from '../utils/lndCodec.js';
import { readNodeAddress, readNodeConnection } from '../utils/lndConnect.js';
import { lndAccess } from '../utils/lndMacaroon.js';
import { lndAttention } from '../utils/lndAttention.js';
import { importSensitive } from '../utils/sensitiveClipboard.js';
import { writeClipboardCrossPlatform } from '../utils/shopClipboard.js';
import { peekCertificate } from '../services/nodeHttp.js';
import { takeNodeConnection } from '../services/nodeConnectionIntake.js';
import { LndWalletProvider } from '../providers/LndWalletProvider.js';

const { proxy } = getCurrentInstance();
const wallet = useWalletStore(), router = useRouter(), route = useRoute();
const entry = connectWallet('lnd'), replaceId = typeof route.query.wallet === 'string' ? route.query.wallet : null;
const step = ref(Capacitor.isNativePlatform() ? 'code' : 'web');
const previousFingerprint = ref('');
const oldWallet = computed(() => wallet.wallets.find(w => w.id === replaceId && w.type === 'lnd'));
onMounted(() => {
  // Taken on the web too, where it cannot be used: the key does not stay behind.
  const code = takeNodeConnection();
  if (replaceId && !oldWallet.value) router.replace('/settings');
  else if (code && step.value === 'code') scan(code);
});
const form = reactive({ host: '', port: '8080', macaroon: '', certificate: '' });
const parsed = shallowRef(null), fingerprint = ref(''), approvedPin = ref(null), name = ref(''), network = ref(''), balance = ref(null);
const scanning = ref(false), busy = ref(false), error = ref(''), copied = ref(false);
const keyCommand = 'lncli bakemacaroon info:read offchain:read offchain:write invoices:read invoices:write';
const fingerprintCommand = 'openssl x509 -noout -fingerprint -sha256 -in ~/.lnd/tls.cert';
// Eight pairs to a line, written as the command on the node prints them, so two can be compared line by line.
const fingerprintLines = (sha256) => (sha256 || '').toUpperCase().match(/../g)?.join(':').match(/.{1,24}/g).join('\n');
let generation = 0, probe;
const isConnect = computed(() => ['code', 'manual'].includes(step.value));
// Beta belongs to connecting a node, not to changing the key of one already in use.
const showBeta = computed(() => entry.beta && isConnect.value && !replaceId);
// A pasted https://host:port fills both fields, so the port field never disagrees with it.
function splitAddress() {
  try {
    const { host, port } = readNodeAddress(form.host);
    form.host = host;
    if (port != null) form.port = String(port);
  } catch { /* Connect names the problem. */ }
}
const title = computed(() => ({ web: 'Your node, in the app', help: 'Which key do I need?', fingerprint: 'Is this your node?',
  found: 'Node found', insufficient: 'This key is not enough' })[step.value] || (replaceId ? 'Use another key' : 'Connect your node'));
const subtitle = computed(() => {
  if (step.value === 'found') return parsed.value?.host || '';
  const key = { code: replaceId ? 'Scan a new code from the same node.' : 'Scan the connection code your node shows', manual: 'Enter your node details',
    fingerprint: 'Compare this fingerprint with the one shown on your node before you continue.',
    web: 'Connect your node in BuhoGO for Android or iPhone. The app checks its certificate.',
    insufficient: 'This key does not allow payments or balance access.' }[step.value];
  return key ? proxy.$t(key) : '';
});
const action = computed(() => ({ web: 'Close', code: 'Connect', manual: 'Connect', fingerprint: 'Fingerprints match',
  found: replaceId ? 'Replace key' : 'Add wallet', insufficient: 'Scan another code' })[step.value]);
const disabled = computed(() => (step.value === 'code' && !parsed.value) ||
  (step.value === 'manual' && !(form.host && form.port && form.macaroon)) || (step.value === 'found' && !name.value));
const accessHint = computed(() => {
  const access = lndAccess(parsed.value?.permissions);
  if (access.manage) return 'Anyone with this key can spend the Bitcoin on your node and manage it. It stays in secure storage on this phone.';
  if (parsed.value?.permissions.includes('offchain:write')) return 'Anyone with this key can spend the Bitcoin on your node. It stays in secure storage on this phone.';
  if (!access.balance) return 'This key does not share the balance.';
  if (!access.send && !access.receive) return 'This wallet is view only.';
  if (!access.send) return 'This wallet receives only.';
  return 'The key stays in secure storage on this phone.';
});
function clear() {
  generation++; probe?.disconnect(); probe = null; parsed.value = null; fingerprint.value = ''; previousFingerprint.value = ''; approvedPin.value = null;
  balance.value = null; network.value = ''; form.macaroon = ''; form.certificate = ''; error.value = ''; copied.value = false;
}
function manual() { clear(); step.value = 'manual'; }
function back() {
  if (busy.value) return;
  if (['code', 'web'].includes(step.value)) { clear(); router.replace(replaceId ? '/settings' : '/connect-wallet'); }
  else { clear(); step.value = 'code'; }
}
let committed = false;
onBeforeRouteLeave(() => !busy.value || committed);
onBeforeUnmount(clear);
async function run(task) {
  if (busy.value) return;
  busy.value = true; error.value = '';
  const ticket = generation;
  try { await task(() => ticket === generation); }
  catch (e) { if (ticket === generation) error.value = lndAttention(e); }
  finally { busy.value = false; }
}
function paste() {
  return run(async current => {
    const data = await importSensitive(readNodeConnection);
    if (current()) { parsed.value = data; step.value = 'code'; }
  });
}
function scan(code) {
  scanning.value = false;
  return run(async current => { const data = await readNodeConnection(code); if (current()) { parsed.value = data; step.value = 'code'; } });
}
async function keyFile(event) {
  const file = event.target.files?.[0]; event.target.value = '';
  if (!file) return;
  await run(async current => {
    if (file.size > 65536) throw new Error('NODE_INVALID_MACAROON');
    const key = bytesHex(new Uint8Array(await file.arrayBuffer()));
    if (current()) form.macaroon = key;
  });
}
async function copyCommand(command) {
  try { await writeClipboardCrossPlatform(command); copied.value = true; } catch { copied.value = false; }
}
async function next() {
  if (step.value === 'web') return back();
  if (step.value === 'insufficient') { clear(); step.value = 'code'; scanning.value = true; return; }
  await run(async current => {
    if (step.value === 'found') {
      if (replaceId) await wallet.replaceLndWalletKey(replaceId, parsed.value, approvedPin.value);
      else await wallet.addLndWallet(parsed.value, name.value);
      if (current()) { committed = true; clear(); await router.replace(replaceId ? '/settings' : '/wallet'); }
      return;
    }
    const data = step.value === 'manual' ? await readNodeConnection(form) : parsed.value;
    if (!current()) return;
    parsed.value = data;
    if (data.expiresAt != null && data.expiresAt <= Date.now()) throw new Error('NODE_KEY_EXPIRED');
    if (step.value === 'fingerprint') approvedPin.value = fingerprint.value;
    if (!data.trust) {
      if (step.value === 'fingerprint') data.trust = { mode: 'pin', sha256: fingerprint.value };
      else {
        const cert = await peekCertificate({host:data.host, port:data.port});
        if (!current()) return;
        if (!cert.trustedBySystem) {
          if (replaceId) {
            try { await wallet.checkLndReplacement(replaceId, {...data, trust:{mode:'pin',sha256:cert.sha256}}); }
            catch (e) {
              if (e.message !== 'NODE_CONFIRM_NEW_PIN') throw e;
              previousFingerprint.value = e.previousPin || '';
            }
          }
          if (!current()) return;
          fingerprint.value = cert.sha256; step.value = 'fingerprint'; return;
        }
        data.trust = replaceId && wallet.wallets.find(w => w.id === replaceId)?.connectionData.trust?.mode === 'pin'
          ? { mode:'pin', sha256:cert.sha256 } : { mode: 'system' };
      }
    }
    if (replaceId) {
      try { await wallet.checkLndReplacement(replaceId, data, approvedPin.value); }
      catch (e) {
        if (e.message !== 'NODE_CONFIRM_NEW_PIN') throw e;
        previousFingerprint.value = e.previousPin || '';
        fingerprint.value = data.trust.sha256; step.value = 'fingerprint'; return;
      }
    }
    if (!current()) return;
    const access = lndAccess(data.permissions);
    if ((!access.see && !access.receive && !access.send) || !data.permissions.some(p => ['info:read','offchain:read','invoices:read'].includes(p))) {
      step.value = 'insufficient'; return;
    }
    probe = new LndWalletProvider('setup', data, { credentials: async () => ({ macaroon: data.macaroon, trust: data.trust }) });
    try {
      await probe.connect();
      const info = await probe.getInfo();
      const knownKey = replaceId && wallet.wallets.find(w => w.id === replaceId)?.connectionData.pubkey;
      if (knownKey && info.pubkey && knownKey !== info.pubkey) throw new Error('NODE_DIFFERENT_NODE');
      const amount = access.balance ? (await probe.getBalance()).balance : null;
      if (!current()) return;
      network.value = info.network || ''; balance.value = amount;
      name.value = (replaceId && wallet.wallets.find(w => w.id === replaceId)?.name) || info.alias || data.host;
      step.value = 'found'; form.macaroon = ''; form.certificate = '';
    } finally { probe?.disconnect(); probe = null; }
  });
}
</script>

<style scoped>
.node-download, .node-badges { display: flex; justify-content: center; margin: 16px 0; }
.node-command { display: block; padding: 14px; overflow-wrap: anywhere; white-space: pre-line; font-size: .9rem; }
.iform-hint:has(+ .iform-group) { margin-bottom: 8px; }
.iform-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.iform-row input, .iform-row textarea { flex: 1 1 130px; min-width: 0; border: 0; background: transparent; color: inherit; font: inherit; }
.iform-row input[type=file] { max-width: 100%; }
</style>
