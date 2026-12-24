/**
 * Money the Spark operators moved on-chain, out of a wallet's balance, and
 * what this phone did to bring it back (services/movedFunds applies it).
 *
 * `offers`: walletId -> what can come back now, or nothing. Read anew after
 * every start, so it is never saved.
 * `returns`: walletId -> the transactions already signed for it. Saved before
 * each goes out: they are followed until they are in a block, and the money in
 * them is not offered a second time.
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
  state: () => ({ offers: {}, returns: load() }),

  getters: {
    offerFor: (state) => (walletId) => state.offers[walletId] || null,
    returnsOf: (state) => (walletId) => state.returns[walletId] || [],
  },

  actions: {
    setOffer(walletId, offer) {
      // Its quotes go back to the SDK exactly as they came.
      if (offer) this.offers[walletId] = markRaw(offer);
      else delete this.offers[walletId];
      return offer;
    },
    addReturn(walletId, entry) {
      this._setReturns(walletId, [...this.returnsOf(walletId).filter((other) => other.leafId !== entry.leafId), entry]);
    },
    dropReturn(walletId, leafId) {
      this._setReturns(walletId, this.returnsOf(walletId).filter((entry) => entry.leafId !== leafId));
    },
    forgetWallet(walletId) {
      delete this.offers[walletId];
      this._setReturns(walletId, []);
    },
    clear() {
      this.offers = {};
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
