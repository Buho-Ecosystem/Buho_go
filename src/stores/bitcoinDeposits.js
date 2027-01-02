import { defineStore } from 'pinia';
import { useWalletStore } from './wallet';
import { useMovedFundsStore } from './movedFunds';
import { useBitcoinPreferencesStore, BITCOIN_DEPOSIT_POLL_MS, CLASSIFICATION_FRESHNESS_MS, AUTO_CLAIM_THRESHOLDS } from './bitcoinPreferences';
import { classifyFromMatureQuote } from '../utils/breezPayments.js';
import { track } from '../utils/telemetry';

const keyFor = (walletId, deposit) => `${walletId}:${deposit.txId}:${deposit.outputIndex || 0}`;
// Harnesses without a wallet list cannot express removal; treat as present.
const walletExists = (wallet, walletId) => !Array.isArray(wallet.wallets) || wallet.wallets.some(w => w.id === walletId);

/**
 * May a deposit be added without asking? The person's setting decides, except
 * for the wallet's own money on its way back (services/movedFunds): there the
 * question was answered when it was sent.
 */
const addsByItself = (walletId, deposit) => useBitcoinPreferencesStore().autoAddIncomingBitcoin
  || useMovedFundsStore().isReturn(walletId, deposit.txId);

/** Shared by home, Receive, History and the Spark lifecycle (which discovers
 * deposits for every Spark wallet, selected or not). Unknown fees never
 * authorize a manual action or an automatic claim. Temporary failures retry
 * on polling. */
