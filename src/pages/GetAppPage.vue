<!--
  GetAppPage (/get): where the QR code and link from ShareAppSheet lead. Seen
  by people who do not have BuhoGO yet, so each phone is shown only what works
  on it: the stores on Android, the web app on iPhone, both on a computer.
-->
<template>
  <q-page class="get-app">
    <main class="get-app__body">
      <img class="get-app__mark" :src="`/share/mark-${$q.dark.isActive ? 'dark' : 'light'}.webp`" alt="" width="190" height="190" />
      <h1>{{ $t('Get BuhoGO') }}</h1>
      <p class="get-app__lead">{{ $t('A simple Bitcoin wallet for everyday payments.') }}</p>

      <template v-if="device === 'ios'">
        <router-link class="form-sheet-primary get-app__open" to="/">{{ $t('Open BuhoGO') }}</router-link>
        <p class="get-app__note">{{ $t("BuhoGO isn't in the App Store yet. On iPhone it runs in Safari.") }}</p>
        <div class="get-app__tip">
          <Icon icon="tabler:share-2" width="20" height="20" />
          <p><strong>{{ $t('Add to Home Screen') }}</strong>{{ $t('Tap Share in Safari, then choose it') }}</p>
        </div>
      </template>

      <template v-else>
        <StoreBadges class="get-app__stores" />
        <a class="get-app__link" :href="githubUrl" target="_blank" rel="noopener noreferrer">{{ $t('Download from GitHub') }}</a>
        <p v-if="device === 'android'" class="get-app__foot">
          {{ $t('Already installed?') }} <a class="get-app__link" :href="openAppUrl">{{ $t('Open BuhoGO') }}</a>
        </p>
        <p v-else class="get-app__foot">
          {{ $t('It also runs in your browser.') }} <router-link class="get-app__link" to="/">{{ $t('Open BuhoGO') }}</router-link>
        </p>
      </template>
    </main>
  </q-page>
</template>

<script>
import { Icon } from '@iconify/vue';
import StoreBadges from '../components/StoreBadges.vue';
import { DEFAULT_UPDATE_URLS } from '../services/appUpdate.js';
import { OPEN_APP_INTENT, visitorDevice } from '../utils/getApp.js';

export default {
  name: 'GetAppPage',
  components: { Icon, StoreBadges },
  data() {
    return {
      device: visitorDevice(navigator),
      githubUrl: DEFAULT_UPDATE_URLS.apk,
      openAppUrl: OPEN_APP_INTENT,
    };
  },
};
</script>

<style scoped>
.get-app { display: flex; justify-content: center; padding: max(24px, var(--safe-top, 0px)) 28px max(24px, var(--safe-bottom, 0px)); background: var(--bg-primary); color: var(--text-primary); font-family: 'Manrope', sans-serif; text-align: center; }
.get-app__body { display: flex; flex-direction: column; align-items: center; width: 100%; max-width: 380px; padding-top: clamp(0px, 7dvh, 72px); }
.get-app__mark { display: block; margin-bottom: 10px; }
.get-app h1 { margin: 0; font-size: 31px; font-weight: 800; line-height: 1.2; letter-spacing: -0.02em; }
.get-app__lead { margin: 8px 0 0; font-size: 17px; line-height: 1.45; color: var(--text-secondary); text-wrap: balance; }
.get-app__stores { justify-content: center; margin-top: 30px; }
.get-app__link { display: inline-flex; align-items: center; min-height: 44px; border-radius: 8px; color: var(--brand-accent-text); font-size: 16px; font-weight: 650; text-decoration: none; }
.get-app__stores + .get-app__link { margin-top: 14px; }
.get-app__foot { margin: 28px 0 0; font-size: 15px; color: var(--text-secondary); }
.get-app__foot .get-app__link { font-size: inherit; }
.get-app__open { align-self: stretch; min-height: 54px; margin-top: 28px; text-decoration: none; }
.get-app__note { margin: 16px 0 0; font-size: 15px; line-height: 1.5; color: var(--text-secondary); text-wrap: balance; }
.get-app__tip { display: flex; align-items: center; gap: 13px; align-self: stretch; margin-top: 24px; padding: 14px; border: 1px solid var(--border-card); border-radius: 18px; text-align: left; }
.get-app__tip svg { flex-shrink: 0; }
.get-app__tip p { margin: 0; font-size: 14px; line-height: 1.4; color: var(--text-secondary); }
.get-app__tip strong { display: block; font-size: 16px; font-weight: 650; color: var(--text-primary); }
.get-app__link:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
</style>
