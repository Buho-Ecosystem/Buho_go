/**
 * Brings back money the Spark operators moved on-chain. Such money left the
 * balance and Spark can no longer spend it, but the operators co-sign one
 * transaction per piece ("leaf") that pays it out. It pays the wallet's own
 * deposit address, so it returns to the balance the way any Bitcoin sent to
 * the wallet does. No fee money is needed: the fee comes off the amount.
 *
 * Every piece is quoted, signed, sent and followed on its own, so one that
 * fails never holds up the others. The SDK signs and never broadcasts.
 * Leaving Spark without the operators is another matter: services/emergencyExit.
 *
 * Collaborators are injected (`createMovedFundsDriver`) so all of it runs
 * under test; `movedFundsDriver()` is the app-wired instance.
 */
import { createExclusive } from '../utils/exclusive.js';
import { AUTO_CLAIM_THRESHOLDS } from '../stores/bitcoinPreferences.js';
import { lazyEsplora } from './emergencyExit.js';

/** A quote asks the operators and the chain, so the background repeats it this rarely while nothing changed. */
const QUOTE_FRESH_MS = 60 * 60 * 1000;
/**
 * How long a transaction has to get into a block before its piece is quoted
 * again. Fees may have risen past it, or what it spends never confirmed; a new
 * one at today's fee takes its place. Both spend the same output, so only one
 * can ever pay out.
 */
const CONFIRM_WITHIN_MS = 24 * 60 * 60 * 1000;

export function createMovedFundsDriver({ getProvider, isExiting, ledger, esplora, now = () => Date.now() }) {
  const exclusive = createExclusive();
  // walletId -> { movedSat, at } of the last quote.
  const quoted = new Map();

  function connected(walletId) {
    const provider = getProvider(walletId);
    return provider?.isConnected ? provider : null;
  }

  /**
   * What can come back now: `{ amountSat, feeSat, arrivesSat, quotes }`, or
   * null. Without anything moved this is one local read, so it can follow
   * every sync. A quote stays good for longer than it is kept: its fee rate is
   * part of it. During an emergency exit its own money counts as moved too,
   * so nothing is offered until that is done.
   */
  function look(walletId) {
    return exclusive(walletId, async () => {
      const provider = connected(walletId);
      if (!provider) return ledger.offerFor(walletId);
      const movedSat = isExiting(walletId) ? 0 : await provider.getMovedFundsSatsLocal();
      if (!movedSat) return offer(walletId, []);
      const last = quoted.get(walletId);
      if (last?.movedSat === movedSat && now() - last.at < QUOTE_FRESH_MS) return ledger.offerFor(walletId);
      const quotes = await provider.quoteMovedFunds({
        feeRateSatPerVbyte: Math.ceil((await esplora.recommendedFees()).medium),
        destination: await provider.getL1DepositAddress(),
        exceptLeafIds: ledger.returnsOf(walletId).map((entry) => entry.leafId),
      });
      quoted.set(walletId, { movedSat, at: now() });
      // Less than this is too little to add to the balance once it arrives.
      return offer(walletId, quotes.filter((quote) => quote.arrivesSat >= AUTO_CLAIM_THRESHOLDS.MIN_DEPOSIT_SATS));
    });
  }

  function offer(walletId, quotes) {
    const sum = (field) => quotes.reduce((total, quote) => total + quote[field], 0);
    return ledger.setOffer(walletId, quotes.length
      ? { amountSat: sum('amountSat'), feeSat: sum('feeSat'), arrivesSat: sum('arrivesSat'), quotes }
      : null);
  }

  /**
   * Send what `accepted` offers, at exactly the fees it shows. Resolves with
   * what this sends back, `{ arrivesSat }`: 0 when all of it was on its way
   * already. Throws only when nothing could be sent. What could not be stays
   * on offer.
   */
  function bringBack(walletId, accepted) {
    return exclusive(walletId, async () => {
      const provider = connected(walletId);
      if (!provider) throw new Error('Spark wallet is not connected');
      if (isExiting(walletId)) throw new Error('An emergency exit is under way');
      let arrivesSat = 0;
      let failure = null;
      const left = [];
      for (const quote of accepted.quotes) {
        try {
          arrivesSat += await send(walletId, provider, quote);
        } catch (error) {
          failure = error;
          left.push(quote);
        }
      }
      offer(walletId, left);
      if (left.length === accepted.quotes.length) throw failure;
      return { arrivesSat };
    });
  }

  /** Sign and send one piece. Resolves with what arrives, 0 when an earlier transaction already brings it. */
  async function send(walletId, provider, { leafId, amountSat, arrivesSat, prepared }) {
    const entry = { leafId, amountSat, arrivesSat, createdAt: now() };
    let signed;
    try {
      signed = await provider.signMovedFunds(prepared);
    } catch (error) {
      if (error?.code !== 'ALREADY_SENT') throw error;
      ledger.addReturn(walletId, { ...entry, recovery: null });
      return 0;
    }
    if (!signed) return 0;
    // Saved first: from here the transaction may be out, whatever happens to the app.
    ledger.addReturn(walletId, { ...entry, txid: signed.txid, txHex: signed.txHex, recovery: signed.recovery });
    try {
      await esplora.broadcastTx(signed.txHex);
    } catch (error) {
      // No answer: it may have gone out, and following it sends it again.
      if (error?.code === 'REJECTED') {
        ledger.dropReturn(walletId, leafId);
        throw error;
      }
    }
    return arrivesSat;
  }

  /**
   * Follow what is on its way, and send again what is in no block yet: that is
   * harmless, and a dropped transaction needs it. What takes too long is let
   * go, so `look` offers it again.
   */
  function follow(walletId) {
    return exclusive(walletId, async () => {
      const provider = connected(walletId);
      if (!provider) return;
      for (const { leafId, recovery, txHex, createdAt } of ledger.returnsOf(walletId)) {
        try {
          const done = !!recovery && await provider.isMovedFundsReturnDone(recovery);
          if (done || now() - createdAt > CONFIRM_WITHIN_MS) ledger.dropReturn(walletId, leafId);
          else if (txHex) await esplora.broadcastTx(txHex);
        } catch (error) {
          console.warn('moved funds: not followed this time:', error?.message || error);
        }
      }
    });
  }

  return { look, bringBack, follow };
}

// ---- App wiring ------------------------------------------------------------

let instance = null;
let stores = null;

/** The boot file registers the Pinia store factories, so this module imports no store it would have to create. */
export function attachMovedFundsStores(factories) {
  stores = factories;
}

export function movedFundsDriver() {
  if (instance) return instance;
  const wallets = () => stores.useWalletStore();
  const store = () => stores.useMovedFundsStore();
  instance = createMovedFundsDriver({
    getProvider: (walletId) => wallets().providers?.[walletId],
    isExiting: (walletId) => wallets().exitingWalletIds.includes(walletId),
    ledger: {
      offerFor: (walletId) => store().offerFor(walletId),
      setOffer: (walletId, value) => store().setOffer(walletId, value),
      returnsOf: (walletId) => store().returnsOf(walletId),
      addReturn: (walletId, entry) => store().addReturn(walletId, entry),
      dropReturn: (walletId, leafId) => store().dropReturn(walletId, leafId),
    },
    esplora: lazyEsplora(),
  });
  return instance;
}

/** Every wallet with money on its way back, one after the other. */
export async function followMovedFunds() {
  for (const walletId of Object.keys(stores.useMovedFundsStore().returns)) await movedFundsDriver().follow(walletId);
}
