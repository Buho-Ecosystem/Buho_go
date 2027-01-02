<!--
  SupportLogSheet: the log a person can hand to support, opened from
  Settings, payment problems and the till's settings (behind the owner PIN).

  Three views in one sheet:
  - main: what is in the log and what never is, as two short lists; how far
    back to share; View log; Share and Save file; and the one sentence that
    protects people from someone posing as support.
  - log: the lines themselves, by day, readable before anything is shared;
    all of them or only the problems.
  - clear: asked once, saying what is lost.

  What is shown is what is shared: both come from the same lines, cut by the
  same period (utils/supportReport.js). Nothing is ever sent on its own: the
  phone's share sheet and its save dialog are the only ways out.
-->
<template>
  <q-dialog
    v-model="open"
    position="bottom"
    transition-show="slide-up"
    transition-hide="slide-down"
    :class="$q.dark.isActive ? 'dialog_dark' : 'dialog_light'"
    @before-show="load"
    @hide="resetPreview"
  >
    <q-card class="log-card" :class="[$q.dark.isActive ? 'card_dark_style' : 'card_light_style', { 'log-card--tall': view === 'log' }]">
      <div class="form-sheet-grabber" aria-hidden="true"></div>
      <header class="form-sheet-header">
        <button v-if="view !== 'main'" type="button" class="form-sheet-cancel log-back" :aria-label="$t('Back')" @click="view = 'main'">
          <Icon icon="tabler:chevron-left" width="22" height="22" />
        </button>
        <span v-else aria-hidden="true"></span>
        <h2 class="form-sheet-title">{{ view === 'log' ? periodTitle : $t('Support report') }}</h2>
        <button type="button" class="form-sheet-cancel log-done" @click="open = false">{{ $t('Done') }}</button>
      </header>

      <!-- ── What it is, and sharing it ── -->
      <div v-if="view === 'main'" class="log-body">
        <p class="log-lead">{{ $t('When something goes wrong, send us what happened. The log stays on this phone until you share it.') }}</p>

        <details class="log-disclosure">
          <summary>{{ $t('What’s included?') }}</summary>
          <div class="log-contents">
            <section>
              <h3>{{ $t('In the log') }}</h3>
              <ul>
                <li v-for="item in HOLDS" :key="item"><Icon icon="tabler:check" width="16" height="16" /><span>{{ $t(item) }}</span></li>
              </ul>
            </section>
            <section class="log-never">
              <h3>{{ $t('Never in the log') }}</h3>
              <ul>
                <li v-for="item in NEVER" :key="item"><Icon icon="tabler:x" width="16" height="16" /><span>{{ $t(item) }}</span></li>
              </ul>
            </section>
          </div>
        </details>

        <div class="log-choice" role="group" :aria-label="$t('How far back')">
          <button v-for="choice in PERIODS" :key="choice.id" type="button" :aria-pressed="period === choice.id" @click="period = choice.id">
            {{ $t(choice.label) }}
          </button>
        </div>

        <button type="button" class="log-row" :disabled="!count" @click="view = 'log'">
          <Icon icon="tabler:list-details" width="22" height="22" />
          <span class="log-row__label">{{ $t('Review report') }}</span>
          <span class="log-row__value">{{ countLabel }}</span>
          <Icon class="log-row__chevron" icon="tabler:chevron-right" width="18" height="18" />
        </button>

        <p v-if="count" class="log-note">{{ $t('Report code {code}', { code: reportCode }) }}</p>
        <p v-if="!count" class="log-note" role="status">{{ emptyNote }}</p>
        <p v-if="temporary" class="log-note" role="status">{{ $t('Some events may be lost when you close the app. Save a copy now if you need it.') }}</p>
        <p v-if="problem" class="log-note log-note--problem" role="alert">{{ problem }}</p>

        <!-- Two ways out, both in the person's hands: to another app, or into a file on the phone. -->
        <button v-if="canShare" type="button" class="log-primary" :disabled="!count || !!handing" @click="handOver('share')">
          <q-spinner v-if="handing === 'share'" size="20px" />
          <template v-else><Icon icon="tabler:share-2" width="20" height="20" />{{ $t('Share report') }}</template>
        </button>
        <button type="button" :class="canShare ? 'log-secondary' : 'log-primary'" :disabled="!count || !!handing" @click="handOver('save')">
          <q-spinner v-if="handing === 'save'" size="20px" />
          <template v-else><Icon icon="tabler:download" width="20" height="20" />{{ $t('Save file') }}</template>
        </button>
        <!-- A share sheet cannot fill in who the mail goes to: the address is here to read and to copy. -->
        <button type="button" class="log-address" :aria-label="$t('Copy {address}', { address: SUPPORT_ADDRESS })" @click="copyAddress">
          <span>{{ $t('Send it to') }}</span>
          <b>{{ SUPPORT_ADDRESS }}</b>
          <Icon icon="tabler:copy" width="18" height="18" />
        </button>
        <p class="log-guard">
          <Icon icon="tabler:shield-check" width="18" height="18" />
          <span>{{ $t('Support never asks for your recovery phrase. Anyone who does is not us.') }}</span>
        </p>
        <button type="button" class="log-text-btn log-text-btn--danger" :disabled="!counts.all" @click="view = 'clear'">{{ $t('Clear log') }}</button>
      </div>

      <!-- ── The lines themselves ── -->
      <div v-else-if="view === 'log'" class="log-body log-body--fill">
        <div class="log-choice" role="group" :aria-label="$t('Show')">
          <button type="button" :aria-pressed="!problemsOnly" @click="problemsOnly = false">{{ $t('Everything') }}</button>
          <button type="button" :aria-pressed="problemsOnly" @click="problemsOnly = true">{{ $t('Problems only') }}</button>
        </div>
        <div class="log-lines" role="region" :aria-label="periodTitle" tabindex="0">
          <p v-if="!days.length" class="log-none">{{ $t('No problems in this time.') }}</p>
          <section v-for="day in days" :key="day.key">
            <h3 class="log-day">{{ day.label }}</h3>
            <div v-for="(line, index) in day.lines" :key="index" class="log-line" :class="`log-line--${line.level}`">
              <time class="log-time">{{ line.time }}</time>
              <p class="log-text"><b>{{ line.source }}</b>{{ line.text }}</p>
            </div>
          </section>
          <button v-if="visibleLimit < filtered.length" type="button" class="log-secondary" @click="visibleLimit += 150">{{ $t('Show earlier events') }}</button>
        </div>
      </div>

      <!-- ── Clear, asked once ── -->
      <div v-else class="log-body">
        <h3 class="log-ask">{{ $t('Clear the log?') }}</h3>
        <p class="log-lead">{{ $t('What already happened can then no longer be looked into. New entries are written as before.') }}</p>
        <button type="button" class="log-primary log-primary--danger" @click="clear">{{ $t('Clear log') }}</button>
        <button type="button" class="log-text-btn" @click="view = 'main'">{{ $t('Cancel') }}</button>
      </div>
    </q-card>
  </q-dialog>
