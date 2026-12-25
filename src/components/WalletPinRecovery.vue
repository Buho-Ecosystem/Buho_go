<template>
  <section ref="guide" class="pin-recovery" :data-view="view" aria-labelledby="pin-purpose">
    <header>
      <button type="button" class="sheet-nav-icon" :aria-label="view === 'start' ? $t('Back to PIN') : $t('Back')"
        @click="view === 'start' ? emit('back') : show('start')">
        <Icon icon="tabler:arrow-left" width="22" />
      </button>
      <span class="wordmark"><img src="/logo.svg" alt="" width="22" height="24">BuhoGO</span>
    </header>

    <div class="guide-content">
      <!-- A recognizable example of the paper backup. No wallet data is read here. -->
      <div class="art" aria-hidden="true">
        <div v-if="view === 'restore'" class="phone">
          <img src="/logo.svg" alt="">
        </div>
        <div v-else class="paper">
          <span><img src="/logo.svg" alt="">BuhoGO</span>
          <div class="lines"><i v-for="n in 12" :key="n">{{ n }}</i></div>
        </div>
        <BackupKeyring v-if="view === 'start'" class="keys" />
        <Icon v-else class="badge" :icon="view === 'restore' ? 'tabler:arrow-down' : 'tabler:search'" width="2.1em" />
      </div>

      <h2 id="pin-purpose" ref="heading" tabindex="-1">{{ $t(titles[view]) }}</h2>
      <p v-if="view === 'start'" class="intro">
        {{ $t('Find the list you checked before setting your PIN. You can use it to restore your wallet.') }}
      </p>
      <template v-else-if="view === 'restore'">
        <ol>
          <li>{{ $t('Keep BuhoGO on this phone. Install and open it on another phone you trust.') }}</li>
          <li>
            <div>
              {{ $t('On its welcome screen, tap') }}
              <strong>{{ $t('More ways to start') }} → {{ $t('Restore from backup') }}</strong>
            </div>
          </li>
          <li>{{ $t('Choose Spark or Arkade as shown on your backup. Enter your 12 words in order.') }}</li>
        </ol>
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
import BackupKeyring from './BackupKeyring.vue'

const emit = defineEmits(['back'])
const guide = ref(null)
const heading = ref(null)
const view = ref('start')
const titles = {
  start: 'Do you have your 12 words?',
  restore: 'Restore on a second phone',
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
.wordmark { display: flex; gap: 8px; align-items: center; justify-self: center; font: 800 21px/1 'Manrope', sans-serif; letter-spacing: -.05em; }
.guide-content { margin-block: auto; padding-block: 20px; text-align: center; }
h2 {
  margin: 0 auto; max-width: 16ch; outline: none;
  font: 780 clamp(30px, 8.7vw, 40px)/1.13 'Manrope', sans-serif;
  letter-spacing: -.043em; text-wrap: balance; overflow-wrap: anywhere;
}
p, ol, details { font-size: 16px; line-height: 1.48; margin: 0; }
.intro, .tip { margin: 16px auto 0; max-width: 36ch; color: var(--text-secondary); text-wrap: pretty; }
.tip { color: var(--text-primary); font-weight: 550; }
ol { list-style: none; padding: 0; counter-reset: step; margin-top: 26px; display: grid; gap: 18px; text-align: left; }
li { display: flex; align-items: flex-start; gap: 12px; }
li::before {
  counter-increment: step; content: counter(step); flex: none;
  width: 28px; height: 28px; display: grid; place-items: center;
  font-weight: 750; font-size: 14px; border-radius: 50%; background: var(--brand-accent-soft); color: var(--brand-accent-text);
}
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
.secondary:focus-visible, summary:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }

/* The paper and the phone use the same scale so the diagram can shrink on short displays. */
.art {
  position: relative; display: grid; place-items: center;
  font-size: clamp(12px, min(4.5vw, 2.15dvh), 20px);
  width: 15em; height: 13em; margin: 0 auto 2.2em;
}
.art::before, .art::after { content: ''; position: absolute; width: 13em; height: 13em; border: 1px solid var(--brand-accent); border-radius: 50%; opacity: .2; }
.art::after { transform: scale(1.16); opacity: .1; }
.paper, .phone {
  z-index: 1; background: linear-gradient(140deg, #fffef9, #f8f2de); border-radius: .75em; color: #242d26;
  box-shadow: inset 0 0 0 1px #fff, 0 1px 3px #402f181f, 0 1em 2em #053d2726;
}
.paper { width: 10.3em; padding: 1.1em; transform: rotate(-9deg); }
.paper span { display: flex; align-items: center; gap: .35em; font-weight: 800; font-size: .82em; letter-spacing: -.05em; }
.paper img { width: 1.25em; }
.lines { margin-top: .9em; display: grid; grid-template-rows: repeat(6, 1fr); grid-auto-flow: column; gap: .5em .8em; }
.lines i { display: flex; gap: .35em; align-items: center; font: 650 .56em/1 'Manrope', sans-serif; color: #827e6f; }
.lines i::after { content: ''; flex: 1; background: #d7d4c6; height: .42em; border-radius: 1em; }
.keys { width: 6em; height: 6em; position: absolute; z-index: 2; right: -.15em; bottom: -.2em; transform: rotate(12deg); filter: drop-shadow(0 .4em .32em #46370738); }
.phone { width: 6.3em; height: 11.6em; border: .4em solid #252b29; border-radius: 1.35em; display: grid; place-items: center; transform: rotate(-8deg); }
.phone img { width: 2.6em; }
.badge { position: absolute; z-index: 2; right: 1em; bottom: 1em; box-sizing: content-box; padding: .8em; border-radius: 50%; background: #046b53; color: #fff; box-shadow: 0 .4em .9em #053d2733; }
[data-view=restore] .art, [data-view=missing] .art { font-size: clamp(9px, 1.45dvh, 14px); }
[data-view=restore] h2, [data-view=missing] h2 { font-size: clamp(27px, 7.6vw, 36px); }
@media (max-height: 730px) {
  .guide-content { padding-block: 14px; }
  [data-view=restore] .art, [data-view=missing] .art { display: none; }
  .art { font-size: 11px; margin-bottom: 1.6em; }
  p, ol { font-size: 15px; line-height: 1.4; }
  ol { gap: 12px; margin-top: 16px; }
  .safety { margin-top: 16px; }
}
@media (max-height: 550px) { .art { display: none; } }
</style>
