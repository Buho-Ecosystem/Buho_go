/**
 * The open sends ledger: every payment handed to a wallet whose outcome has
 * not been seen yet, saved the moment it is written so it outlives the app
 * being closed or ended mid-send (the ledger idiom of stores/emergencyExit).
 * The rules are pure (utils/openSends); the flow is services/trackedSend.
 *
 * Only open records are persisted. Completed receipts stay in memory while
 * the wallet refreshes its own history.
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
    // A handover interrupted by shutdown has no known outcome either.
    return Array.isArray(parsed?.sends) ? liveOpenSends(parsed.sends).map(record =>
      record.state === OPEN_SEND_STATE.SENDING ? { ...record, state: OPEN_SEND_STATE.UNKNOWN } : record) : [];
  } catch {
    return [];
  }
}

export const useOpenSendsStore = defineStore('openSends', {
  state: () => ({ sends: load(), resolved: [], presentation: null }),

  getters: {
    receipt: (state) => (id) => state.sends.find(item => item.id === id) || state.resolved.find(item => item.id === id),
    /** Records that still stand, oldest first. */
    live: (state) => liveOpenSends(state.sends),
    /** The live record of exactly this payment, left by an earlier try. */
    find: (state) => (send) => findOpenSend(state.sends, send),
    /** Whether a wallet has a payment of this context that may have been made (Auto-Transfer waits on it). */
    hasOpen: (state) => (walletId, context) => liveOpenSends(state.sends)
      .some((record) => record.walletId === walletId && record.context === context && record.state !== OPEN_SEND_STATE.REFUSED),
  },

  actions: {
    showReceipt(id) {
      if (!this.receipt(id) || this.presentation?.decide) return false;
      this.presentation = { id };
      return true;
    },

    // One decision for this handover only. No permission is saved with the record.
    review(record, draft) {
      if (this.presentation) return false;
      return new Promise(decide => { this.presentation = { id: record.id, draft, decide }; });
    },

    dismiss(approved = false) {
      const active = this.presentation;
      this.presentation = null;
      active?.decide?.(approved === true);
    },

    forget(walletId) {
      const discard = record => !walletId || record?.walletId === walletId || (record?.target.kind === 'wallet' && record.target.value === walletId);
      if (this.presentation && (discard(this.receipt(this.presentation.id)) || discard(this.presentation.draft))) this.dismiss();
      this.resolved = this.resolved.filter(record => !discard(record));
      this.sends = this.sends.filter(record => walletId && record.walletId !== walletId);
      this._persist();
    },

    /**
     * Write a payment down, before its wallet is asked. Saved before this
     * returns. Where it cannot be saved the record still stands for as long
     * as the app runs: a storage problem never stops a payment.
     */
    begin(send) {
      const record = newOpenSend(send, { id: newSendId() });
      this.sends = [...liveOpenSends(this.sends), record];
      this._persist();
      return record;
    },

    /** What the payment can be looked up by, learned after it was written down. */
    note(id, facts) {
      const record = this.sends.find((entry) => entry.id === id);
      if (!record) return;
      if (facts.paymentHash) record.paymentHash = facts.paymentHash;
      if (Number(facts.expiresAt) > 0) record.expiresAt = Number(facts.expiresAt);
      this._persist();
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
    close(id, state, { remember = true } = {}) {
      const record = this.sends.find(entry => entry.id === id);
      if (!record) return false;
      if (remember && state) this.resolved = [{ ...record, state }, ...this.resolved].slice(0, 20);
      this.sends = this.sends.filter((entry) => entry.id !== id);
      this._persist();
      return true;
    },

    _persist() {
      try {
        storage()?.setItem(OPEN_SENDS_STORAGE_KEY, JSON.stringify({ v: 1, sends: this.sends }));
      } catch (error) {
        console.error('[openSends] could not save:', error?.name || 'Error');
      }
    },
  },
});