</template>

<script setup>
import { computed, getCurrentInstance, inject, ref, shallowRef, watch } from 'vue';
import { formatNumber } from '../../utils/amountFormatting.js';
import { copyToClipboard, useQuasar } from 'quasar';
import { Capacitor } from '@capacitor/core';
import { useWalletStore } from '../../stores/wallet';
import { supportLog } from '../../services/supportLog.js';
import { MIME, canShareFile, saveFile, shareFile } from '../../services/fileExport.js';
import { connectionSnapshot } from '../../utils/supportLogEvents.js';
import { DEFAULT_LOG_PERIOD, SUPPORT_ADDRESS, buildSupportReport, entriesIn, logByDay, newReportCode, periodCounts, supportMail, supportReportName } from '../../utils/supportReport.js';

const PERIODS = [
  { id: 'day', label: 'Last 24 hours' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'all', label: 'Everything' },
];
const HOLDS = ['Screens opened and actions taken', 'Wallet connections', 'Payment results, as codes', 'Errors and warnings', 'App and phone version'];
const NEVER = ['Recovery phrases and keys', 'Addresses and payment requests', 'Names and notes', 'Balances'];
const PROBLEMS = new Set(['warn', 'error', 'critical']);

const props = defineProps({ modelValue: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue']);
const $q = useQuasar();
// vue-i18n runs in legacy mode (src/boot/i18n.js), so useI18n() throws.
const { proxy } = getCurrentInstance();
const t = (key, values) => proxy.$t(key, values);
const open = computed({ get: () => props.modelValue, set: (value) => emit('update:modelValue', value) });

const view = ref('main');
const period = ref(DEFAULT_LOG_PERIOD);
const problemsOnly = ref(false);
/** Which hand-over is running: 'share', 'save' or ''. */
const handing = ref('');
/** Whether this phone or browser can hand a file to another app at all. */
const canShare = canShareFile({ filename: 'log.txt', data: 'log', mimeType: MIME.txt });
const problem = ref('');
/** The log as it stood when the sheet opened, and that moment: every figure on the sheet goes by these two. */
const entries = shallowRef([]);
const reportCode = ref('');
const temporary = ref(false);
let wallets = {};
const visibleLimit = ref(150);
const locked = inject('appLocked', ref(false));
watch(locked, value => { if (value) open.value = false; });
watch(period, () => { reportCode.value = newReportCode(); });
watch([problemsOnly, period], () => { visibleLimit.value = 150; });
const now = ref(Date.now());

function resetPreview() {
  view.value = 'main';
  entries.value = [];
  wallets = {};
}

function load() {
  const log = supportLog();
  log.flush();
  now.value = Date.now();
  temporary.value = log.transient || log.failed;
  entries.value = log.read();
  wallets = connectionSnapshot(useWalletStore());
  visibleLimit.value = 150;
  reportCode.value = newReportCode();
  view.value = 'main';
  period.value = DEFAULT_LOG_PERIOD;
  problemsOnly.value = false;
  problem.value = '';
}

const counts = computed(() => periodCounts(entries.value, now.value));
const count = computed(() => counts.value[period.value] || 0);
const chosen = computed(() => entriesIn(entries.value, period.value, now.value));
const countLabel = computed(() => (!count.value ? t('No entries') : count.value === 1 ? t('1 entry') : t('{n} entries', { n: formatNumber(count.value) })));
const periodTitle = computed(() => t(PERIODS.find((choice) => choice.id === period.value).label));
const emptyNote = computed(() => (counts.value.all ? t('Nothing was recorded in this time. Choose a longer one.') : t('Nothing has been recorded yet.')));
const filtered = computed(() => problemsOnly.value ? chosen.value.filter(entry => PROBLEMS.has(entry.level)) : chosen.value);
const days = computed(() => logByDay(
  filtered.value.slice(-visibleLimit.value),
  { now: now.value, locale: proxy.$i18n.locale, today: t('Today'), yesterday: t('Yesterday') }
));

/**
 * Build the file from the lines the sheet shows, and hand it over: to
 * another app through the share sheet, or into a file where the person
 * chooses. Closing either dialog is not an error and changes nothing.
 * @param {'share'|'save'} way
 */
async function handOver(way) {
  if (handing.value || !count.value) return;
  handing.value = way;
  problem.value = '';
  try {
    let version = '';
    try { version = process.env.APP_VERSION || ''; } catch { /* not defined outside the bundler */ }
    const platform = Capacitor.getPlatform();
    // One code for this file: in its name, its header and the mail's subject.
    const code = reportCode.value;
    const file = {
      filename: supportReportName(now.value, code),
      mimeType: MIME.txt,
      data: buildSupportReport({
        entries: chosen.value,
        period: period.value,
        now: now.value,
        app: { version, platform, system: typeof navigator === 'undefined' ? '' : navigator.userAgent },
        wallets,
        code,
      }),
    };
    if (way === 'share') {
      const mail = supportMail({ code, version, platform, t });
      await shareFile({ ...file, title: mail.subject, text: mail.text });
    } else {
      const { saved } = await saveFile(file);
      if (saved) $q.notify({ message: t('Log saved'), timeout: 2500, position: 'top' });
    }
  } catch (error) {
    problem.value = way === 'share'
      ? t("The file couldn't be shared. Try again.")
      : error?.code === 'UNAVAILABLE'
        ? t('This device has no app for saving files. Use Share instead.')
        : t("The file couldn't be saved. Try again.");
  } finally {
    handing.value = '';
  }
}

async function copyAddress() {
  try {
    await copyToClipboard(SUPPORT_ADDRESS);
    $q.notify({ message: t('Address copied'), timeout: 2000, position: 'top' });
  } catch { /* nothing to say: the address is there to read */ }
}

async function clear() {
  const log = supportLog();
  await log.clear();
  if (log.failed) {
    problem.value = t('Could not clear the saved report. Try again.');
    view.value = 'main';
    return;
  }
  entries.value = [];
  problem.value = '';
  view.value = 'main';
  $q.notify({ message: t('Log cleared'), timeout: 2500, position: 'top' });
}
</script>

<style scoped>
.log-card { width: 100%; max-width: 560px; margin: 0 auto; border-radius: 24px 24px 0 0; padding-bottom: max(20px, var(--safe-bottom, 0px)); }
.log-card--tall { height: 88dvh; display: flex; flex-direction: column; }
.log-done { justify-self: end; font-weight: 600; }
.log-back { justify-self: start; display: grid; place-items: center; width: 44px; height: 44px; margin-left: -10px; }

/* One rhythm for the whole sheet: 16 px at the sides, 12 px between its parts. */
.log-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 16px 0; }
.log-body--fill { flex: 1; min-height: 0; }
.log-lead { margin: 0 4px 4px; color: var(--text-secondary); font: 500 14px/1.55 'Manrope', sans-serif; }

.log-disclosure summary { cursor: pointer; min-height: 44px; padding: 11px 4px; font-size: 14px; font-weight: 650; color: var(--text-primary); }
.log-line--critical .log-text { color: var(--color-negative); }
/* What is in it, and what never is: two short lists, read at a glance. */
.log-contents { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 16px; border: 1px solid var(--border-card); border-radius: 16px; background: var(--bg-card); }
.log-contents h3 { margin: 0 0 10px; color: var(--text-primary); font: 700 13px/1.3 'Manrope', sans-serif; }
.log-contents ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.log-contents li { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 8px; align-items: start; color: var(--text-secondary); font: 500 12.5px/1.4 'Manrope', sans-serif; }
/* A long word (German has them) breaks inside its column, at a syllable where the language is known. */
.log-contents li span { min-width: 0; overflow-wrap: anywhere; hyphens: auto; }
.log-contents section { min-width: 0; }
.log-contents li svg { margin-top: 1px; color: var(--brand-accent-text); }
.log-never li svg { color: var(--text-muted); }

/* How far back, and the log's own filter: the same control. */
.log-choice { display: flex; padding: 3px; border-radius: 12px; background: var(--bg-input); }
.log-choice button { flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 0 4px; overflow-wrap: anywhere; border: 0; border-radius: 9px; background: transparent; color: var(--text-secondary); font: 600 13px/1.2 'Manrope', sans-serif; cursor: pointer; }
.log-choice button[aria-pressed='true'] { background: var(--bg-card); color: var(--text-primary); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }

.log-row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 56px; padding: 0 12px 0 16px; border: 1px solid var(--border-card); border-radius: 16px; background: var(--bg-card); color: var(--text-primary); font: 600 15px/1.3 'Manrope', sans-serif; text-align: left; cursor: pointer; }
.log-row:disabled { cursor: default; }
.log-row:disabled .log-row__label,
.log-row:disabled > svg { opacity: 0.45; }
.log-row__label { flex: 1; min-width: 0; }
.log-row__value { color: var(--text-secondary); font-weight: 500; font-variant-numeric: tabular-nums; }
.log-row__chevron { color: var(--text-muted); }
.log-row:disabled .log-row__chevron { visibility: hidden; }

