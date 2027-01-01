<!-- ShareCode: a QR code on the white card that stands in BuhoGO's logo. -->
<template>
  <div class="share-code">
    <img :src="`/share/code-${$q.dark.isActive ? 'dark' : 'light'}.webp`" alt="" />
    <VueQrcode :key="value" class="share-code__qr" tag="svg" role="img" :aria-label="label" :value="value" :options="options" />
  </div>
</template>

<script>
import VueQrcode from '@chenfengyuan/vue-qrcode';

export default {
  name: 'ShareCode',
  components: { VueQrcode },
  props: {
    value: { type: String, required: true },
    label: { type: String, required: true },
  },
  created() {
    // Dark on white in both themes: that is what every camera reads.
    this.options = { margin: 0, errorCorrectionLevel: 'M', color: { dark: '#1A1A1C', light: '#ffffff' } };
  },
};
</script>

<style scoped>
/* The code's box is the card's place in the 390 x 380 picture. A short
   screen gets a smaller picture rather than a code to scroll to. */
.share-code { position: relative; align-self: center; width: min(390px, 100vw, 100dvh - 300px); min-width: 250px; aspect-ratio: 390 / 380; margin: 0 -20px; }
.share-code img { display: block; width: 100%; height: 100%; }
.share-code__qr { position: absolute; left: 24.1%; top: 21.85%; width: 51.8%; height: 53.16%; }
</style>
