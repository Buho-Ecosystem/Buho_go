<template>
  <section ref="guide" class="pin-recovery" :data-view="view" :class="{ compact: missing }" aria-labelledby="pin-purpose">
    <header>
      <button type="button" class="sheet-nav-icon" :aria-label="view === 'start' ? $t('Back to PIN') : $t('Back')"
        @click="view === 'start' ? emit('back') : show('start')">
        <Icon icon="tabler:arrow-left" width="22" />
      </button>
      <BuhoWordmark />
    </header>

    <div class="guide-content">
      <BackupIllustration v-if="view === 'start'" :variant="missing ? 'missing' : 'start'" />
      <h2 id="pin-purpose" ref="heading" tabindex="-1">
        {{ view === 'start' ? $t('Do you have your 12 words?') : $t('Restore your wallet') }}
      </h2>
      <p v-if="view === 'start'" class="intro">
        {{ $t('Look for the BuhoGO list you checked before setting your PIN.') }}
      </p>
      <template v-else>
        <p class="intro">{{ $t('Use a device you trust.') }}</p>
        <div class="routes">
          <div v-for="route in routes" :key="route.id" class="route">
            <button type="button" class="route-choice" :aria-expanded="selected === route.id"
              :aria-controls="'steps-' + route.id" @click="toggleRoute(route.id, $event.currentTarget)">
              <span class="tile"><Icon :icon="route.icon" width="23" /></span>
              <span>{{ route.id === 'recover' ? 'Buho Recover' : $t(route.title) }}
                <small>{{ $t(route.caption) }}</small>
              </span>
              <Icon icon="tabler:chevron-down" class="chevron" width="19" />
            </button>
            <div v-show="selected === route.id" :id="'steps-' + route.id" class="steps">
              <p v-if="route.id === 'recover'">{{ $t('Use your 12 words to send your Spark funds to another wallet.') }}</p>
              <template v-else>
                <p v-if="route.id === 'phone'">{{ $t('Open BuhoGO on another phone you trust.') }}</p>
                <p>{{ $t('On the welcome screen, choose') }}
                  <strong>{{ $t('More ways to start') }} → {{ $t('Restore from backup') }}</strong>
                </p>
                <p>{{ $t('Choose Spark or Arkade as shown on your backup. Enter your 12 words in order.') }}</p>
              </template>
              <button v-if="route.domain" type="button" class="form-sheet-primary" @click="openInAppBrowser('https://' + route.domain + '/')">
                {{ $t('Open {site}', { site: route.domain }) }}
                <Icon icon="tabler:external-link" width="18" />
              </button>
            </div>
          </div>
        </div>
        <p class="safety"><Icon icon="tabler:shield-lock" width="20" />{{ $t('Never share your 12 words, even with support.') }}</p>
      </template>
    </div>

    <footer v-if="view === 'start'">
      <button type="button" class="form-sheet-primary" @click="show('restore')">
        {{ $t('I have my 12 words') }}
        <Icon icon="tabler:arrow-right" width="20" />
      </button>
      <button type="button" class="secondary" :aria-expanded="missing" aria-controls="missing-words" @click="missing = !missing">
        {{ $t('I can’t find them') }} <Icon icon="tabler:chevron-down" class="chevron" width="18" />
      </button>
      <div v-show="missing" id="missing-words" class="advice">
        <p>{{ $t('Check where you keep important papers. BuhoGO can’t reset your PIN.') }}</p>
        <p><strong>{{ $t('Don’t delete BuhoGO or clear its data.') }}</strong></p>
        <details v-if="missing" @toggle="revealDetails">
          <summary>{{ $t('I used a different backup') }}<Icon icon="tabler:chevron-down" width="18" /></summary>
          <p>{{ $t('For a Google Drive backup, open BuhoGO on another trusted Android phone.') }}
            <strong>{{ $t('More ways to start') }} → {{ $t('Restore from Google Drive') }}</strong>
          </p>
          <p>{{ $t('For a linked wallet, reconnect through your provider. Imported keys and identities need their own backups.') }}</p>
        </details>
      </div>
    </footer>
    <footer v-else>
      <button type="button" class="secondary" @click="emit('back')">{{ $t('Back to PIN') }}</button>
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
const missing = ref(false)
const selected = ref(null)
const routes = [
  { id: 'web', icon: 'tabler:world', title: 'BuhoGO web app', caption: 'On this phone or a computer', domain: 'go.mybuho.de' },
  { id: 'phone', icon: 'tabler:device-mobile', title: 'Another phone', caption: 'Use the BuhoGO app' },
  { id: 'recover', icon: 'tabler:key', caption: 'Move funds · Spark only', domain: 'recover.mybuho.de' },
]