.log-note { margin: 0 4px; color: var(--text-secondary); font: 500 13px/1.45 'Manrope', sans-serif; }
.log-note--problem { color: var(--color-negative); }

.log-primary { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 54px; margin-top: 4px; border: 0; border-radius: 14px; background: var(--btn-primary-bg); color: var(--btn-primary-fg); font: 700 16px 'Manrope', sans-serif; cursor: pointer; transition: opacity 0.15s ease, transform 0.1s ease; }
.log-primary:active:not(:disabled) { transform: scale(0.98); }
.log-primary:disabled { opacity: 0.35; cursor: default; }
.log-secondary { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 50px; border: 1.5px solid var(--border-card); border-radius: 14px; background: transparent; color: var(--text-primary); font: 700 15px 'Manrope', sans-serif; cursor: pointer; transition: opacity 0.15s ease, transform 0.1s ease; }
.log-secondary:active:not(:disabled) { transform: scale(0.98); }
.log-secondary:disabled { opacity: 0.35; cursor: default; }
.log-primary--danger { background: var(--color-negative); color: var(--color-negative-fg); }
.log-address { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px 8px; min-height: 44px; margin: 0 4px; padding: 0; border: 0; background: transparent; color: var(--text-secondary); font: 500 13.5px/1.4 'Manrope', sans-serif; cursor: pointer; }
.log-address b { color: var(--text-primary); font-weight: 700; }
.log-address svg { color: var(--text-muted); }
.log-guard { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; margin: 2px 4px 0; color: var(--text-secondary); font: 500 12.5px/1.45 'Manrope', sans-serif; }
.log-guard svg { margin-top: 1px; color: var(--brand-accent-text); }
.log-text-btn { align-self: center; min-height: 44px; padding: 0 16px; border: 0; background: transparent; color: var(--text-secondary); font: 600 14px 'Manrope', sans-serif; cursor: pointer; }
.log-text-btn--danger { color: var(--color-negative); }
.log-text-btn:disabled { opacity: 0.35; cursor: default; }
.log-ask { margin: 4px 4px 0; color: var(--text-primary); font: 800 18px/1.3 'Manrope', sans-serif; }

