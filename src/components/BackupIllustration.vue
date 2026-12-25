<template>
  <!-- A recognizable example of the paper backup. No wallet data is read here. -->
  <div class="art" aria-hidden="true">
    <div class="paper">
      <span><img src="/logo.svg" alt="">BuhoGO</span>
      <div class="lines"><i v-for="n in 12" :key="n">{{ n }}</i></div>
    </div>
    <BackupKeyring v-if="variant === 'start'" class="keys" />
    <Icon v-else class="badge" :icon="badges[variant]" width="2.1em" />
  </div>
</template>

<script setup>
import { Icon } from '@iconify/vue'
import BackupKeyring from './BackupKeyring.vue'

defineProps({ variant: { type: String, required: true } })
const badges = {
  missing: 'tabler:search',
  prepare: 'tabler:pencil',
  done: 'tabler:check',
}
</script>

<style scoped>
.art {
  position: relative; display: grid; place-items: center;
  font-size: clamp(12px, min(4.5vw, 2.15dvh), 20px);
  width: 15em; height: 13em; margin: 0 auto 2.2em;
}
.art::before, .art::after { content: ''; position: absolute; width: 13em; height: 13em; border: 1px solid var(--brand-accent); border-radius: 50%; opacity: .2; }
.art::after { transform: scale(1.16); opacity: .1; }
.paper {
  z-index: 1; background: linear-gradient(140deg, #fffef9, #f8f2de); border-radius: .75em; color: #242d26;
  box-shadow: inset 0 0 0 1px #fff, 0 1px 3px #402f181f, 0 1em 2em #053d2726;
  width: 10.3em; padding: 1.1em; transform: rotate(-9deg);
}
.paper span { display: flex; align-items: center; gap: .35em; font-weight: 800; font-size: .82em; letter-spacing: -.05em; }
.paper img { width: 1.25em; }
.lines { margin-top: .9em; display: grid; grid-template-columns: repeat(2, 1fr); gap: .5em .8em; }
.lines i { display: flex; gap: .35em; align-items: center; font: 650 .56em/1 'Manrope', sans-serif; color: #827e6f; }
.lines i::after { content: ''; flex: 1; background: #d7d4c6; height: .42em; border-radius: 1em; }
.keys { width: 6em; height: 6em; position: absolute; z-index: 2; right: -.15em; bottom: -.2em; transform: rotate(12deg); filter: drop-shadow(0 .4em .32em #46370738); }
.badge { position: absolute; z-index: 2; right: 1em; bottom: 1em; box-sizing: content-box; padding: .8em; border-radius: 50%; background: #046b53; color: #fff; box-shadow: 0 .4em .9em #053d2733; }
</style>
