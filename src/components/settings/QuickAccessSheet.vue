<!-- Android owns both lists. Read them again on open and after system confirmation. -->
<template>
  <q-dialog
    v-model="open"
    position="bottom"
    transition-show="slide-up"
    transition-hide="slide-down"
    :class="$q.dark.isActive ? 'dialog_dark' : 'dialog_light'"
    data-replaceable
    @show="onShow"
    @hide="onHide"
  >
    <q-card class="qa-card" :class="$q.dark.isActive ? 'card_dark_style' : 'card_light_style'">
      <div class="form-sheet-grabber" aria-hidden="true"></div>
      <header class="form-sheet-header">
        <span aria-hidden="true"></span>
        <h2 class="form-sheet-title">{{ $t('Quick access') }}</h2>
        <button type="button" class="form-sheet-cancel qa-done" @click="open = false">{{ $t('Done') }}</button>
      </header>

      <div class="qa-body">
        <p v-if="unavailableNote" class="qa-note" role="status">{{ unavailableNote }}</p>

        <p id="qa-prompt" class="qa-hint">{{ $t('Where would you like a shortcut?') }}</p>
        <div class="qa-places" role="group" aria-labelledby="qa-prompt">
          <button type="button" :aria-pressed="!home" @click="home = false">{{ $t('Quick Settings') }}</button>
          <button type="button" :aria-pressed="home" @click="home = true">{{ $t('Home screen') }}</button>
        </div>

        <SettingsSection v-if="!home || pinSupported">
          <SettingsRow
            v-for="row in rows"
            :key="row.id"
            :label="row.shortLabel"
            :interactive="false"
            tiled
          >
            <template #icon>
              <svg class="qa-icon" :class="'qa-' + row.icon" viewBox="0 0 24 24" aria-hidden="true">
                <path :d="glyphs[row.icon]" />
              </svg>
            </template>
            <template #right>
              <span v-if="home ? pinnedIds.includes(row.id) : tiles.added[row.id]" class="qa-added">
                <Icon icon="tabler:check" width="16" height="16" />
                {{ $t('Added') }}
              </span>
              <button
                v-else-if="home || tiles.canRequest"
                type="button"
                class="qa-add"
                :disabled="busy !== null || !!unavailableNote"
                :aria-label="home
                  ? $t('Add {name} to the Home screen', { name: row.shortLabel })
                  : $t('Add the {name} tile', { name: row.shortLabel })"
                @click="home ? pinShortcut(row) : addTile(row)"
              >
                {{ $t('Add') }}
              </button>
            </template>
          </SettingsRow>
          <template #footer>{{ home ? menuFooter : tilesFooter }}</template>
        </SettingsSection>
        <p v-else class="qa-hint">{{ menuFooter }}</p>
      </div>
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, onBeforeUnmount, ref } from 'vue';
import { useQuasar } from 'quasar';
import { Icon } from '@iconify/vue';
import { App } from '@capacitor/app';
import { useWalletStore } from '../../stores/wallet.js';
import { TILE_KINDS, getPinnedShortcuts, getTiles, requestAddTile, requestPinShortcut } from '../../services/quickAccess.js';
import { homeShortcuts } from '../../utils/quickAccessPlan.js';
import SettingsRow from './SettingsRow.vue';
import SettingsSection from './SettingsSection.vue';

