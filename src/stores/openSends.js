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

function storage() {
  const candidate = globalThis.localStorage;
  return candidate && typeof candidate.getItem === 'function' ? candidate : null;
}

function load() {
  try {
    const parsed = JSON.parse(storage()?.getItem(OPEN_SENDS_STORAGE_KEY) || 'null');
    return Array.isArray(parsed?.sends) ? liveOpenSends(parsed.sends) : [];
  } catch {
    return [];
  }
}

export const useOpenSendsStore = defineStore('openSends', {
  state: () => ({ sends: load() }),

  getters: {
    /** Records that still stand, oldest first. */
    live: (state) => liveOpenSends(state.sends),
    /** The live record of exactly this payment, left by an earlier try. */
    find: (state) => (send) => findOpenSend(state.sends, send),
    /** Whether a wallet has a payment of this context that may have been made (Auto-Transfer waits on it). */
    hasOpen: (state) => (walletId, context) => liveOpenSends(state.sends)
      .some((record) => record.walletId === walletId && record.context === context && record.state !== OPEN_SEND_STATE.REFUSED),
  },

  actions: {
    /**
     * Write a payment down, before its wallet is asked. Saved before this
     * returns. Where it cannot be saved the record still stands for as long
     * as the app runs: a storage problem never stops a payment.
     */
    begin(send) {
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

    /** The outcome is known: the record goes. */
    close(id) {
      this.sends = this.sends.filter((entry) => entry.id !== id);
      this._persist();
    },

    _persist(required = false) {
      try {
        const disk = storage();
        if (!disk && required) throw new Error('PAYMENT_RECORD_UNAVAILABLE');
        disk?.setItem(OPEN_SENDS_STORAGE_KEY, JSON.stringify({ v: 1, sends: this.sends }));
      } catch (error) {
        if (required) throw Object.assign(new Error('PAYMENT_RECORD_UNAVAILABLE'), { neverSent: true });
        console.error('[openSends] could not save:', error?.name || 'Error');
      }
    },
  },
});
