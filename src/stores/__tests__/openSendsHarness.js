/**
 * The real open sends ledger (stores/openSends.js) and the real tracked send
 * (services/trackedSend.js), built without Pinia so specs of the paths that
 * pay can run on the real thing instead of a stand-in.
 */
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as openSendRules from '../../utils/openSends.js';
import { createTrackedSend, SEEN } from '../../services/trackedSend.js';

/** A fresh ledger over `storage` (a Map standing in for localStorage; pass the same one to "restart the app"). */
export function loadOpenSends(storage = new Map()) {
  const before = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  };
  try {
    const { code } = transformSync(readFileSync(new URL('../openSends.js', import.meta.url), 'utf8'), { format: 'cjs' });
    const module = { exports: {} };
    new Function('require', 'module', 'exports', code)(
      (name) => ({ pinia: { defineStore: (_, options) => options }, '../utils/openSends.js': openSendRules })[name] || {},
      module, module.exports,
    );
    const options = module.exports.useOpenSendsStore;
    const store = { ...options.state(), ...options.actions };
    for (const [name, getter] of Object.entries(options.getters)) {
      Object.defineProperty(store, name, { get: () => getter(store) });
    }
    // The store saves through the storage it was built over, whatever a spec installs later.
    const persist = store._persist;
    store._persist = function (required) {
      const current = globalThis.localStorage;
      globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
      try { persist.call(this, required); } finally { globalThis.localStorage = current; }
    };
    return store;
  } finally {
    globalThis.localStorage = before;
  }
}

/**
 * What a wallet store offers the paths that pay: `trackedSend` and
 * `settleOpenSends` over a real ledger. `lookup` answers how an earlier try
 * ended (unknown unless a spec says otherwise).
 */
export function trackedSendsFor(ledger = loadOpenSends(), lookup = async () => ({ state: SEEN.UNKNOWN }), onResolved) {
  const tracked = createTrackedSend({ ledger, onResolved, lookup: (record) => lookup(record) });
  return {
    ledger,
    trackedSend: (send, pay) => (send?.walletId && send.target ? tracked.trackedSend(send, pay) : pay({ key: null, noteInvoice() {} })),
    settleOpenSends: () => tracked.settle(),
  };
}