export const useBitcoinDepositsStore = defineStore('bitcoinDeposits', {
  state: () => ({ entries: {} }),
  actions: {
    status(deposit, walletId = useWalletStore().activeWalletId) {
      if (!deposit) return 'confirming';
      const wallet = useWalletStore();
      if (wallet.isDepositClaimed(deposit.txId, deposit.outputIndex)) return 'accepted';
      if (wallet.isDepositClaimInFlight(deposit.txId, deposit.outputIndex)) return 'claiming';
      if (!deposit.confirmed) return 'confirming';
      if (!addsByItself(walletId, deposit)) return 'manual';
      return this.entries[keyFor(walletId, deposit)]?.phase || 'checking';
    },

    needsManual(deposit, walletId) {
      return this.status(deposit, walletId) === 'manual';
    },

    statusText(deposit, walletId) {
      const status = this.status(deposit, walletId);
      if (status === 'manual') return 'Ready to claim';
      if (status === 'claiming') return 'Adding';
      if (status === 'retrying') return 'Retrying';
      return 'Incoming';
    },

    // A manually opened sheet fetches a fresh quote. If fees have fallen
    // back inside the limits, return to automatic handling immediately.
    reconsiderQuote(deposit, quote, walletId = useWalletStore().activeWalletId) {
      if (!addsByItself(walletId, deposit) || deposit.amount < AUTO_CLAIM_THRESHOLDS.MIN_DEPOSIT_SATS) return;
      const { category } = classifyFromMatureQuote({ depositAmountSats: deposit.amount, quote, thresholds: AUTO_CLAIM_THRESHOLDS });
      if (category === 'eligible' && this.needsManual(deposit, walletId)) {
        delete this.entries[keyFor(walletId, deposit)];
        void this.processDeposit(deposit, walletId);
      }
    },

    async processDeposits(deposits, walletId = useWalletStore().activeWalletId) {
      const live = new Set(deposits.map(deposit => keyFor(walletId, deposit)));
      for (const [key, entry] of Object.entries(this.entries)) {
        if (entry.walletId === walletId && !live.has(key) && !['checking', 'claiming'].includes(entry.phase)) {
          delete this.entries[key];
        }
      }
      await Promise.all(deposits.filter(deposit => deposit.confirmed).map(deposit => this.processDeposit(deposit, walletId)));
    },

    /**
     * Classify and, when allowed, claim one confirmed deposit for the wallet
     * that owns it — whichever wallet is selected. The work is bound to that
     * wallet: its own provider (explicit wallet id), its own result signal.
     * Selecting another wallet or page never cancels it; removing the wallet,
     * turning auto-add off, or another claim of the same output does.
     */
    async processDeposit(deposit, walletId) {
      const wallet = useWalletStore();
      const vout = deposit?.outputIndex || 0;
      if (!walletId || !deposit?.confirmed || !walletExists(wallet, walletId)
        || wallet.isDepositClaimed(deposit.txId, vout) || wallet.isDepositClaimInFlight(deposit.txId, vout)) return;
      const key = keyFor(walletId, deposit);
      const previous = this.entries[key];
      if (previous && (['checking', 'claiming'].includes(previous.phase) || previous.retryAt > Date.now())) return;
      if (!addsByItself(walletId, deposit)) return;

      // Operation guard: valid while the wallet exists, auto-add stays on and
      // nobody else claimed this output — independent of selection.
      const current = () => walletExists(wallet, walletId) && !wallet.isDepositClaimed(deposit.txId, vout);
      // Set before the first await: concurrent polls cannot classify/claim twice.
      this.entries[key] = { walletId, phase: 'checking' };
      let ownsClaim = false;
      try {
        const provider = await wallet.ensureSparkConnected(walletId);
        if (!current()) return;
        let classification = await provider.classifyConfirmedDeposit(deposit);
        if (!current() || !addsByItself(walletId, deposit)) return;

        // A slow request can outlive its quote. Reclassify the new quote too:
        // retaining an old "eligible" decision could exceed the user's limits.
        if (Date.now() - classification.classifiedAt > CLASSIFICATION_FRESHNESS_MS) {
          classification = await provider.classifyConfirmedDeposit(deposit);
          if (!current() || !addsByItself(walletId, deposit)) return;
        }
        if (['needs_approval', 'too_small'].includes(classification.category)) {
          this.entries[key] = { walletId, phase: 'manual', retryAt: Date.now() + BITCOIN_DEPOSIT_POLL_MS };
          return;
        }
        if (classification.category !== 'eligible' || !classification.quote
          || !Number.isFinite(classification.classifiedAt)
          || Date.now() - classification.classifiedAt > CLASSIFICATION_FRESHNESS_MS) {
          throw new Error('Deposit fee quote unavailable');
        }
        if (wallet.isDepositClaimInFlight(deposit.txId, vout)) return;
        wallet.markDepositClaimInFlight(deposit.txId, vout);
        ownsClaim = true;
        this.entries[key] = { walletId, phase: 'claiming' };
        const result = await provider.claimDeposit(deposit.txId, classification.quote, vout);
        // Record the output durably even if the wallet was removed meanwhile,
        // so nothing resubmits it — but do not revive the removed wallet's UI.
        wallet.markDepositClaimed(deposit.txId, vout);
        if (!walletExists(wallet, walletId)) return;
        this.entries[key] = { walletId, phase: 'accepted' };
        track('bitcoin.deposit.claim_succeeded', {
          source: 'auto', processing: !!result?.processing,
          amount_sats: Number(result?.amount ?? classification.quote.creditAmountSats),
          fee_sats: classification.feeSats,
        });
        wallet.signalDepositsRefresh(walletId);
        // The owning wallet's balance and receipts catch up now, not on the
        // next page tick (lifecycle reconcile; absent in unit harnesses).
        wallet.onDepositClaimed?.(walletId, deposit);
      } catch (error) {
        if (current()) {
          this.entries[key] = { walletId, phase: 'retrying', retryAt: Date.now() + BITCOIN_DEPOSIT_POLL_MS };
          console.warn('Bitcoin deposit will retry automatically:', error?.message || error);
        }
      } finally {
        if (ownsClaim) wallet.clearDepositClaimInFlight(deposit.txId, vout);
        // A removal/preference change must not leave a permanent busy entry.
        if (['checking', 'claiming'].includes(this.entries[key]?.phase)) delete this.entries[key];
      }
    },

    /** Drop every entry of a removed wallet; in-flight work sees it gone. */
    forgetWallet(walletId) {
      for (const [key, entry] of Object.entries(this.entries)) {
        if (entry.walletId === walletId) delete this.entries[key];
      }
    },
  },
});