async function toggleRoute(id, button) {
  selected.value = selected.value === id ? null : id
  await nextTick()
  button.parentElement.scrollIntoView({ block: 'nearest' })
}

function revealDetails(event) {
  if (event.target.open) event.target.scrollIntoView({ block: 'nearest' })
}

function focusTitle() {
  guide.value.scrollTop = 0
  heading.value.focus({ preventScroll: true })
}

async function show(next) {
  missing.value = false
  selected.value = null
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
.intro { margin: 14px auto 0; max-width: 35ch; color: var(--text-secondary); text-wrap: balance; }
/* Keep the selected row in place as its instructions open. */
[data-view=restore] .guide-content { margin-block: 0 auto; padding-top: clamp(14px, 35dvh - 230px, 110px); }
.routes { margin-top: 26px; display: grid; gap: 12px; text-align: left; }
.route { background: var(--bg-card); border: 1px solid var(--border-card); border-radius: 20px; }
.route-choice {
  width: 100%; display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 12px;
  padding: 16px; border: 0; border-radius: inherit; background: transparent; color: var(--text-primary);
  font: 700 16px/1.35 'Manrope', sans-serif; text-align: left; cursor: pointer;
}
.tile {
  width: 44px; height: 44px; display: grid; place-items: center; border-radius: 14px;
  background: var(--brand-accent-soft); color: var(--brand-accent-text);
}
small { display: block; margin-top: 3px; font-size: 14px; font-weight: 500; color: var(--text-secondary); }
.chevron { color: var(--text-secondary); }
[aria-expanded=true] .chevron, details[open] svg { transform: rotate(180deg); }
.steps { padding: 0 16px 16px; }
.steps p, .advice p { font-size: 15px; }
.steps p + p, .advice p + p, details p { margin-top: 10px; }
.steps button { width: 100%; margin-top: 16px; }
strong { display: block; font-weight: 700; }
.safety { display: flex; gap: 8px; margin-top: 22px; font-size: 14px; text-align: left; color: var(--text-secondary); }
.safety svg, summary svg { flex: none; }
.advice { padding: 6px 6px 0; text-align: center; text-wrap: pretty; }
details { text-align: left; margin-top: 6px; }
summary { display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; min-height: 48px; color: var(--brand-accent-text); font-weight: 650; }
summary::-webkit-details-marker { display: none; }
footer { display: grid; gap: 10px; }
footer button, .steps button { min-height: 54px; padding: 10px 12px; border-radius: 16px; }
.secondary {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  border: 1px solid var(--border-card); background: transparent; color: var(--text-primary);
  font: 650 16px/1.3 'Manrope', sans-serif; cursor: pointer;
}
button:focus-visible, summary:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }
.compact .art { font-size: clamp(9px, 1.45dvh, 14px); }
[data-view=restore] h2, .compact h2 { font-size: clamp(27px, 7.6vw, 36px); }
@media (max-height: 730px) {
  .guide-content { padding-block: 14px; }
  .compact .art { display: none; }
  .art { font-size: 11px; margin-bottom: 1.6em; }
  p { font-size: 15px; line-height: 1.4; }
  .routes { margin-top: 16px; gap: 8px; }
  .route-choice { padding: 10px; gap: 9px; }
  .tile { width: 36px; height: 36px; border-radius: 11px; }
  .safety { margin-top: 14px; }
}
@media (max-height: 620px) {
  [data-view=restore] h2 { font-size: 24px; }
  [data-view=restore] .intro { margin-top: 8px; }
  [data-view=restore] footer button { min-height: 46px; }
  .safety { font-size: 13px; }
  .route-choice { padding: 9px; }
  small { font-size: 13px; }
  .steps button { padding-inline: 8px; font-size: 14px; }
}
@media (max-height: 550px) { .art { display: none; } }
</style>
