<!--
  ShareMotion: BuhoGO's logo on its way from this phone to the friend's.
  The phones are one picture and the logo is a second one, rendered in 25
  angles (/share/turn-*.webp, 5 x 5), so it turns in real 3D as it crosses.

  `state` says what is known: 'lift' ready to go, 'wait' another app is
  sending, 'send' moves with `progress` (0 to 1), 'land' it has arrived. With
  reduced motion the logo stands where the state ends.
-->
<template>
  <div class="share-motion" :class="{ 'share-motion--dark': $q.dark.isActive, 'share-motion--small': small }" aria-hidden="true">
    <i ref="logo"></i>
  </div>
</template>

<script>
const ANGLES = 25;
const COLUMNS = 5;
/** Where the logo lies on each phone and at the top of its arc, in percent of the picture. */
const FROM = [24.96, 48.3];
const TOP = [51.1, 40.8];
const TO = [75.04, 48.3];

const easeInOut = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const clamp = (x) => Math.min(Math.max(x, 0), 1);
/** A curve through the three points: the way at part `t`. */
const along = (t, axis) => {
  const bend = 2 * TOP[axis] - (FROM[axis] + TO[axis]) / 2;
  return (1 - t) ** 2 * FROM[axis] + 2 * (1 - t) * t * bend + t * t * TO[axis];
};

/** Where the logo is after `s` seconds: its part of the way, and how far it hovers. */
const MOTIONS = {
  lift: (s) => ({ way: 0.5 * easeInOut(clamp((s - 0.35) / 1.5)), hover: s > 1.85 ? Math.sin((s - 1.85) * 1.6) * 1.1 : 0 }),
  wait: (s) => ({ way: 0.47 + 0.045 * Math.sin(s * 1.15), hover: Math.sin(s * 1.9) * 1.1 }),
  send: (s, shown) => ({ way: 0.06 + 0.94 * shown, hover: Math.sin(s * 1.9) * 0.8 * (1 - shown) }),
  land: () => ({ way: 1, hover: 0 }),
};
/** Seconds a state takes to pick the logo up from where the last one left it. */
const PICK_UP = { lift: 0.3, wait: 0.5, send: 0.5, land: 1 };
const AT_REST = { lift: 0.5, wait: 0.5, land: 1 };

export default {
  name: 'ShareMotion',
  props: {
    state: { type: String, default: 'lift', validator: (value) => value in MOTIONS },
    progress: { type: Number, default: 0 },
    /** Leaves room for a longer step. */
    small: { type: Boolean, default: false },
  },
  watch: {
    state() { this.begin(); },
    progress() { if (this.still) this.place(0.06 + 0.94 * clamp(this.progress), 0); },
  },
  mounted() {
    this.still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.begin();
  },
  beforeUnmount() {
    cancelAnimationFrame(this.frame);
  },
  methods: {
    begin() {
      cancelAnimationFrame(this.frame);
      if (this.still) {
        this.place(AT_REST[this.state] ?? 0.06 + 0.94 * clamp(this.progress), 0);
        return;
      }
      let shown = clamp(this.progress);
      const from = this.way ?? 0;
      const start = performance.now();
      const draw = (now) => {
        // Progress arrives in steps; the logo glides between them.
        shown += (clamp(this.progress) - shown) * 0.12;
        const seconds = Math.max(now - start, 0) / 1000;
        const { way, hover } = MOTIONS[this.state](seconds, shown);
        this.place(from + (way - from) * easeInOut(clamp(seconds / PICK_UP[this.state])), hover);
        this.frame = requestAnimationFrame(draw);
      };
      draw(start);
    },
    place(way, hover) {
      this.way = way;
      const angle = Math.round(way * (ANGLES - 1));
      const column = (angle % COLUMNS) / (COLUMNS - 1);
      const row = Math.floor(angle / COLUMNS) / (COLUMNS - 1);
      Object.assign(this.$refs.logo.style, {
        left: `${along(way, 0)}%`,
        top: `${along(way, 1) + hover}%`,
        width: `${19.4 + 19 * Math.sin(Math.PI * way)}%`, // nearer to the eye at the top of the arc
        backgroundPosition: `${column * 100}% ${row * 100}%`,
      });
    },
  },
};
</script>

<style scoped>
.share-motion { position: relative; align-self: center; width: min(350px, 100%, (100dvh - 380px) * 1.49); min-width: 200px; aspect-ratio: 390 / 262; margin: -8px 0 2px; background: url('/share/phones-light.webp') 0 0 / 100% 100% no-repeat; }
.share-motion i { position: absolute; aspect-ratio: 1; transform: translate(-50%, -50%); background: url('/share/turn-light.webp') 0 0 / 500% 500%; will-change: left, top, width; }

.share-motion--small { width: min(250px, 100%, (100dvh - 380px) * 1.49); }
.share-motion--dark { background-image: url('/share/phones-dark.webp'); }
.share-motion--dark i { background-image: url('/share/turn-dark.webp'); }
</style>
