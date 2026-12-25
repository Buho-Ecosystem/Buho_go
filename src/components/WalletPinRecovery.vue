<template>
  <section ref="guide" class="pin-recovery" :data-view="view" aria-labelledby="pin-purpose">
    <header>
      <button type="button" class="sheet-nav-icon" :aria-label="view === 'start' ? $t('Back to PIN') : $t('Back')"
        @click="view === 'start' ? emit('back') : show('start')">
        <Icon icon="tabler:arrow-left" width="22" />
      </button>
      <BuhoWordmark />
    </header>

    <div class="guide-content">
      <BackupIllustration v-if="view !== 'restore'" :variant="view" />
      <h2 id="pin-purpose" ref="heading" tabindex="-1">{{ $t(titles[view]) }}</h2>
      <p v-if="view === 'start'" class="intro">
        {{ $t('Find the list you checked before setting your PIN. You can use it to restore your wallet.') }}
      </p>
      <template v-else-if="view === 'restore'">
        <p class="intro">{{ $t('Keep BuhoGO installed. Use a device you trust.') }}</p>
        <div class="routes">
          <button type="button" class="route" @click="openInAppBrowser('https://go.mybuho.de/')">
            <Icon icon="tabler:world" width="23" />
            <span>{{ $t('BuhoGO web app') }}<small>go.mybuho.de</small></span>
            <Icon icon="tabler:external-link" width="18" />
          </button>
          <div class="route">
            <Icon icon="tabler:device-mobile" width="23" />
            <span>{{ $t('BuhoGO on another phone') }}</span>
          </div>
          <p>{{ $t('In either app, choose') }}
            <strong>{{ $t('More ways to start') }} → {{ $t('Restore from backup') }}</strong>
            {{ $t('Choose Spark or Arkade as shown on your backup. Enter your 12 words in order.') }}
          </p>
          <button type="button" class="route" @click="openInAppBrowser('https://recover.mybuho.de/')">
            <Icon icon="tabler:key" width="23" />
            <span>Buho Recover<small>recover.mybuho.de</small></span>
            <Icon icon="tabler:external-link" width="18" />
          </button>
          <p>{{ $t('Spark only. Use your 12 words to move funds to another wallet.') }}</p>
        </div>
        <p class="safety"><Icon icon="tabler:shield-lock" width="20" />{{ $t('Never share your PIN or recovery words, even with support.') }}</p>
      </template>
      <template v-else>
        <p class="intro">{{ $t('BuhoGO can’t reset your PIN. Don’t erase the app’s data.') }}</p>
        <p class="tip">{{ $t('Check where you keep important papers. Look for a list of 12 words marked “BuhoGO”.') }}</p>
        <details>
          <summary>{{ $t('I used a different backup') }}<Icon icon="tabler:chevron-down" width="18" /></summary>
          <p>{{ $t('For a Google Drive backup, open BuhoGO on another trusted Android phone.') }}
            <strong>{{ $t('More ways to start') }} → {{ $t('Restore from Google Drive') }}</strong>
          </p>
          <p>{{ $t('For a linked wallet, reconnect through your provider. Imported keys and identities need their own backups.') }}</p>
        </details>
      </template>
    </div>

    <footer>
      <button v-if="view !== 'restore'" type="button" class="form-sheet-primary" @click="show('restore')">
        {{ view === 'start' ? $t('I have my 12 words') : $t('I found my words') }}
        <Icon icon="tabler:arrow-right" width="20" />
      </button>
      <button v-if="view === 'start'" type="button" class="secondary" @click="show('missing')">
        {{ $t('I can’t find them') }}
      </button>
      <button v-else type="button" :class="view === 'restore' ? 'form-sheet-primary' : 'secondary'" @click="emit('back')">
        {{ $t('Back to PIN') }}
      </button>
    </footer>
  </section>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { Icon } from '@iconify/vue'
import BackupIllustration from './BackupIllustration.vue'
import BuhoWordmark from './BuhoWordmark.vue'
import { openInAppBrowser } from '../utils/inAppBrowser.js'

const emit = defineEmits(['back'])
const guide = ref(null)
const heading = ref(null)
const view = ref('start')
const titles = {
  start: 'Do you have your 12 words?',
  restore: 'Restore your wallet',
  missing: 'Keep BuhoGO installed',
}

function focusTitle() {
  guide.value.scrollTop = 0
  heading.value.focus({ preventScroll: true })
}

async function show(next) {
  view.value = next
  await nextTick()
  focusTitle()
}

onMounted(focusTitle)
</script>

<style scoped>
.pin-recovery {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: max(12px, var(--safe-top, 0px)) clamp(18px, 6vw, 32px) max(22px, var(--safe-bottom, 0px));
  background: radial-gradient(ellipse at 50% 25%, var(--brand-accent-soft), transparent 49%), var(--bg-card);
  color: var(--text-primary);
}
header, .guide-content, footer { width: 100%; max-width: 430px; margin-inline: auto; flex: none; }
header { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; }
.guide-content { margin-block: auto; padding-block: 20px; text-align: center; }
h2 {
  margin: 0 auto; max-width: 16ch; outline: none;
  font: 780 clamp(30px, 8.7vw, 40px)/1.13 'Manrope', sans-serif;
  letter-spacing: -.043em; text-wrap: balance; overflow-wrap: anywhere;
}
p, details { font-size: 16px; line-height: 1.48; margin: 0; }
.intro, .tip { margin: 16px auto 0; max-width: 36ch; color: var(--text-secondary); text-wrap: pretty; }
.tip { color: var(--text-primary); font-weight: 550; }
.routes { margin-top: 16px; text-align: left; }
.route {
  width: 100%; display: flex; align-items: center; gap: 12px; border: 0;
  background: transparent; color: var(--text-primary); padding: 10px 0;
  font: 700 16px/1.35 'Manrope', sans-serif; text-align: left;
}
.route span { flex: 1; }
.route svg, small { color: var(--brand-accent-text); }
.route small { display: block; font-size: 14px; font-weight: 550; }
button.route { cursor: pointer; }
.routes p { font-size: 15px; }
.routes p + button { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border-card); }
strong { display: block; font-weight: 700; }
.safety { display: flex; gap: 8px; margin-top: 24px; font-size: 14px; text-align: left; color: var(--text-secondary); }
.safety svg, summary svg { flex: none; }
details { text-align: left; font-size: 15px; margin-top: 14px; }
summary { display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; min-height: 48px; color: var(--brand-accent-text); font-weight: 650; }
summary::-webkit-details-marker { display: none; }
details[open] svg { transform: rotate(180deg); }
details p { margin: 10px 0 0; font-size: 15px; }
footer { display: grid; gap: 10px; }
footer button { min-height: 54px; padding: 10px 16px; border-radius: 16px; }
.secondary { border: 1px solid var(--border-card); background: transparent; color: var(--text-primary); font: 650 16px/1.3 'Manrope', sans-serif; cursor: pointer; }
button.route:focus-visible, .secondary:focus-visible, summary:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }

[data-view=missing] .art { font-size: clamp(9px, 1.45dvh, 14px); }
[data-view=restore] h2, [data-view=missing] h2 { font-size: clamp(27px, 7.6vw, 36px); }
@media (max-height: 730px) {
  .guide-content { padding-block: 14px; }
  [data-view=missing] .art { display: none; }
  .art { font-size: 11px; margin-bottom: 1.6em; }
  p { font-size: 15px; line-height: 1.4; }
  .routes { margin-top: 8px; }
  .safety { margin-top: 16px; }
}
@media (max-height: 550px) { .art { display: none; } }
</style>
