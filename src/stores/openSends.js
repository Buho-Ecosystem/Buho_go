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
import { PAYMENT_RECORD_UNAVAILABLE } from '../utils/paymentOutcome.js';
import { OPEN_SEND_STATE, findOpenSend, isUnresolvedSend, liveOpenSends, newOpenSend, newSendId } from '../utils/openSends.js';

export const OPEN_SENDS_STORAGE_KEY = 'buhoGO_open_sends_v1';
/** Where a saved ledger that cannot be read is set aside, for support. */
export const OPEN_SENDS_UNREADABLE_KEY = 'buhoGO_open_sends_v1_unreadable';

function storage() {
  const candidate = globalThis.localStorage;
  return candidate && typeof candidate.getItem === 'function' ? candidate : null;
}

/** The phone cannot keep the record a payment needs: nothing is sent. */
const recordUnavailable = () => Object.assign(new Error(PAYMENT_RECORD_UNAVAILABLE), { code: PAYMENT_RECORD_UNAVAILABLE, neverSent: true });

/**
 * The saved ledger, or none. A saved copy that cannot be read is set aside,
 * never overwritten, and the ledger starts again: one damaged write must not
 * stop payments for good. Throws only while the phone offers no storage.
 */
function load() {
  const disk = storage();
  if (!disk) throw recordUnavailable();
  const raw = disk.getItem(OPEN_SENDS_STORAGE_KEY);
  if (raw === null) return [];
  let saved = null;
  try { saved = JSON.parse(raw); } catch { /* set aside below */ }
  if (Array.isArray(saved?.sends)) {
    // A handover interrupted by shutdown has no known outcome either. Saved at
    // once, so the wait for one starts here and not again at every launch.
    const interrupted = saved.sends.filter(record => record?.state === OPEN_SEND_STATE.SENDING);
    for (const record of interrupted) Object.assign(record, { state: OPEN_SEND_STATE.UNKNOWN, unknownSince: Date.now() });
    if (interrupted.length) try { disk.setItem(OPEN_SENDS_STORAGE_KEY, JSON.stringify(saved)); } catch { /* starts again at the next launch */ }
    return liveOpenSends(saved.sends);
  }
  try { disk.setItem(OPEN_SENDS_UNREADABLE_KEY, raw); } catch { /* no room for the copy; payments still need a ledger */ }
  disk.removeItem(OPEN_SENDS_STORAGE_KEY);
  console.error('[openSends] set aside a saved ledger that could not be read');
  return [];
}

export const useOpenSendsStore = defineStore('openSends', {
  state: () => {
    const shown = { resolved: [], presentation: null };
    try { return { sends: load(), unreadable: false, ...shown }; }
    catch { return { sends: [], unreadable: true, ...shown }; }
  },

  getters: {
    receipt: (state) => (id) => state.sends.find(item => item.id === id) || state.resolved.find(item => item.id === id),
    /** Records that still stand, oldest first. */
    live: (state) => liveOpenSends(state.sends),
    /** The live record of exactly this payment, left by an earlier try. */
    find: (state) => (send) => findOpenSend(state.sends, send),
    /** Whether a wallet has a payment of this context that may have been made (Auto-Transfer waits on it). */
    hasOpen: (state) => (walletId, context) => liveOpenSends(state.sends)
      .some((record) => record.walletId === walletId && record.context === context && isUnresolvedSend(record)),
  },

  actions: {
    restoreUnreadLedger() {
      if (!this.unreadable) return;
      this.sends = [...load(), ...this.sends];
      this.unreadable = false;
    },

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

    /**
     * A removed wallet can no longer be asked how its payments ended, and a
     * wallet added later has a new id: its records protect nothing more.
     * Without an id every record goes.
     */
    forget(walletId) {
      const discard = record => !walletId || record?.walletId === walletId || (record?.target.kind === 'wallet' && record.target.value === walletId);
      if (this.presentation && (discard(this.receipt(this.presentation.id)) || discard(this.presentation.draft))) this.dismiss();
      this.resolved = this.resolved.filter(record => !discard(record));
      this.sends = this.sends.filter(record => walletId && record.walletId !== walletId);
      this._persist();
    },

    /**
     * Write a payment down, before its wallet is asked. Saved before this
     * returns. Node payments require a durable record before dispatch.
     */
    begin(send) {
      if (send.walletType === 'lnd' && send.target.kind === 'invoice' && !/^[0-9a-f]{64}$/.test(send.paymentHash || '')) {
        throw Object.assign(new Error('NODE_INVALID_INVOICE'), { code: 'NODE_INVALID_INVOICE', neverSent: true });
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
      record.unknownSince ??= Date.now();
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
    // It stays for a while (utils/openSends isOpenSendLive), so a repeat of it is
    // told so before anything is paid again (services/trackedSend).
    acknowledgeOnRetry(id) {
      const record = this.sends.find(entry => entry.id === id);
      if (!record || record.state === OPEN_SEND_STATE.SETTLED) return false;
      record.state = OPEN_SEND_STATE.SETTLED;
      this._persist();
      return true;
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

    // Saves only over a ledger that was read: while storage is unavailable nothing
    // is written, and a node payment (required) is refused before it leaves.
    _persist(required = false) {
      try {
        this.restoreUnreadLedger();
        storage().setItem(OPEN_SENDS_STORAGE_KEY, JSON.stringify({ v: 1, sends: this.sends }));
      } catch (error) {
        if (required) throw recordUnavailable();
        console.error('[openSends] could not save:', error?.name || 'Error');
      }
    },
  },
});
