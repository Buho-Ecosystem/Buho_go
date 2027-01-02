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
import { useOpenSendsStore } from '../stores/openSends';
import { logSupport } from '../services/supportLog.js';
import { connectionChanges, connectionSnapshot, paymentEvent } from '../utils/supportLogEvents.js';

const keep = (entry) => entry && logSupport(entry.source, entry.level, entry.text);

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
  watch(() => store.lastReceipt, receipt => {
    if (receipt?.walletId && receipt.amountSats > 0) logSupport('receive', 'info', 'Payment detected');
  }, { flush: 'sync' });

  // Follow the ledger instead of treating a resolved promise as paid or
  // every exception as failed. This also sees answers after a restart.
  const ledger = useOpenSendsStore();
  ledger.$onAction(({ name, args, after }) => {
    if (name === 'begin') after(record => keep(paymentEvent(record, 'started')));
    if (name === 'review') keep(paymentEvent(args[0], 'review'));
    if (name === 'dismiss' && ledger.presentation?.draft) {
      keep(paymentEvent(ledger.receipt(ledger.presentation.id), args[0] === true ? 'approved' : 'cancelled'));
    }
    if (!['keep', 'refuse', 'close'].includes(name)) return;
    const record = ledger.sends.find(item => item.id === args[0]);
    if (!record || (name === 'keep' && record.state === 'unknown')) return;
    const state = name === 'keep' ? 'unknown' : name === 'refuse' ? 'refused' : args[1];
    const details = name === 'close' ? args[2] : args[1];
    after(() => keep(paymentEvent(record, state, details?.code)));
  });
});
