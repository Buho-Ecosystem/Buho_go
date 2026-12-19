/**
 * The log owns a separate IndexedDB database. Each flush commits the index
 * and the changed segments together. A slow disk never queues up copies of
 * every intermediate state or holds up a wallet operation.
 */
import { cleanLogText } from '../utils/supportLogCleaning.js';

export const SUPPORT_LOG_PREFIX = 'buhoGO_support_log_v1';
const STORE = 'segments';

function connect(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open('buhoGO-support', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Support storage blocked'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function snapshot(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE);
    const store = tx.objectStore(STORE);
    const keys = store.getAllKeys();
    const values = store.getAll();
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(new Map(keys.result.map((key, index) => [key, values.result[index]])));
  });
}

function commit(db, changes) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = resolve;
    const store = tx.objectStore(STORE);
    for (const [key, value] of changes) {
      if (value == null) store.delete(key);
      else store.put(value, key);
    }
  });
}

/** Import only the old log, never the wallet keys sharing localStorage. */
function legacyKeys(storage) {
  const keys = [];
  if (storage) {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(SUPPORT_LOG_PREFIX + ':')) keys.push(key);
    }
  }
  return keys;
}

function importSegment(value) {
  // The old format has no repeat metadata. Reapply today's stricter
  // cleaning before committing old messages to the new database.
  return value.split('\n').map(row => {
    const [time, level, source, text] = row.split('\t');
    if (!text) return '';
    return [time, level, source, cleanLogText(text)].join('\t');
  }).filter(Boolean).join('\n');
}

export async function openSupportStorage(factory, legacy) {
  const db = await connect(factory);
  const data = await snapshot(db);
  try {
    const keys = legacyKeys(legacy);
    if (!data.size && keys.length) {
      for (const key of keys) {
        const value = legacy.getItem(key);
        if (value) data.set(key, key.endsWith(':index') ? value : importSegment(value));
      }
      await commit(db, data);
    }
    for (const key of keys) legacy.removeItem(key);
  } catch { /* local storage can be disabled independently */ }

  const persisted = new Set(data.keys());
  let pending = new Map();
  let writing = null;
  let failed = false;

  async function drain() {
    while (pending.size) {
      const batch = pending;
      pending = new Map();
      try {
        await commit(db, batch);
        for (const [key, value] of batch) {
          if (value == null) persisted.delete(key);
          else persisted.add(key);
        }
        failed = false;
      } catch {
        // Keep only the most recent version of each segment. Retry on the
        // next flush, never in a tight loop on a phone that is out of space.
        pending = new Map([...batch, ...pending]);
        for (const [key, value] of pending) {
          if (value == null && !persisted.has(key)) pending.delete(key);
        }
        failed = true;
        break;
      }
    }
  }

  return {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) { data.set(key, value); pending.set(key, value); },
    removeItem(key) { data.delete(key); pending.set(key, null); },
    flush() {
      if (!pending.size) return writing;
      if (!writing) writing = drain().finally(() => { writing = null; });
      return writing;
    },
    get failed() { return failed; },
  };
}
