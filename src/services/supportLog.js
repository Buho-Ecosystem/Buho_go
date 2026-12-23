/**
 * Bounded on-device support history. Only the current segment of each
 * channel changes during a burst. All disk writes are asynchronous.
 */
import { cleanLogText } from '../utils/supportLogCleaning.js';
import { openSupportStorage, SUPPORT_LOG_PREFIX } from './supportLogStorage.js';
export { SUPPORT_LOG_PREFIX };

export const SEGMENT_BYTES = 16 * 1024;
const MB = 1_000_000;
const segments = mb => Math.floor(mb * MB / SEGMENT_BYTES);
export const CHANNEL_SEGMENTS = Object.freeze({
  app: segments(1), warn: segments(1), error: segments(2), critical: segments(1),
  action: segments(1), payment: segments(2), spark: segments(0.25), sdk: segments(0.5), sdkdebug: segments(0.25),
});
const isSdk = channel => channel.startsWith('sdk');
/** What a launch keeps of the session before, per channel but the SDK's: one MB for all of them together. */
const PREVIOUS_SEGMENTS = Math.floor(segments(1) / Object.keys(CHANNEL_SEGMENTS).filter(name => !isSdk(name)).length);
export const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
export const FLUSH_MS = 2000;
export const SDK_FLUSH_MS = 10_000;
export const LOG_LEVEL = Object.freeze({ DEBUG: 'debug', INFO: 'info', WARN: 'warn', ERROR: 'error', CRITICAL: 'critical' });
const LEVELS = new Set(Object.values(LOG_LEVEL));
const encoder = new TextEncoder();
const bytes = value => encoder.encode(value).byteLength;
const indexKey = SUPPORT_LOG_PREFIX + ':index';
const backupKey = SUPPORT_LOG_PREFIX + ':previous';
const key = (channel, number) => SUPPORT_LOG_PREFIX + ':' + channel + ':' + number;
const sourceName = value => String(value || 'app').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'app';
const rowOf = entry => [entry.at.toString(36), entry.level, entry.source, entry.text,
  entry.first.toString(36), entry.count, entry.order].join('\t');

function readRow(row) {
  const [stamp, level, source, text, first, count, order] = row.split('\t');
  const at = parseInt(stamp, 36);
  if (!Number.isFinite(at) || !LEVELS.has(level) || !source || !text) return null;
  const entry = { at, level, source, text, order: Number(order) || 0 };
  if (Number(count) > 1 && Number.isFinite(parseInt(first, 36))) {
    entry.first = parseInt(first, 36);
    entry.count = Number(count);
    entry.text += ' (' + count + ' times)';
  }
  return entry;
}

function category(source, level, channel) {
  if (source === 'send' || source === 'receive') return 'payment';
  if (source === 'action') return 'action';
  if (channel === 'spark' || channel === 'sdk' || channel === 'sdkdebug') return channel;
  return ['critical', 'error', 'warn'].includes(level) ? level : 'app';
}

const empty = () => ({ first: 0, last: 0, rows: [], size: 0, repeats: new Map(), dirty: false });
const safe = (work, fallback) => { try { return work(); } catch { return fallback; } };

