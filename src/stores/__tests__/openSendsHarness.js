/**
 * The real open sends ledger (stores/openSends.js) and the real tracked send
 * (services/trackedSend.js), built without Pinia so specs of the paths that
 * pay can run on the real thing instead of a stand-in.
 */
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as openSendRules from '../../utils/openSends.js';
import * as paymentOutcome from '../../utils/paymentOutcome.js';
import { createTrackedSend, SEEN } from '../../services/trackedSend.js';

/** A fresh ledger over `storage` (a Map standing in for localStorage; pass the same one to "restart the app"). */
export function loadOpenSends(storage = new Map()) {
  const over = (run) => {
    const before = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    };
    try { return run(); } finally { globalThis.localStorage = before; }
  };
  return over(() => {
    const { code } = transformSync(readFileSync(new URL('../openSends.js', import.meta.url), 'utf8'), { format: 'cjs' });
    const module = { exports: {} };
    new Function('require', 'module', 'exports', code)(
      (name) => ({ pinia: { defineStore: (_, options) => options }, '../utils/openSends.js': openSendRules, '../utils/paymentOutcome.js': paymentOutcome })[name] || {},
      module, module.exports,
    );
    const options = module.exports.useOpenSendsStore;
    const store = { ...options.state(), ...options.actions };
    for (const [name, getter] of Object.entries(options.getters)) {
      Object.defineProperty(store, name, { get: () => getter(store) });
    }
    // The store reads and saves through the storage it was built over, whatever a spec installs later.
    for (const name of ['restoreUnreadLedger', '_persist']) {
      const action = store[name];
      store[name] = function (...args) { return over(() => action.apply(this, args)); };
    }
    return store;
  });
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
