/**
 * Adds to the support log what every kind of wallet has in common, once the
 * saved wallets are loaded (after boot/wallet-store.js):
 *
 *   - each wallet's connection: connected, lost, failing, removed;
 *   - how each payment ended, by its wallet's code.
 *
 * Both are read off the wallet store, so no wallet kind is left out and no
 * provider has to remember to write a line. Nothing on screen.
 */
import { boot } from 'quasar/wrappers';
import { watch } from 'vue';
import { useWalletStore } from '../stores/wallet';
import { logSupport } from '../services/supportLog.js';
import { connectionChanges, connectionSnapshot, sendOutcome } from '../utils/supportLogEvents.js';

const keep = (entry) => logSupport(entry.source, entry.level, entry.text);

export default boot(() => {
  if (typeof window === 'undefined' || window.__AUDIT__) return;
  const store = useWalletStore();
  // Every wallet's connection, whatever its kind: one watcher sees them all.
  let connections = {};
  watch(
    () => JSON.stringify(connectionSnapshot(store)),
    () => {
      const now = connectionSnapshot(store);
      connectionChanges(connections, now).forEach(keep);
      connections = now;
    },
    { immediate: true }
  );
  // Every payment's end: all of them go through the store's one way of sending.
  store.$onAction(({ name, args, after, onError }) => {
    if (name !== 'trackedSend') return;
    after(() => keep(sendOutcome(args[0])));
    onError((error) => keep(sendOutcome(args[0], error || new Error('failed'))));
  });
});