/* The lines, by day. */
.log-lines { flex: 1; min-height: 0; padding: 0 14px; border: 1px solid var(--border-card); border-radius: 16px; background: var(--bg-card); overflow-y: auto; overscroll-behavior: contain; }
.log-day { position: sticky; top: 0; z-index: 1; margin: 0 -14px; padding: 10px 14px 8px; background: var(--bg-card); border-bottom: 1px solid var(--border-card); color: var(--text-primary); font: 700 12px/1.3 'Manrope', sans-serif; }
.log-line { display: grid; grid-template-columns: 86px minmax(0, 1fr); gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--border-card); color: var(--text-secondary); font: 500 12px/1.5 ui-monospace, 'SF Mono', Menlo, monospace; }
section:last-child > .log-line:last-child { border-bottom: 0; }
.log-time { color: var(--text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.log-text { margin: 0; overflow-wrap: anywhere; }
.log-text b { display: inline-block; margin-right: 8px; padding: 0 6px; border-radius: 6px; background: var(--bg-input); color: var(--text-primary); font-weight: 600; }
.log-line--warn .log-text,
.log-line--error .log-text { color: var(--text-primary); }
.log-line--error .log-text b { background: var(--color-negative); color: var(--color-negative-fg); }
.log-none { margin: 0; padding: 32px 8px; color: var(--text-secondary); font: 500 14px/1.5 'Manrope', sans-serif; text-align: center; }
</style>