export function createSupportLog({ storage = null, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const transient = !storage;
  if (!storage) {
    const memory = new Map();
    storage = {
      getItem: key => memory.get(key),
      setItem: (key, value) => memory.set(key, value),
      removeItem: key => memory.delete(key),
    };
  }
  const channels = {};
  const rates = new Map();
  let timer = null;
  let timerAt = Infinity;
  let indexDirty = false;
  let nextCleanup = 0;
  let order = 0;
  let previous = [];
  const stored = name => safe(() => storage?.getItem(name) || '', '');
  const remove = name => safe(() => storage?.removeItem(name));
  const rowsAt = (name, n) => stored(key(name, n)).split('\n').filter(Boolean);

  function saveIndex() {
    if (!indexDirty) return;
    const index = {};
    for (const [name, { first, last }] of Object.entries(channels)) index[name] = { first, last };
    storage.setItem(indexKey, JSON.stringify(index));
    for (const state of Object.values(channels)) state.indexed = true;
    indexDirty = false;
  }

  function dropOldest(name) {
    const state = channels[name];
    if (state.first >= state.last) return false;
    remove(key(name, state.first++));
    indexDirty = true;
    return true;
  }

  function write(name) {
    const state = channels[name];
    if (!state.dirty) return;
    const text = state.rows.join('\n');
    const put = () => storage.setItem(key(name, state.last), text);
    try { put(); } catch {
      if (!dropOldest(name)) return;
      put();
    }
    state.dirty = false;
    if (!state.indexed) indexDirty = true;
  }

  function flush() {
    if (timer != null) clearTimer(timer);
    timer = null;
    timerAt = Infinity;
    for (const name of Object.keys(channels)) safe(() => write(name));
    safe(saveIndex);
    return safe(() => storage?.flush?.());
  }

  function schedule(delay) {
    if (timer != null && timerAt <= now() + delay) return;
    if (timer != null) clearTimer(timer);
    timerAt = now() + delay;
    timer = setTimer(flush, delay);
  }

  // Check individual rows, including the active segment and the protected
  // tail. A quiet wallet might never fill even its first segment.
  function prune() {
    const cutoff = now() - MAX_AGE_MS;
    const fresh = row => readRow(row)?.at >= cutoff;
    for (const [name, state] of Object.entries(channels)) {
      for (let n = state.first; n <= state.last; n++) {
        const current = n === state.last;
        const rows = current ? state.rows : rowsAt(name, n);
        const kept = rows.filter(fresh);
        if (!current && !kept.length && n === state.first) { dropOldest(name); continue; }
        if (kept.length === rows.length) continue;
        if (current) {
          state.rows = kept;
          state.size = bytes(kept.join('\n')) + Number(!!kept.length);
          state.repeats.clear();
          state.dirty = true;
        } else safe(() => storage.setItem(key(name, n), kept.join('\n')));
      }
    }
    const kept = previous.filter(fresh);
    if (kept.length !== previous.length) {
      previous = kept;
      safe(() => storage.setItem(backupKey, kept.join('\n')));
    }
    nextCleanup = now() + 3600000;
    flush();
  }

  function open() {
    const index = safe(() => JSON.parse(stored(indexKey)), null);
    for (const [name, limit] of Object.entries(CHANNEL_SEGMENTS)) {
      const state = channels[name] = empty();
      const saved = index?.[name];
      if (!Number.isSafeInteger(saved?.first) || !Number.isSafeInteger(saved.last)
        || saved.first < 0 || saved.last < saved.first || saved.last - saved.first > 1000) continue;
      state.indexed = true;
      state.first = saved.first;
      state.last = saved.last;
      while (state.last - state.first >= limit) dropOldest(name);
      state.rows = rowsAt(name, state.last);
      state.size = bytes(state.rows.join('\n')) + Number(!!state.rows.length);
    }
    previous = stored(backupKey).split('\n').filter(Boolean);
    prune();
  }

  // The newest PREVIOUS_SEGMENTS of each channel. Snapshot once on launch,
  // before the new session writes anything. Only report missing rows from
  // the snapshot, so rotation cannot erase or duplicate the incident.
  function protectPrevious() {
    const tail = [];
    for (const [name, state] of Object.entries(channels)) {
      if (isSdk(name)) continue;
      for (let n = Math.max(state.first, state.last - PREVIOUS_SEGMENTS + 1); n <= state.last; n++) {
        tail.push(...(n === state.last ? state.rows : rowsAt(name, n)));
      }
    }
    previous = tail;
    safe(() => storage.setItem(backupKey, previous.join('\n')));
    return flush();
  }

  function append(name, entry, signature) {
    const state = channels[name];
    const prior = state.repeats.get(signature);
    const repeated = prior && entry.at - prior.at < 60_000 && entry.at >= prior.at && entry.at - prior.first < MAX_AGE_MS;
    if (repeated) {
      entry.count = prior.count + 1;
      entry.first = prior.first;
    }
    const row = rowOf(entry);
    const size = bytes(row) + 1;
    const growth = size - (repeated ? prior.size : 0);
    if (state.size + growth > SEGMENT_BYTES) {
      safe(() => write(name));
      state.last++;
      state.rows = [];
      state.size = 0;
      state.repeats.clear();
      indexDirty = true;
      while (state.last - state.first >= CHANNEL_SEGMENTS[name]) dropOldest(name);
      return append(name, { ...entry, count: 1, first: entry.at }, signature);
    }
    const index = repeated ? prior.index : state.rows.length;
    state.rows[index] = row;
    state.size += growth;
    state.dirty = true;
    state.repeats.set(signature, { ...entry, index, size });
    return !!repeated;
  }

  function record(source, level, text, { channel = 'app' } = {}) {
    safe(() => {
      const at = now();
      if (at >= nextCleanup) prune();
      const name = sourceName(source);
      const severity = LEVELS.has(level) ? level : 'info';
      const bucket = category(name, severity, channel);
      const state = channels[bucket];
      const component = bucket + '/' + name;
      let rate = rates.get(component);
      if (!rate || at - rate.start >= 10000 || at < rate.start) {
        rate = { start: at, distinct: 0 };
        rates.set(component, rate);
      }
      let line = cleanLogText(text);
      if (!line) return;
      let signature = name + '\t' + severity + '\t' + line;
      // Keep payment and user transitions in sequence. Repeated errors from
      // other components can alternate and still belong to the same burst.
      if (['payment', 'action'].includes(bucket) && rate.distinct < 60) state.repeats.clear();
      // A recovery ends the preceding failure burst for this component.
      if (severity === 'info' && ['app', 'spark'].includes(bucket)) {
        for (const kind of ['warn', 'error']) {
          for (const [id, prior] of channels[kind].repeats) {
            if (prior.source === name) channels[kind].repeats.delete(id);
          }
        }
      }
      if (!state.repeats.has(signature) && ++rate.distinct > 60) {
        line = 'Further events suppressed by rate limit';
        signature = name + '/limited/' + rate.start;
      }
      const repeated = append(bucket, { at, first: at, count: 1, order: ++order, source: name, level: severity, text: line }, signature);
      if (!repeated && !isSdk(bucket) && (severity !== 'info' || bucket === 'payment')) flush();
      else schedule(isSdk(bucket) ? SDK_FLUSH_MS : FLUSH_MS);
    });
  }

  function read({ since = 0 } = {}) {
    return safe(() => {
      const cutoff = Math.max(since, now() - MAX_AGE_MS);
      const backup = new Set(previous);
      const entries = [];
      const collect = row => {
        const entry = readRow(row);
        if (entry && entry.at >= cutoff) entries.push(entry);
      };
      for (const [name, state] of Object.entries(channels)) {
        for (let n = state.first; n <= state.last; n++) {
          for (const row of n === state.last ? state.rows : rowsAt(name, n)) {
            backup.delete(row);
            collect(row);
          }
        }
      }
      backup.forEach(collect);
      return entries.sort((a, b) => a.at - b.at || a.order - b.order);
    }, []);
  }

  function clear() {
    if (timer != null) clearTimer(timer);
    timer = null;
    rates.clear();
    previous = [];
    remove(backupKey);
    for (const [name, state] of Object.entries(channels)) {
      for (let n = state.first; n <= state.last; n++) remove(key(name, n));
      channels[name] = empty();
    }
    indexDirty = true;
    return flush();
  }

  open();
  return { record, read, clear, flush, prune, protectPrevious, transient, get failed() { return !!storage?.failed; } };
}

let shared;
export function supportLog() {
  return shared ||= createSupportLog();
}

export async function initializeSupportLog() {
  try {
    // The launch must also finish if the browser never opens the database.
    const storage = await Promise.race([
      openSupportStorage(globalThis.indexedDB, safe(() => globalThis.localStorage)),
      new Promise(resolve => setTimeout(resolve, 1500)),
    ]);
    if (!storage) return supportLog();
    shared = createSupportLog({ storage });
    shared.protectPrevious();
  } catch { /* use an in-memory log when access is denied */ }
  return supportLog();
}

export function logSupport(source, level, text, options) {
  supportLog().record(source, level, text, options);
}
