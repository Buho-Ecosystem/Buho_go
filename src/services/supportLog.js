/**
 * The support log: a small, bounded record of what happened in the app,
 * kept on the phone so it is still there after a restart or a crash, and
 * only ever leaving it when the person shares it (services/supportReport.js).
 *
 * Every line is cleaned before it is kept (utils/supportLogCleaning.js):
 * what is stored is already safe to share.
 *
 * How it stays small
 * ------------------
 * The log is written in segments of a fixed size. When the current segment
 * is full a new one is started, and the oldest is dropped once a channel is
 * over its budget: rotation by size, as log files are rotated. Segments older
 * than MAX_AGE_MS are dropped too. Each channel has a budget of its own, so
 * a talkative source can never push out the record of a failed payment:
 *
 *   app        the app's own events: connections, payment results, errors
 *   sdk        what the Spark SDK reports: its info lines, warnings, errors
 *   sdkdebug   the SDK's step-by-step lines. Measured on regtest with the
 *              pinned SDK (2026-11-30): about 27 KB a minute while idle, so
 *              this holds the last minutes in detail and nothing older.
 *
 * Only the current segment is ever rewritten, so a write costs the same
 * however large the log is.
 *
 * When it is written
 * ------------------
 * A warning or an error of the app's own is written at once: it may be the
 * last thing before a crash. Everything else waits, the app's lines up to
 * FLUSH_MS and the SDK's up to SDK_FLUSH_MS, and is written when the app goes
 * to the background. A line repeated straight away is counted, not stored
 * again.
 *
 * It never throws: a log must not break what it records.
 */
import { cleanLogText } from '../utils/supportLogCleaning.js';

export const SUPPORT_LOG_PREFIX = 'buhoGO_support_log_v1';
/** One segment, in characters. */
export const SEGMENT_CHARS = 16 * 1024;
/** Segments kept for each channel: 96 KB, 128 KB and 192 KB. 416 KB is the most the log can ever hold. */
export const CHANNEL_SEGMENTS = Object.freeze({ app: 6, sdk: 8, sdkdebug: 12 });
export const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
export const FLUSH_MS = 2000;
export const SDK_FLUSH_MS = 10_000;

export const LOG_LEVEL = Object.freeze({ DEBUG: 'debug', INFO: 'info', WARN: 'warn', ERROR: 'error' });
const LEVELS = new Set(Object.values(LOG_LEVEL));
const URGENT = new Set([LOG_LEVEL.WARN, LOG_LEVEL.ERROR]);

const FIELD = '\t';
const ROW = '\n';
const writeRow = ({ at, level, source, text }) => [at.toString(36), level, source, text].join(FIELD);
function readRow(row) {
  const [stamp, level, source, ...rest] = row.split(FIELD);
  const at = parseInt(stamp, 36);
  return Number.isFinite(at) && LEVELS.has(level) && source ? { at, level, source, text: rest.join(' ') } : null;
}
const sourceName = (value) => String(value || 'app').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'app';

/**
 * @param {object} [options]
 * @param {Pick<Storage, 'getItem'|'setItem'|'removeItem'>|null} [options.storage] where it is kept; null keeps it in memory only
 * @param {() => number} [options.now]
 * @param {(fn: () => void, ms: number) => unknown} [options.setTimer]
 * @param {(timer: unknown) => void} [options.clearTimer]
 */
