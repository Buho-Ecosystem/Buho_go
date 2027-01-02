<!-- ShareWayIcon: the app a way opens, by its own icon; a plain Wi-Fi sign for Direct Wi-Fi. -->
<template>
  <span class="share-way" :class="`share-way--${way}`" :style="{ width: `${size}px`, height: `${size}px` }">
    <img v-if="logo" :src="logo" alt="" />
    <Icon v-else icon="tabler:wifi" :width="size * 0.62" :height="size * 0.62" />
  </span>
</template>

<script>
import { Icon } from '@iconify/vue';

const LOGOS = { quickShare: '/share/quick-share.svg', localSend: '/share/localsend.png' };

export default {
  name: 'ShareWayIcon',
  components: { Icon },
  props: {
    way: { type: String, required: true },
    size: { type: Number, default: 34 },
  },
  computed: {
    logo() { return LOGOS[this.way]; },
  },
};
</script>

<style scoped>
.share-way { flex: none; display: grid; place-items: center; border-radius: 27%; }
.share-way img { display: block; width: 100%; height: 100%; }
/* A ring without a background of its own: on white, as its app icon is. */
.share-way--localSend { background: #fff; box-shadow: inset 0 0 0 1px var(--border-card); }
.share-way--localSend img { width: 78%; height: 78%; }
.share-way--wifi { background: var(--brand-accent); color: #fff; }
</style>
