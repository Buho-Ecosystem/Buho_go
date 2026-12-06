/**
 * The open sends ledger: every payment handed to a wallet whose outcome has
 * not been seen yet, saved the moment it is written so it outlives the app
 * being closed or ended mid-send (the ledger idiom of stores/emergencyExit).
 * The rules are pure (utils/openSends); the flow is services/trackedSend.
 *
 * Holds no invoice, address book name, note or key: only what recognises the
 * payment again and what it can be looked up by.
 */
import { defineStore } from 'pinia';
import { OPEN_SEND_STATE, findOpenSend, liveOpenSends, newOpenSend, newSendId } from '../utils/openSends.js';

export const OPEN_SENDS_STORAGE_KEY = 'buhoGO_open_sends_v1';
/** Where a saved ledger that cannot be read is set aside, for support. */
export const OPEN_SENDS_UNREADABLE_KEY = 'buhoGO_open_sends_v1_unreadable';

function storage() {
  const candidate = globalThis.localStorage;
  return candidate && typeof candidate.getItem === 'function' ? candidate : null;
}

/**
 * The saved ledger, or none. A saved copy that cannot be read is set aside,
 * never overwritten, and the ledger starts again: one damaged write must not
 * stop payments for good. Throws only while the phone offers no storage.
 */
function load() {
  const disk = storage();
  if (!disk) throw new Error('PAYMENT_RECORD_UNAVAILABLE');
  const raw = disk.getItem(OPEN_SENDS_STORAGE_KEY);
  if (raw === null) return [];
  let saved = null;
  try { saved = JSON.parse(raw); } catch { /* set aside below */ }
  if (Array.isArray(saved?.sends)) return liveOpenSends(saved.sends);
  disk.setItem(OPEN_SENDS_UNREADABLE_KEY, raw);
  disk.removeItem(OPEN_SENDS_STORAGE_KEY);
  console.error('[openSends] set aside a saved ledger that could not be read');
  return [];
}

export const useOpenSendsStore = defineStore('openSends', {
  state: () => {
    try { return { sends: load(), unreadable: false }; }
    catch { return { sends: [], unreadable: true }; }
  },

  getters: {
    /** Records that still stand, oldest first. */
    live: (state) => liveOpenSends(state.sends),
    /** The live record of exactly this payment, left by an earlier try. */
    find: (state) => (send) => findOpenSend(state.sends, send),
    /** Whether a wallet has a payment of this context that may have been made (Auto-Transfer waits on it). */
    hasOpen: (state) => (walletId, context) => liveOpenSends(state.sends)
      .some((record) => record.walletId === walletId && record.context === context && ![OPEN_SEND_STATE.REFUSED, OPEN_SEND_STATE.SETTLED].includes(record.state)),
  },

  actions: {
    restoreUnreadLedger() {
      if (!this.unreadable) return;
      try {
        this.sends = [...load(), ...this.sends];
        this.unreadable = false;
      } catch {
        throw Object.assign(new Error('PAYMENT_RECORD_UNAVAILABLE'), {neverSent:true});
      }
    },

    /**
     * Write a payment down, before its wallet is asked. Saved before this
     * returns. Node payments require a durable record before dispatch.
     */
    begin(send) {
      if (send.walletType === 'lnd' && send.target.kind === 'invoice' && !/^[0-9a-f]{64}$/.test(send.paymentHash || '')) {
        throw Object.assign(new Error('NODE_INVALID_INVOICE'), { neverSent: true });
      }
      const record = newOpenSend(send, { id: newSendId() });
      this.sends = [...liveOpenSends(this.sends), record];
      try { this._persist(send.walletType === 'lnd'); }
      catch (error) { this.sends = this.sends.filter(entry => entry.id !== record.id); throw error; }
      return record;
    },

    /** What the payment can be looked up by, learned after it was written down. */
    note(id, facts) {
      const record = this.sends.find((entry) => entry.id === id);
      if (!record) return;
      if (facts.paymentHash) record.paymentHash = facts.paymentHash;
      if (record.walletType === 'lnd' && Number.isSafeInteger(facts.invoiceAmountSats) && facts.invoiceAmountSats > 0) record.invoiceAmountSats = facts.invoiceAmountSats;
      if (Number(facts.expiresAt) > 0) record.expiresAt = Number(facts.expiresAt);
      this._persist(record.walletType === 'lnd');
    },

    /** The wallet gave no answer: the record stays until one is found. */
    keep(id, facts = {}) {
      const record = this.sends.find((entry) => entry.id === id);
      if (!record) return;
      record.state = OPEN_SEND_STATE.UNKNOWN;
      if (facts.paymentHash) record.paymentHash = facts.paymentHash;
      this._persist();
    },

    /** Turned down before anything left: kept so the same payment keeps its key. */
    refuse(id) {
      const record = this.sends.find((entry) => entry.id === id);
      if (!record) return;
      record.state = OPEN_SEND_STATE.REFUSED;
      this._persist();
    },

    // A background lookup found a node payment settled after its answer was lost.
    // A repeat within the payment's window returns it instead of paying again
    // (utils/openSends isOpenSendLive); after the window a repeat is a new payment.
    acknowledgeOnRetry(id) {
      const record = this.sends.find(entry => entry.id === id);
      if (record) { record.state = OPEN_SEND_STATE.SETTLED; this._persist(); }
    },

    /** The outcome is known: the record goes. */
    close(id) {
      this.sends = this.sends.filter((entry) => entry.id !== id);
      this._persist();
    },

    /**
     * A removed wallet can no longer be asked how its payments ended, and a
     * wallet added later has a new id, so its records protect nothing more:
     * they go (a node's open payment would otherwise stay forever).
     */
    forgetWallet(walletId) {
      const kept = this.sends.filter((entry) => entry.walletId !== walletId);
      if (kept.length === this.sends.length) return;
      this.sends = kept;
      this._persist();
    },

    // Saves only over a ledger that was read: while storage is unavailable nothing
    // is written, and a node payment (required) is refused before it leaves.
    _persist(required = false) {
      try {
        this.restoreUnreadLedger();
        storage().setItem(OPEN_SENDS_STORAGE_KEY, JSON.stringify({ v: 1, sends: this.sends }));
      } catch (error) {
        if (required) throw Object.assign(new Error('PAYMENT_RECORD_UNAVAILABLE'), { neverSent: true });
        console.error('[openSends] could not save:', error?.name || 'Error');
      }
    },
  },
});
