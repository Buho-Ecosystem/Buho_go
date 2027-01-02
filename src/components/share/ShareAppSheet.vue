<!--
  ShareAppSheet: "Share BuhoGO" from the menu (issue #499).

  It opens on a QR code that is ready to scan and leads to the download page
  (pages/GetAppPage.vue). On Android the app itself can also go straight to a
  phone nearby, without internet: with Quick Share, with LocalSend, or over a
  Wi-Fi this phone opens, which needs neither Google nor another app
  (services/nearbyShare.js). The best way this phone has is the button, the
  others stand below it, and one that did not work moves to the end.

  Android does not tell whether Quick Share or LocalSend delivered, so the
  sheet asks. Direct Wi-Fi does know, and only then is progress shown.
-->
<template>
  <q-dialog v-model="open" position="bottom" :persistent="!!wifi" :data-replaceable="wifi ? null : ''" @hide="reset">
    <section class="info-sheet share-app" :aria-labelledby="titleId">
      <div class="form-sheet-grabber" aria-hidden="true" />
      <div class="share-app__bar">
        <button v-if="backStep" type="button" class="sheet-nav-icon" :aria-label="$t('Back')" @click="goBack">
          <Icon icon="tabler:chevron-left" width="22" height="22" />
        </button>
        <button v-if="step !== 'sending' && step !== 'arrived'" type="button" class="info-sheet-done share-app__done" @click="open = false">{{ $t('Done') }}</button>
      </div>

      <ShareMotion v-if="motion" :state="motion" :progress="progress.part" :small="step === 'ways' && others.length > 1" />

      <div :key="step" class="share-app__step" :data-step="step">
        <p v-if="codeCount" class="share-app__count">{{ codeCount }}</p>
        <h2 :id="titleId" ref="title" tabindex="-1">{{ title }}</h2>

        <template v-if="step === 'code'">
          <ShareCode :value="link" :label="$t('QR code to get BuhoGO')" />
          <p class="share-app__hint">{{ $t("Scan with the phone's camera") }}</p>
          <p class="share-app__link">{{ linkLabel }}</p>
          <button v-if="ways.length" type="button" class="share-app__tile" data-audit="share-nearby" @click="showWays">
            <span><strong>{{ $t('Send BuhoGO nearby') }}</strong>{{ $t('To an Android phone, no internet needed') }}</span>
            <img :src="`/share/nearby-${$q.dark.isActive ? 'dark' : 'light'}.webp`" alt="" />
          </button>
          <button type="button" :class="ways.length ? 'share-app__quiet' : 'form-sheet-primary share-app__primary'" @click="shareLink">
            <Icon :icon="copied ? 'tabler:check' : 'tabler:share-2'" width="19" height="19" />
            {{ copied ? $t('Link copied') : $t('Share link') }}
          </button>
        </template>

        <template v-else-if="step === 'ways'">
          <p class="share-app__lead">{{ $t('It goes straight from your phone to theirs. No internet needed.') }}</p>
          <ol class="share-app__steps">
            <li v-for="line in best.steps" :key="line">{{ line }}</li>
          </ol>
          <p v-if="error" class="form-sheet-error share-app__error" role="alert">
            {{ error }}
            <button v-if="settingsHelp" type="button" @click="openSettings">{{ $t('Open settings') }}</button>
          </p>
          <button type="button" class="form-sheet-primary share-app__primary" :disabled="!!starting" :aria-busy="!!starting" @click="start(best.way)">
            <q-spinner v-if="starting === best.way" size="20px" />
            <ShareWayIcon v-else :way="best.way" :size="24" />
            {{ best.action }}
          </button>
          <div v-if="others.length" class="share-app__others">
            <button v-for="other in others" :key="other.way" type="button" :disabled="!!starting" @click="start(other.way)">
              <ShareWayIcon :way="other.way" :size="34" />
              <span class="share-app__way"><strong>{{ other.name }}</strong>{{ other.caption }}</span>
              <q-spinner v-if="starting === other.way" size="18px" />
              <Icon v-else icon="tabler:chevron-right" width="16" height="16" class="share-app__chevron" />
            </button>
          </div>
          <button type="button" class="share-app__quiet" @click="step = 'code'">
            <Icon icon="tabler:qrcode" width="19" height="19" />
            {{ $t('For an iPhone, show the QR code') }}
          </button>
        </template>

        <p v-else-if="step === 'handoff'" class="share-app__lead share-app__lead--tall">{{ $t('{app} takes it from here.', { app: info(usedWay).name }) }}</p>

        <template v-else-if="step === 'ask'">
          <p class="share-app__lead">{{ $t("Have a look at your friend's phone.") }}</p>
          <button type="button" class="form-sheet-primary share-app__primary" @click="step = 'arrived'">{{ $t('Yes, it arrived') }}</button>
          <button type="button" class="share-app__quiet" @click="tryAnother">{{ $t('No, send it another way') }}</button>
        </template>

        <template v-else-if="step === 'join'">
          <ShareCode :value="wifi.joinCode" :label="$t('QR code to join the Wi-Fi')" />
          <!-- The second step is the normal case: with mobile data on, a
               phone keeps using it until the person confirms this notice. -->
          <ol class="share-app__steps share-app__steps--code">
            <li>{{ $t('Your friend scans this with their camera and taps Connect.') }}</li>
            <li>{{ $t('A notice says there is no internet. Your friend taps it and chooses Yes.') }}</li>
          </ol>
          <button type="button" class="form-sheet-primary share-app__primary" @click="step = 'page'">{{ $t('Next') }}</button>
        </template>

        <template v-else-if="step === 'page'">
          <p class="share-app__lead">{{ $t('Your friend scans this code too. The download starts on their phone.') }}</p>
          <ShareCode :value="wifi.pageUrl" :label="$t('QR code to download BuhoGO')" />
          <p v-if="interrupted" class="form-sheet-error share-app__error" role="alert">{{ $t('The download stopped. Your friend can scan this code again.') }}</p>
          <p v-else class="share-app__note">{{ $t('Nothing loads? Your friend taps the notice about no internet and chooses Yes.') }}</p>
          <button type="button" class="share-app__quiet" @click="step = 'pageHelp'">
            <Icon icon="tabler:help-circle" width="19" height="19" />
            {{ $t("It doesn't open") }}
          </button>
        </template>

        <template v-else-if="step === 'pageHelp'">
          <ul class="share-app__tips">
            <li>{{ $t('The Wi-Fi has no internet, and that is fine. Your friend taps the notice and chooses Yes, or switches off mobile data.') }}</li>
            <li>{{ $t('A VPN can be in the way. Switch it off for a moment, on both phones.') }}</li>
            <li>
              {{ $t('Or join by hand, then open the address in the browser:') }}
              <dl>
                <dt>{{ $t('Wi-Fi') }}</dt><dd>{{ wifi.name }}</dd>
                <template v-if="wifi.password"><dt>{{ $t('Password') }}</dt><dd>{{ wifi.password }}</dd></template>
                <dt>{{ $t('Address') }}</dt><dd>{{ wifi.pageUrl.replace('http://', '') }}</dd>
              </dl>
            </li>
          </ul>
          <button type="button" class="form-sheet-primary share-app__primary" @click="step = 'join'">{{ $t('Show the codes again') }}</button>
        </template>

        <template v-else-if="step === 'sending'">
          <p class="share-app__percent">{{ percent }}</p>
          <div class="share-app__track" role="progressbar" :aria-valuenow="Math.round(progress.part * 100)" aria-valuemin="0" aria-valuemax="100" :aria-labelledby="titleId">
            <i :style="{ width: `${progress.part * 100}%` }"></i>
          </div>
          <p class="share-app__size">{{ $t('{sent} of {total} MB', { sent: megabytes(progress.sent), total: megabytes(progress.total) }) }}</p>
          <p class="share-app__note">{{ $t('Keep both phones close and BuhoGO open.') }}</p>
          <button type="button" class="share-app__quiet" @click="showWays">{{ $t('Stop sending') }}</button>
        </template>

        <template v-else-if="step === 'arrived'">
          <ol class="share-app__steps">
            <li>{{ $t('Your friend opens the file they received.') }}</li>
            <li>{{ $t('They tap Install. Android asks once if that is okay.') }}</li>
          </ol>
          <button type="button" class="form-sheet-primary share-app__primary" @click="open = false">{{ $t('Done') }}</button>
          <button type="button" class="share-app__quiet" @click="step = 'installHelp'">
            <Icon icon="tabler:help-circle" width="19" height="19" />
            {{ $t("It doesn't install") }}
          </button>
        </template>

        <template v-else-if="step === 'installHelp'">
          <ul class="share-app__tips">
            <li>{{ $t('Android asks about apps from this source: your friend taps Settings, allows it and goes back.') }}</li>
            <li>{{ $t('Some Samsung phones block it. The switch is called Auto Blocker, in Settings under Security and privacy.') }}</li>
            <li>{{ $t('BuhoGO is already on that phone? Then it gets its updates where it came from.') }}</li>
          </ul>
          <button type="button" class="form-sheet-primary share-app__primary" @click="step = 'code'">
            <Icon icon="tabler:qrcode" width="20" height="20" />
            {{ $t('Show the QR code instead') }}
          </button>
        </template>
      </div>
    </section>
  </q-dialog>
</template>

<script>
import { Icon } from '@iconify/vue';
import { useId } from 'vue';
import ShareCode from './ShareCode.vue';
import ShareMotion from './ShareMotion.vue';
import ShareWayIcon from './ShareWayIcon.vue';
import { cancelDirectWifi, nearbyWays, openAppSettings, openDirectWifi, sendWith } from '../../services/nearbyShare.js';
import { formatNumber, formatPercent } from '../../utils/amountFormatting.js';
import { GET_APP_LABEL, GET_APP_LINK } from '../../utils/getApp.js';
import { buildNearbyPage } from '../../utils/nearbyPage.js';
import { shareContent } from '../../utils/share.js';

/** The steps with the two phones in the picture, and what the logo does there. */
const MOTION = { ways: 'lift', handoff: 'wait', ask: 'wait', sending: 'send', arrived: 'land' };
/** Where the back button leads. */
const BACK = { ways: 'code', ask: 'ways', join: 'ways', page: 'join', pageHelp: 'page', installHelp: 'arrived' };
/** A browser may drop a download and start it again at once; only a longer gap is one that stopped. */
const INTERRUPTED_AFTER_MS = 2000;

const fresh = () => ({
  step: 'code',
  tried: [],
  usedWay: '',
  starting: '',
  error: '',
  settingsHelp: false,
  wifi: null,
  progress: { part: 0, sent: 0, total: 0 },
  interrupted: false,
  copied: false,
});

export default {
  name: 'ShareAppSheet',
  components: { Icon, ShareCode, ShareMotion, ShareWayIcon },
  props: {
    modelValue: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup() {
    return { titleId: useId() };
  },
  data() {
    return { ...fresh(), ways: [], ready: false, link: GET_APP_LINK, linkLabel: GET_APP_LABEL };
  },
  computed: {
    open: {
      // Opens once the phone has said what it can do, so nothing moves afterwards.
      get() { return this.modelValue && this.ready; },
      set(value) { this.$emit('update:modelValue', value); },
    },
    title() {
      return {
        code: this.$t('Share BuhoGO'),
        ways: this.tried.length ? this.$t('Try another way') : this.$t('Send BuhoGO nearby'),
        handoff: this.$t('Keep both phones close'),
        ask: this.$t('Did BuhoGO arrive?'),
        join: this.$t('Connect the phones'),
        page: this.$t('Now get the app'),
        pageHelp: this.$t("If the page doesn't open"),
        sending: this.$t('Sending BuhoGO'),
        arrived: this.$t('BuhoGO is on their phone'),
        installHelp: this.$t("If it doesn't install"),
      }[this.step];
    },
    codeCount() {
      const number = { join: 1, page: 2 }[this.step];
      return number ? this.$t('{number} of {total}', { number, total: 2 }) : '';
    },
    motion() { return MOTION[this.step]; },
    backStep() { return BACK[this.step]; },
    ordered() {
      const late = (way) => this.tried.indexOf(way) + 1;
      return [...this.ways].sort((a, b) => late(a) - late(b)).map(this.info);
    },
    best() { return this.ordered[0]; },
    others() { return this.ordered.slice(1); },
    /** Rounded down: 100% means all of it. */
    percent() { return formatPercent(Math.floor(this.progress.part * 100)); },
  },
  watch: {
    modelValue: {
      immediate: true,
      async handler(open) {
        // The list stays while the sheet slides away: its screen still shows it.
        if (open) this.ways = await nearbyWays();
        this.ready = open;
      },
    },
    /** A screen reader follows to the new step; the sheet starts at its top. */
    async step() {
      await this.$nextTick();
      this.$refs.title?.focus({ preventScroll: true });
      this.$refs.title?.closest('.share-app').scrollTo(0, 0);
    },
  },
  beforeUnmount() {
    this.reset();
  },
  methods: {
    /** How a way is named and explained. */
    info(way) {
      return {
        quickShare: {
          way,
          name: 'Quick Share',
          action: this.$t('Send with {app}', { app: 'Quick Share' }),
          caption: this.$t('Comes with most Android phones'),
          steps: [this.$t("Choose your friend's phone, or show them the QR code."), this.$t('Your friend accepts BuhoGO.')],
        },
        localSend: {
          way,
          name: 'LocalSend',
          action: this.$t('Send with {app}', { app: 'LocalSend' }),
          caption: this.$t('If your friend has it too'),
          steps: [this.$t('Your friend opens LocalSend too, on the same Wi-Fi.'), this.$t('Choose their phone in the list.')],
        },
        wifi: {
          way,
          name: this.$t('Direct Wi-Fi'),
          action: this.$t('Connect the phones'),
          caption: this.$t('No other app, just two codes to scan'),
          steps: [this.$t('Your phone opens a small Wi-Fi of its own. Android may ask you to allow nearby devices.'), this.$t('Your friend scans two codes with their camera and gets BuhoGO from your phone.')],
        },
      }[way];
    },

    megabytes(bytes) { return formatNumber(bytes / 1e6); },

    showWays() {
      this.closeWifi();
      this.error = '';
      this.step = 'ways';
    },

    goBack() {
      if (this.backStep === 'ways') this.showWays();
      else this.step = this.backStep;
    },

    tryAnother() {
      this.tried = [...this.tried.filter((way) => way !== this.usedWay), this.usedWay];
      this.showWays();
    },

    start(way) {
      this.error = '';
      this.settingsHelp = false;
      this.usedWay = way;
      return way === 'wifi' ? this.connect() : this.handOver(way);
    },

    async handOver(way) {
      this.starting = way;
      const sent = sendWith(way);
      // Preparing the file takes a moment; the picture changes once the other
      // app is about to cover it.
      this.handoffTimer = setTimeout(() => { this.step = 'handoff'; }, 600);
      try {
        await sent;
        if (this.starting === way) this.step = 'ask';
      } catch {
        if (this.starting !== way) return;
        this.step = 'ways';
        this.error = this.$t("{app} didn't open. Try another way.", { app: this.info(way).name });
      } finally {
        clearTimeout(this.handoffTimer);
        if (this.starting === way) this.starting = '';
      }
    },

    async connect() {
      this.starting = 'wifi';
      try {
        const wifi = await openDirectWifi(buildNearbyPage(this.$t, this.$i18n.locale), {
          onProgress: this.onProgress,
          onArrived: this.onArrived,
          onInterrupted: this.onInterrupted,
          onStopped: this.onWifiStopped,
        });
        if (this.starting !== 'wifi') {
          wifi.stop();
          return;
        }
        this.wifi = wifi;
        this.step = 'join';
      } catch (error) {
        if (this.starting === 'wifi') this.explain(error?.code);
      } finally {
        if (this.starting === 'wifi') this.starting = '';
      }
    },

    /** What the person can do about a Wi-Fi that did not open. */
    explain(code) {
      this.settingsHelp = code === 'PERMISSION';
      this.error = {
        PERMISSION: this.$t('BuhoGO needs your permission to reach phones nearby.'),
        LOCATION_OFF: this.$t("Switch on Location on this phone and try again. Android needs it for this. BuhoGO doesn't look at where you are."),
        BUSY: this.$t("Switch off this phone's hotspot and try again."),
      }[code] || this.$t("This phone couldn't open its own Wi-Fi. Try another way.");
    },

    openSettings() {
      openAppSettings().catch(() => { /* the message names what to allow */ });
    },

    onProgress(part, sent, total) {
      clearTimeout(this.interruptedTimer);
      this.interrupted = false;
      this.progress = { part, sent, total };
      this.step = 'sending';
    },

    onArrived() {
      this.closeWifi(); // the friend's phone goes back to its own network
      this.step = 'arrived';
    },

    onInterrupted() {
      clearTimeout(this.interruptedTimer);
      this.interruptedTimer = setTimeout(() => {
        this.interrupted = true;
        this.step = 'page';
      }, INTERRUPTED_AFTER_MS);
    },

    onWifiStopped() {
      this.showWays();
      this.error = this.$t('The Wi-Fi was switched off. Try again.');
    },

    closeWifi() {
      clearTimeout(this.interruptedTimer);
      this.wifi?.stop();
      this.wifi = null;
      this.interrupted = false;
      this.progress = { part: 0, sent: 0, total: 0 };
    },

    reset() {
      if (this.starting === 'wifi') cancelDirectWifi();
      this.closeWifi();
      clearTimeout(this.copiedTimer);
      clearTimeout(this.handoffTimer);
      Object.assign(this, fresh());
    },

    /** The phone's own share screen, or the clipboard where there is none. */
    async shareLink() {
      const result = await shareContent({ title: 'BuhoGO', url: this.link });
      if (result.success || result.reason === 'cancelled') return;
      try {
        await navigator.clipboard.writeText(this.link);
        this.copied = true;
        clearTimeout(this.copiedTimer);
        this.copiedTimer = setTimeout(() => { this.copied = false; }, 1600);
      } catch {
        this.$q.notify({ type: 'warning', message: this.$t("Couldn't copy"), timeout: 1800, position: 'top' });
      }
    },
  },
};
</script>

<style scoped>
.share-app__bar { display: flex; align-items: center; min-height: 44px; }
.share-app__done { margin-left: auto; }

.share-app__step { display: flex; flex-direction: column; text-align: center; animation: share-step 0.3s cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes share-step { from { opacity: 0.2; } to { opacity: 1; } }

.share-app h2 { margin: 0; font-size: 26px; font-weight: 800; line-height: 1.2; letter-spacing: -0.02em; text-wrap: balance; outline: none; }
.share-app__count { align-self: center; margin: -8px 0 10px; padding: 3px 12px; border-radius: 12px; background: var(--brand-accent-soft); color: var(--brand-accent-text); font-size: 13.5px; font-weight: 750; line-height: 1.45; }
.share-app__lead { margin: 8px 0 0; font-size: 16px; line-height: 1.45; color: var(--text-secondary); text-wrap: balance; }
/* The other app's window covers this part. */
.share-app__lead--tall { padding-bottom: 236px; }
.share-app__hint { margin: 2px 0 0; font-size: 17px; font-weight: 700; line-height: 1.4; }
.share-app__link { margin: 2px 0 0; font-size: 15px; line-height: 1.4; color: var(--text-secondary); user-select: text; }
.share-app__note { margin: 6px 0 0; font-size: 14.5px; line-height: 1.45; color: var(--text-secondary); text-wrap: balance; }
.share-app__error { margin: 16px 0 0; font-size: 14.5px; }
.share-app__error button { min-height: 44px; margin: -12px 0; padding: 0 4px; border: 0; background: none; color: var(--brand-accent-text); font: 650 14.5px 'Manrope', sans-serif; cursor: pointer; }

.share-app__primary { min-height: 54px; margin-top: 22px; }
.share-app__quiet { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; margin-top: 6px; padding: 0 8px; border: 0; background: none; color: var(--brand-accent-text); font: 650 16px/1.3 'Manrope', sans-serif; cursor: pointer; }

.share-app__tile { display: flex; align-items: center; justify-content: space-between; min-height: 100px; margin-top: 20px; padding: 0 4px 0 18px; border: 1px solid var(--border-card); border-radius: 22px; background: var(--bg-input); color: var(--text-secondary); font: 400 13.5px/1.35 'Manrope', sans-serif; text-align: left; overflow: hidden; cursor: pointer; }
.share-app__tile span { max-width: 170px; padding: 12px 0; }
.share-app__tile strong { display: block; margin-bottom: 4px; font-size: 16.5px; font-weight: 750; line-height: 1.25; color: var(--text-primary); }
.share-app__tile img { flex: none; width: 148px; aspect-ratio: 390 / 262; margin-top: 4px; }

.share-app__steps { display: grid; gap: 14px; margin: 22px 0 0; padding: 0; list-style: none; counter-reset: step; text-align: left; }
.share-app__steps li { display: flex; gap: 13px; align-items: flex-start; counter-increment: step; font-size: 16px; line-height: 1.45; padding-top: 2px; }
.share-app__steps li::before { content: counter(step); flex: none; display: grid; place-items: center; width: 27px; height: 27px; margin-top: -2px; border-radius: 50%; background: var(--brand-accent-soft); color: var(--brand-accent-text); font-size: 14px; font-weight: 800; }

.share-app__steps--code { margin-top: 4px; }

.share-app__others { margin-top: 16px; border: 1px solid var(--border-card); border-radius: 18px; overflow: hidden; }
.share-app__others button { display: flex; align-items: center; gap: 13px; width: 100%; min-height: 62px; padding: 10px 14px; border: 0; background: none; color: var(--text-secondary); font: 400 13.5px/1.35 'Manrope', sans-serif; text-align: left; cursor: pointer; }
.share-app__others button + button { border-top: 1px solid var(--border-card); }
.share-app__way { flex: 1; }
.share-app__way strong { display: block; font-size: 16px; font-weight: 650; color: var(--text-primary); }
.share-app__chevron { flex: none; color: var(--text-muted); }

.share-app__percent { margin: 10px 0 0; font-size: 46px; font-weight: 800; line-height: 1.1; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.share-app__track { height: 8px; margin: 14px 6px 0; border-radius: 4px; background: var(--bg-input); box-shadow: inset 0 0 0 1px var(--border-card); overflow: hidden; }
.share-app__track i { display: block; height: 100%; border-radius: 4px; background: var(--brand-accent); transition: width 0.12s linear; }
.share-app__size { margin: 9px 0 6px; font-size: 14.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }

.share-app__tips { margin: 14px 0 0; padding: 0; list-style: none; text-align: left; font-size: 16px; line-height: 1.45; }
.share-app__tips li { padding: 14px 0; }
.share-app__tips li + li { border-top: 1px solid var(--border-card); }
.share-app__tips dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; margin: 8px 0 0; font-size: 15px; }
.share-app__tips + .share-app__primary { margin-top: 8px; }
.share-app__tips dt { color: var(--text-secondary); }
.share-app__tips dd { margin: 0; font-weight: 650; overflow-wrap: anywhere; user-select: text; }

.share-app button:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }
.share-app__others button:focus-visible { outline-offset: -3px; }
.share-app button:active:not(:disabled) { opacity: 0.75; }

@media (prefers-reduced-motion: reduce) {
  .share-app__step { animation: none; }
  .share-app__track i { transition: none; }
}
</style>
