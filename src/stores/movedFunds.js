/**
 * Money the Spark operators moved on-chain, out of a wallet's balance, and
 * what this phone did to bring it back (services/movedFunds applies it).
 *
 * `offers`: walletId -> what can come back when the person says so, or nothing.
 * `waiting`: walletId -> sats that come back once network fees are lower.
 * Both are read anew after every start, so they are never saved.
 * `returns`: walletId -> the transactions already signed for it. Saved before
 * each goes out, and kept until the money is in the balance again: they are
 * followed until they are in a block (`confirmedAt`), the money in them is not
 * offered a second time, and what arrives is known to be the wallet's own.
 */
import { defineStore } from 'pinia';
import { markRaw } from 'vue';

export const MOVED_FUNDS_STORAGE_KEY = 'buhoGO_moved_funds_v1';

function load() {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(MOVED_FUNDS_STORAGE_KEY) || 'null')?.returns || {};
  } catch {
    return {};
  }
}

export const useMovedFundsStore = defineStore('movedFunds', {
  state: () => ({ offers: {}, waiting: {}, returns: load() }),

  getters: {
    offerFor: (state) => (walletId) => state.offers[walletId] || null,
    waitingSatOf: (state) => (walletId) => state.waiting[walletId] || 0,
    returnsOf: (state) => (walletId) => state.returns[walletId] || [],
    /** Whether this on-chain transaction brings the wallet its own money back. */
    isReturn: (state) => (walletId, txid) => !!txid && (state.returns[walletId] || []).some((entry) => entry.txid === txid),
  },

  actions: {
    setOffer(walletId, offer) {
      // Its quotes go back to the SDK exactly as they came.
      if (offer) this.offers[walletId] = markRaw(offer);
      else delete this.offers[walletId];
      return offer;
    },
    setWaiting(walletId, sats) {
      if (sats) this.waiting[walletId] = sats;
      else delete this.waiting[walletId];
    },
    addReturn(walletId, entry) {
      this._setReturns(walletId, [...this.returnsOf(walletId).filter((other) => other.leafId !== entry.leafId), entry]);
    },
    /** It is in a block: nothing is left to send. */
    confirmReturn(walletId, leafId, confirmedAt) {
      this._setReturns(walletId, this.returnsOf(walletId).map((entry) => {
        if (entry.leafId !== leafId) return entry;
        const { txHex, recovery, ...rest } = entry;
        return { ...rest, confirmedAt };
      }));
    },
    dropReturn(walletId, leafId) {
      this._setReturns(walletId, this.returnsOf(walletId).filter((entry) => entry.leafId !== leafId));
    },
    /** The money of this transaction is in the balance. True when it was the wallet's own coming back. */
    land(walletId, txid) {
      if (!this.isReturn(walletId, txid)) return false;
      this._setReturns(walletId, this.returnsOf(walletId).filter((entry) => entry.txid !== txid));
      return true;
    },
    forgetWallet(walletId) {
      delete this.offers[walletId];
      delete this.waiting[walletId];
      this._setReturns(walletId, []);
    },
    clear() {
      this.offers = {};
      this.waiting = {};
      this.returns = {};
      this._persist();
    },
    _setReturns(walletId, entries) {
      if (entries.length) this.returns[walletId] = entries;
      else delete this.returns[walletId];
      this._persist();
    },
    _persist() {
      try {
        globalThis.localStorage?.setItem(MOVED_FUNDS_STORAGE_KEY, JSON.stringify({ v: 1, returns: this.returns }));
      } catch (error) {
        console.warn('moved funds not saved:', error?.message || error);
      }
    },
  },
});