export function createSupportLog({
  storage = null,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (timer) => clearTimeout(timer),
} = {}) {
  const key = (channel, number) => `${SUPPORT_LOG_PREFIX}:${channel}:${number}`;
  const indexKey = `${SUPPORT_LOG_PREFIX}:index`;
  /** channel -> { first, last, rows: string[], chars, dirty, repeat: { row, count } | null } */
  const channels = {};
  let timer = null;
  let timerAt = Infinity;
  let indexDirty = false;

  const safely = (work, fallback) => {
    try {
      return work();
    } catch {
      return fallback;
    }
  };
  const stored = (name) => safely(() => storage?.getItem(name) ?? null, null);
  const remove = (name) => safely(() => storage?.removeItem(name));

  function open() {
    const index = safely(() => JSON.parse(stored(indexKey) || 'null'), null) || {};
    for (const channel of Object.keys(CHANNEL_SEGMENTS)) {
      const saved = index[channel];
      const valid = Number.isSafeInteger(saved?.first) && Number.isSafeInteger(saved?.last) && saved.first >= 0 && saved.last >= saved.first && saved.last - saved.first < 1000;
      const first = valid ? saved.first : 0;
      const last = valid ? saved.last : 0;
      const rows = (stored(key(channel, last)) || '').split(ROW).filter((row) => readRow(row));
      channels[channel] = { first, last, rows, chars: rows.reduce((sum, row) => sum + row.length + 1, 0), dirty: false, repeat: null };
    }
    dropOld();
  }

  function saveIndex() {
    if (!storage) return;
    const index = {};
    for (const [channel, state] of Object.entries(channels)) index[channel] = { first: state.first, last: state.last };
    indexDirty = !safely(() => { storage.setItem(indexKey, JSON.stringify(index)); return true; }, false);
  }

  function dropOldest(channel) {
    const state = channels[channel];
    if (state.first >= state.last) return false;
    remove(key(channel, state.first));
    state.first += 1;
    indexDirty = true;
    return true;
  }

  /** Segments whose newest line is older than MAX_AGE_MS go, whatever the budget. */
  function dropOld() {
    const limit = now() - MAX_AGE_MS;
    for (const [channel, state] of Object.entries(channels)) {
      while (state.first < state.last) {
        const newest = readRow((stored(key(channel, state.first)) || '').split(ROW).filter(Boolean).pop() || '');
        if (newest && newest.at >= limit) break;
        dropOldest(channel);
      }
    }
    if (indexDirty) saveIndex();
  }

  /** Write one channel's current segment. With the storage full, room is made from the oldest lines and it is tried once more. */
  function write(channel) {
    const state = channels[channel];
    if (!storage || !state.dirty) return;
    const text = state.rows.join(ROW);
    const put = () => safely(() => { storage.setItem(key(channel, state.last), text); return true; }, false);
    let written = put();
    if (!written) {
      // The largest channel gives up its oldest half.
      const fullest = Object.keys(channels).sort((a, b) => (channels[b].last - channels[b].first) - (channels[a].last - channels[a].first))[0];
      const give = Math.max(1, Math.ceil((channels[fullest].last - channels[fullest].first) / 2));
      for (let count = 0; count < give && dropOldest(fullest); count += 1);
      written = put();
    }
    state.dirty = !written;
    if (indexDirty) saveIndex();
  }

  function flush() {
    if (timer != null) clearTimer(timer);
    timer = null;
    timerAt = Infinity;
    for (const channel of Object.keys(channels)) safely(() => write(channel));
  }

  function rotate(channel) {
    const state = channels[channel];
    write(channel);
    state.last += 1;
    state.rows = [];
    state.chars = 0;
    state.repeat = null;
    state.dirty = true;
    indexDirty = true;
    while (state.last - state.first + 1 > CHANNEL_SEGMENTS[channel]) dropOldest(channel);
    saveIndex();
  }

  /** Write within `delay` from now; an earlier write already planned stands. */
  function flushWithin(delay) {
    const at = now() + delay;
    if (timer != null && timerAt <= at) return;
    if (timer != null) clearTimer(timer);
    timerAt = at;
    timer = setTimer(flush, delay);
  }

  /**
   * Keep one line.
   * @param {string} source where it came from, a short word: 'spark', 'nwc', 'send', 'sdk'
   * @param {'debug'|'info'|'warn'|'error'} level
   * @param {unknown} text cleaned here, whatever it holds
   * @param {{ channel?: 'app'|'sdk'|'sdkdebug' }} [options]
   */
  function record(source, level, text, { channel = 'app' } = {}) {
    safely(() => {
      if (!channels[channel]) channel = 'app';
      const state = channels[channel];
      const line = cleanLogText(text);
      if (!line) return;
      const entry = { at: now(), level: LEVELS.has(level) ? level : LOG_LEVEL.INFO, source: sourceName(source), text: line };
      const same = `${entry.level}${FIELD}${entry.source}${FIELD}${entry.text}`;
      if (state.repeat?.same === same && state.rows.length) {
        // Said again straight away: counted on the line already there.
        state.repeat.count += 1;
        const row = writeRow({ ...entry, text: `${entry.text} (${state.repeat.count} times)` });
        state.chars += row.length - state.rows[state.rows.length - 1].length;
        state.rows[state.rows.length - 1] = row;
      } else {
        const row = writeRow(entry);
        if (state.rows.length && state.chars + row.length + 1 > SEGMENT_CHARS) rotate(channel);
        state.rows.push(row);
        state.chars += row.length + 1;
        state.repeat = { same, count: 1 };
      }
      state.dirty = true;
      if (channel === 'app' && URGENT.has(entry.level)) flush();
      else flushWithin(channel === 'app' ? FLUSH_MS : SDK_FLUSH_MS);
    });
  }

  /**
   * The log, oldest first.
   * @param {{ since?: number }} [options] only lines at or after this moment
   * @returns {{ at: number, level: string, source: string, text: string }[]}
   */
  function read({ since = 0 } = {}) {
    return safely(() => {
      const entries = [];
      for (const [channel, state] of Object.entries(channels)) {
        for (let number = state.first; number <= state.last; number += 1) {
          const rows = number === state.last ? state.rows : (stored(key(channel, number)) || '').split(ROW);
          for (const row of rows) {
            const entry = readRow(row);
            if (entry && entry.at >= since) entries.push(entry);
          }
        }
      }
      // Stable: lines of one moment stay in the order they were written.
      return entries.map((entry, order) => ({ entry, order })).sort((a, b) => a.entry.at - b.entry.at || a.order - b.order).map(({ entry }) => entry);
    }, []);
  }

  function clear() {
    safely(() => {
      if (timer != null) clearTimer(timer);
      timer = null;
      timerAt = Infinity;
      for (const [channel, state] of Object.entries(channels)) {
        for (let number = state.first; number <= state.last; number += 1) remove(key(channel, number));
        // Numbers go on from where they were: a stale segment can never be read as a new one.
        const next = state.last + 1;
        channels[channel] = { first: next, last: next, rows: [], chars: 0, dirty: false, repeat: null };
      }
      saveIndex();
    });
  }

  safely(open);
  return { record, read, clear, flush };
}

let shared = null;
/** The app's one log, kept in the phone's local storage. */
export function supportLog() {
  if (!shared) {
    let storage = null;
    try {
      storage = globalThis.localStorage || null;
    } catch {
      storage = null;
    }
    shared = createSupportLog({ storage });
  }
  return shared;
}

/** Shorthand for the app's log: `logSupport('nwc', 'warn', 'wallet 77b2e0: relay gave no answer')`. */
export function logSupport(source, level, text, options) {
  supportLog().record(source, level, text, options);
}