const props = defineProps({ modelValue: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue']);

const $q = useQuasar();
// vue-i18n runs in legacy mode (src/boot/i18n.js), so useI18n() throws.
const { proxy } = getCurrentInstance();
const t = (key, values) => proxy.$t(key, values);
const walletStore = useWalletStore();

const open = computed({ get: () => props.modelValue, set: (value) => emit('update:modelValue', value) });

const home = ref(false);
const tiles = ref({ canRequest: false, added: {} });
const pinSupported = ref(false);
const pinnedIds = ref([]);
const busy = ref(null);

const rows = computed(() => {
  const shortcuts = homeShortcuts(t);
  return home.value ? shortcuts : shortcuts.filter((row) => TILE_KINDS.includes(row.id));
});

// Same paths and colours as Android's ic_shortcut_*_glyph drawables.
const glyphs = {
  send: 'M5 19 19 5M6 5h13v13',
  receive: 'M19 5 5 19M18 19H5V6',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M4 12h16',
  contacts: 'M14 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M11.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4.5a3.4 3.4 0 0 1 0 6.5m1 3.5c2.6.4 4.5 2 4.5 5',
};

const unavailableNote = computed(() => {
  if (walletStore.kioskEnabled) return t('Quick access is off while kiosk mode is on.');
  if (!walletStore.activeWallet) return t('Quick access works once you have a wallet.');
  return '';
});

const tilesFooter = computed(() => (tiles.value.canRequest
  ? t('Swipe down from the top of the screen and tap a tile to open it. To add one yourself, swipe down twice, tap Edit and drag a BuhoGO tile into place.')
  : t('To add a tile, swipe down twice from the top of the screen, tap Edit and drag a BuhoGO tile into place.')));

const menuFooter = computed(() => (walletStore.biometricsEnabled
  ? t('Touch and hold the BuhoGO icon for Scan QR, Receive and Send. If you verify when opening BuhoGO, the last person you paid stays out of this menu.')
  : t('Touch and hold the BuhoGO icon for Scan QR, Receive, Send and the last person you paid. Drag one onto your Home screen to keep it there.')));

async function refresh() {
  try {
    const [tileState, pins] = await Promise.all([getTiles(), getPinnedShortcuts()]);
    tiles.value = tileState;
    pinSupported.value = pins.pinSupported;
    pinnedIds.value = pins.shortcuts.map((s) => s.id);
  } catch (err) {
    console.warn('[quick-access] Could not read the tiles and shortcuts:', err?.message || err);
  }
}

async function addTile(tile) {
  busy.value = tile.id;
  try {
    const result = await requestAddTile(tile.id, tile.shortLabel);
    if (result === 'added' || result === 'already-added') {
      tiles.value = { ...tiles.value, added: { ...tiles.value.added, [tile.id]: true } };
    } else if (result === 'failed') {
      $q.notify({ message: t('Android did not add the tile. Add it from Quick Settings instead.'), timeout: 4000 });
    }
  } catch (err) {
    console.warn('[quick-access] Add tile request failed:', err?.message || err);
    $q.notify({ message: t('Android did not add the tile. Add it from Quick Settings instead.'), timeout: 4000 });
  } finally {
    busy.value = null;
  }
}

async function pinShortcut(shortcut) {
  busy.value = shortcut.id;
  try {
    // The launcher confirms on its own screen; coming back refreshes the row.
    if (!(await requestPinShortcut(shortcut))) {
      $q.notify({ message: t('Your Home screen does not take icons from apps.'), timeout: 4000 });
    }
  } catch (err) {
    console.warn('[quick-access] Pin request failed:', err?.message || err);
    $q.notify({ message: t('Your Home screen does not take icons from apps.'), timeout: 4000 });
  } finally {
    busy.value = null;
  }
}

// Back from the system's dialogs or Quick Settings editor: ask again.
let resumeListener = null;
let shown = false;

async function onShow() {
  shown = true;
  refresh();
  const listener = await App.addListener('appStateChange', ({ isActive }) => { if (isActive) refresh(); });
  if (shown && !resumeListener) resumeListener = listener;
  else listener.remove();
}

function onHide() {
  shown = false;
  home.value = false;
  resumeListener?.remove();
  resumeListener = null;
}

onBeforeUnmount(onHide);
</script>

<style scoped>
.qa-card { width: 100%; max-width: 560px; margin: 0 auto; border-radius: 24px 24px 0 0; padding-bottom: max(20px, var(--safe-bottom, 0px)); }
.qa-body { padding: 4px 16px 0; }
.qa-done { justify-self: end; font-weight: 600; }

.qa-note,
.qa-hint {
  margin: 4px 4px 16px;
  font: 400 13px/1.45 'Manrope', sans-serif;
  color: var(--text-secondary);
}

.qa-places {
  display: flex;
  padding: 4px;
  margin-bottom: 16px;
  border-radius: 20px;
  background: var(--bg-input);
}
.qa-places button {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  border: none;
  border-radius: 16px;
  background: transparent;
  color: var(--text-secondary);
  font: 600 14px/1.3 'Manrope', sans-serif;
  overflow-wrap: anywhere;
}
.qa-places button[aria-pressed="true"] {
  background: var(--bg-card);
  color: var(--brand-accent-text);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1);
}

.qa-icon {
  width: 100%;
  padding: 5px;
  border-radius: 50%;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.qa-scan { background: #f4fffb; color: #143c32; }
.qa-send { background: #143c32; color: #b5ed83; }
.qa-receive { background: #b5ed83; color: #143c32; }
.qa-contacts { background: #143c32; color: #e1f6fb; stroke-width: 2; }

.qa-add {
  min-width: 64px;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: var(--brand-accent-soft);
  color: var(--brand-accent-text);
  font: 600 14px/1 'Manrope', sans-serif;
  cursor: pointer;
}
.qa-add:disabled { opacity: 0.5; cursor: default; }
.qa-add:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }

.qa-added {
  min-height: 40px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary);
  font: 500 14px/1 'Manrope', sans-serif;
}
</style>
