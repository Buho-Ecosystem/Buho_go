<!--
  OnchainFeePanel
  The Spark L1 fee machinery, rendered inside PaymentConfirmSheet's
  `extras` slot so on-chain sends share the one confirm surface instead
  of a parallel sheet. Owns everything an on-chain send needs beyond the
  standard sheet:

    - balance row with "Use all": the amount that leaves nothing behind,
      taken from the wallet's own quotes (see useAll) and emitted as
      `use-max` for the parent to write into the sheet; without "Use all"
      when the request fixes the amount
    - debounced fee quote from the Spark SDK (`getWithdrawalFeeQuote`) —
      we don't second-guess it with third-party mempool data, because
      those are the numbers the SSP will actually charge when the
      withdrawal is submitted with the matching `feeQuoteId`
    - Economy / Standard / Priority speed cards built from the per-tier
      quote
    - explicit fee breakdown (send amount, service fee, Bitcoin
      network fee, total) and the balance-including-fee check

  Contract with the parent:
    - props: amountSats (live from the sheet's @amount-changed),
      address, availableBalance, amountFixed, disabled (while submitting)
    - @update:fee  the selected quote as a commit gate:
        { ready, speed, feeQuoteId, totalFeeSats, insufficient } —
        or null whenever no valid quote is selected. The parent feeds
        `ready && !insufficient` into the sheet's commitGate and passes
        speed/feeQuoteId/totalFeeSats to `withdrawToL1` on confirm.
    - @use-max     the amount "Use all" found: with its fee it comes to
                   the whole balance
-->
<template>
  <div class="onchain-panel">
    <!-- Balance row — always visible so the ceiling is in sight before
         the user types, mirroring the retired L1 sheet. -->
    <div class="balance-row">
      <span class="balance-label">
        {{ $t('Available') }} · {{ formatAmount(availableBalance) }}
      </span>
      <button
        v-if="!amountFixed"
        type="button"
        class="max-pill"
        :disabled="disabled || useAllBusy || availableBalance <= 0"
        :aria-busy="useAllBusy ? 'true' : undefined"
        @click="useAll"
      >
        {{ $t('Use all') }}
      </button>
    </div>
    <!-- Why "Use all" set no amount, in one plain line under its row. -->
    <div v-if="useAllNote" class="use-all-note" role="status">{{ useAllNote }}</div>

    <!-- Speed selection — appears once we have a fee quote. The three
         options come straight from the SDK's per-tier quote so users
         compare exactly what the SSP will charge for each. -->
    <section v-if="amountSats > 0 && feeQuote" class="speed-section">
      <div class="section-label">{{ $t('How fast?') }}</div>
      <div class="speed-grid">
        <button
          v-for="opt in speedOptions"
          :key="opt.id"
          type="button"
          class="speed-card"
          :class="{
            'speed-card--selected': selectedSpeed === opt.id,
            'speed-card--recommended': opt.id === 'medium',
            'speed-card--unavailable': opt.unavailable
          }"
          :disabled="disabled || opt.unavailable"
          @click="selectedSpeed = opt.id"
        >
          <div v-if="opt.id === 'medium'" class="speed-recommended">{{ $t('Recommended') }}</div>
          <div class="speed-icon">
            <Icon :icon="opt.icon" width="22" height="22" />
          </div>
          <div class="speed-name">{{ opt.label }}</div>
          <div class="speed-fee">{{ opt.feeText }}</div>
        </button>
      </div>
    </section>

    <!-- Fee-quote loading indicator -->
    <div v-else-if="(amountSats > 0 && isLoadingFeeQuote) || useAllBusy" class="fee-loading">
      <q-spinner-dots size="22px" />
      <span>{{ $t('Calculating the fee…') }}</span>
    </div>

    <!-- Summary panel — explicit breakdown so users know what each
         slice of the total covers before they commit. -->
    <section v-if="amountSats > 0 && feeQuote && selectedFee" class="summary">
      <div class="summary-row">
        <span>{{ $t('You send') }}</span>
        <span class="summary-value">{{ formatAmount(amountSats) }}</span>
      </div>
      <div class="summary-row summary-row--muted">
        <span>{{ $t('Service fee') }}</span>
        <span class="summary-value">{{ formatAmount(selectedFee.serviceFee) }}</span>
      </div>
      <div class="summary-row summary-row--muted">
        <span>{{ $t('Bitcoin network fee') }}</span>
        <span class="summary-value">{{ formatAmount(selectedFee.networkFee) }}</span>
      </div>
      <div class="summary-divider"></div>
      <div class="summary-row summary-row--total">
        <span>{{ $t('Total from wallet') }}</span>
        <span class="summary-value summary-value--total">{{ formatAmount(totalAmount) }}</span>
      </div>
    </section>

    <!-- Insufficient-balance warning — same vocabulary as the sheet's
         wallet-hint so the UI stays unified. -->
    <div v-if="insufficientBalance && amountSats > 0" class="balance-warning">
      <Icon icon="tabler:alert-triangle" width="14" height="14" />
      <span>{{ amountFixed ? $t('The amount plus fees exceeds your balance.') : $t('Total exceeds your balance, try a smaller amount') }}</span>
    </div>
  </div>
</template>

<script>
import { useWalletStore } from '../stores/wallet';
import { formatAmount as formatAmountUtil } from '../utils/amountFormatting';
import { describeL1WithdrawError } from '../utils/l1WithdrawErrors';
import { speedsLeavingEnough } from '../utils/bitcoinDust.js';

export default {
  name: 'OnchainFeePanel',

  props: {
    /** Live amount from the confirm sheet (its @amount-changed emit). */
    amountSats: { type: Number, default: 0 },
    /** Bare on-chain destination (BIP21 already unwrapped upstream). */
    address: { type: String, required: true },
    availableBalance: { type: Number, default: 0 },
    /** The least this address can be sent (utils/bitcoinDust); 0 when not known. */
    dustLimitSats: { type: Number, default: 0 },
    /** The request fixes the amount (bitcoin:…?amount=), so there is nothing for "Use all" to set. */
    amountFixed: { type: Boolean, default: false },
    /**
     * The Spark wallet that pays ("Pay with"); the quote is requested from
     * and priced for that wallet. null = the active wallet, as ever.
     */
    walletId: { type: String, default: null },
    /** True while the parent is submitting — freezes the controls. */
    disabled: { type: Boolean, default: false },
  },

  emits: ['update:fee', 'use-max'],

  setup() {
    const walletStore = useWalletStore();
    return { walletStore };
  },

  data() {
    return {
      feeQuote: null,
      isLoadingFeeQuote: false,
      selectedSpeed: 'medium',
      feeQuoteDebounceTimer: null,
      feeQuoteRun: 0,
      feeQuoteDisposed: false,
      // "Use all": at work, the quote it confirmed (waiting for the sheet
      // to take the amount), and the line saying why it set none.
      useAllBusy: false,
      useAllRun: 0,
      useAllQuote: null,
      useAllNote: '',
      // The amount "Use all" last set, while it is still the one on the sheet.
      useAllAmount: null,
    };
  },

  computed: {
    /** The amount on the sheet is the one "Use all" set: everything is being sent. */
    sendingAll() {
      return this.useAllAmount !== null && this.amountSats === this.useAllAmount;
    },

    selectedFee() {
      if (!this.feeQuote || !this.selectedSpeed) return null;
      return this.feeQuote[this.selectedSpeed];
    },

    totalAmount() {
      if (!this.selectedFee) return this.amountSats;
      return this.amountSats + this.selectedFee.totalFee;
    },

    insufficientBalance() {
      return this.totalAmount > this.availableBalance;
    },

    /**
     * Speed-card view models. Building these in computed-land keeps the
     * template free of conditional formatting and lets the cards render
     * through a single `v-for`. Fee numbers come straight from the SDK
     * quote — no third-party derivation. The quote gives no time for a
     * speed, so a card names its speed and states none.
     */
    speedOptions() {
      if (!this.feeQuote) return [];
      const fmt = (sats) => this.formatAmount(sats);
      // With everything being sent the fee comes out of it: a speed whose
      // fee would leave the address less than it can be sent cannot be
      // picked (utils/bitcoinDust). A typed amount pays its fee on top, so
      // every speed stays open to it.
      const open = this.sendingAll ? speedsLeavingEnough(this.availableBalance, this.feeQuote, this.dustLimitSats) : null;
      const unavailable = (id) => !!open && !open.includes(id);
      // Icon vocabulary mirrors the auto-withdraw fee picker in Settings
      // so the same three speeds read identically across the app.
      return [
        {
          id: 'slow',
          icon: 'tabler:leaf',
          label: this.$t('Economy'),
          feeText: fmt(this.feeQuote.slow.totalFee),
          unavailable: unavailable('slow')
        },
        {
          id: 'medium',
          icon: 'tabler:scale',
          label: this.$t('Standard'),
          feeText: fmt(this.feeQuote.medium.totalFee),
          unavailable: unavailable('medium')
        },
        {
          id: 'fast',
          icon: 'tabler:rocket',
          label: this.$t('Priority'),
          feeText: fmt(this.feeQuote.fast.totalFee),
          unavailable: unavailable('fast')
        }
      ];
    }
  },

  watch: {
    /**
     * Debounced quote-per-amount. Any amount edit invalidates the current
     * quote immediately (the gate goes null → the sheet's commit control
     * disables), then a fresh quote is fetched once typing settles.
     */
    amountSats: {
      handler() { this.refreshFeeQuote(true); },
      immediate: true,
      flush: 'sync',
    },

    selectedSpeed() {
      // What "Use all" said was about the speed chosen then.
      this.useAllNote = '';
      this.emitFeeGate();
      // Another speed costs another fee: the amount that was "all" is not
      // any more, so it is found again for this speed.
      if (this.useAllAmount !== null && this.amountSats === this.useAllAmount) this.useAll();
    },

    // A quote belongs to the wallet it was requested from. Another paying
    // wallet invalidates it at once (the gate closes) and asks again.
    walletId: {
      handler() { this.refreshFeeQuote(false); },
      flush: 'sync',
    },
    address: {
      handler() { this.refreshFeeQuote(false); },
      flush: 'sync',
    },

    // Balance changes (mid-typing refresh) can flip sufficiency.
    insufficientBalance() {
      this.emitFeeGate();
    }
  },

  beforeUnmount() {
    this.feeQuoteDisposed = true;
    this.feeQuoteRun += 1;
    if (this.feeQuoteDebounceTimer) clearTimeout(this.feeQuoteDebounceTimer);
  },

  methods: {
    refreshFeeQuote(debounce) {
      this.feeQuoteRun += 1;
      if (this.feeQuoteDebounceTimer) clearTimeout(this.feeQuoteDebounceTimer);
      this.feeQuoteDebounceTimer = null;
      // The quote "Use all" confirmed stands when this very payment is now
      // the one on the sheet; for any other, "Use all" starts over.
      const kept = this.useAllQuote;
      this.useAllQuote = null;
      this.useAllRun += 1;
      this.useAllBusy = false;
      this.useAllNote = '';
      const confirmed = kept && kept.amountSats === this.amountSats && kept.walletId === this.walletId
        && kept.address === this.address && !this.feeQuoteDisposed;
      this.feeQuote = confirmed ? kept.quote : null;
      this.isLoadingFeeQuote = false;
      this.emitFeeGate();
      if (confirmed || this.feeQuoteDisposed || this.amountSats <= 0 || !this.address) return;
      if (debounce) this.feeQuoteDebounceTimer = setTimeout(() => this.fetchFeeQuote(), 500);
      else void this.fetchFeeQuote();
    },

    /**
     * "Use all": the amount that, with its fee, comes to the whole balance.
     * A fee belongs to a quote and a quote to an amount, so nothing is
     * assumed. The wallet first quotes a send of everything it holds: the
     * fee of the chosen speed, taken from the balance, is what that leaves
     * to send. That amount is then quoted as any typed amount is, and it is
     * offered only when this second quote comes to exactly the balance. The
     * second quote then stands as the one on the panel (refreshFeeQuote).
     */
    async useAll() {
      const run = ++this.useAllRun;
      const { walletId, address, availableBalance: balance, selectedSpeed: speed } = this;
      const current = () => !this.feeQuoteDisposed && run === this.useAllRun && walletId === this.walletId
        && address === this.address && balance === this.availableBalance && speed === this.selectedSpeed;
      this.useAllBusy = true;
      this.useAllNote = '';
      this.useAllAmount = null;
      try {
        const provider = await this.walletStore.ensureSparkConnected(walletId);
        if (!current()) return;
        if (!provider?.getWithdrawalFeeQuote) throw new Error('Withdrawal not supported');
        const everything = await provider.getWithdrawalFeeQuote(balance, address, { wholeBalance: true });
        if (!current()) return;
        // The speed chosen may cost so much that less is left than the
        // address can be sent. Then the fastest speed that still leaves
        // enough is taken instead; with none, the fee takes everything.
        const enough = speedsLeavingEnough(balance, everything, this.dustLimitSats);
        if (!enough.length) {
          this.useAllNote = this.$t('Your balance does not cover the fee.');
          return;
        }
        if (!enough.includes(speed)) {
          this.selectedSpeed = enough[0];
          return this.useAll();
        }
        const amountSats = balance - everything[speed].totalFee;
        const quote = await provider.getWithdrawalFeeQuote(amountSats, address);
        if (!current()) return;
        // "All" is said only of figures the wallet stands by: two quotes that
        // come to exactly the balance, neither of them an estimate.
        if (everything.isEstimate || quote.isEstimate || amountSats + quote[speed].totalFee !== balance) {
          this.useAllNote = this.$t('The amount for your whole balance could not be confirmed. Try again, or enter an amount.');
          return;
        }
        this.useAllQuote = { amountSats, walletId, address, quote };
        this.useAllAmount = amountSats;
        this.$emit('use-max', amountSats);
        // The amount already on the sheet: no change will come to take the quote.
        if (this.amountSats === amountSats) this.refreshFeeQuote(false);
      } catch (error) {
        if (!current()) return;
        console.error('Failed to quote the whole balance:', error);
        this.reportQuoteError(error);
      } finally {
        if (run === this.useAllRun) this.useAllBusy = false;
      }
      // The balance or the speed moved while the wallet was asked, and nobody
      // asked again since: the answer was for what is no longer there, so it
      // is asked for what is. Otherwise the tap would end in nothing.
      if (run === this.useAllRun && !this.feeQuoteDisposed && walletId === this.walletId && address === this.address
        && (balance !== this.availableBalance || speed !== this.selectedSpeed) && this.useAllAmount === null && !this.useAllNote) {
        return this.useAll();
      }
    },

    emitFeeGate() {
      if (!this.selectedFee) {
        this.$emit('update:fee', null);
        return;
      }
      this.$emit('update:fee', {
        ready: true,
        speed: this.selectedSpeed,
        feeQuoteId: this.selectedFee.feeQuoteId,
        totalFeeSats: this.selectedFee.totalFee,
        insufficient: this.insufficientBalance,
      });
    },

    async fetchFeeQuote() {
      if (this.feeQuoteDisposed || this.amountSats <= 0 || !this.address) return;

      // The request this answer belongs to. A quote for another wallet or
      // amount (the user moved on while it was in flight) must never gate -
      // or price - the payment now on screen.
      const run = ++this.feeQuoteRun;
      const { walletId, amountSats, address } = this;
      const current = () => !this.feeQuoteDisposed && run === this.feeQuoteRun
        && walletId === this.walletId && amountSats === this.amountSats && address === this.address;
      this.isLoadingFeeQuote = true;
      try {
        const provider = await this.walletStore.ensureSparkConnected(walletId);
        if (!current()) return;
        if (!provider?.getWithdrawalFeeQuote) {
          throw new Error('Withdrawal not supported');
        }
        const quote = await provider.getWithdrawalFeeQuote(amountSats, address);
        if (!current()) return;
        this.feeQuote = quote;
        this.emitFeeGate();
      } catch (error) {
        if (!current()) return;
        console.error('Failed to fetch fee quote:', error);
        this.reportQuoteError(error);
        this.feeQuote = null;
        this.emitFeeGate();
      } finally {
        if (current()) this.isLoadingFeeQuote = false;
      }
    },

    /** A quote the wallet could not give, in the app's usual error dialog. */
    reportQuoteError(error) {
      // The shared translator's titles ("Amount too small", "Connection
      // problem", "Wallet locked") are more accurate than the generic
      // "Bitcoin transaction failed" for these precondition errors,
      // so pass them through. Same modal shell as everywhere else.
      const msg = describeL1WithdrawError(error, this.$t.bind(this));
      this.walletStore.showPaymentError(error, {
        context: 'l1',
        route: 'L1 withdrawal fee quote',
        title: msg.title,
        reason: msg.description,
        t: this.$t.bind(this),
      });
    },

    formatAmount(sats) {
      if (!sats && sats !== 0) return formatAmountUtil(0, this.walletStore.useBip177Format);
      return formatAmountUtil(sats, this.walletStore.useBip177Format);
    }
  }
};
</script>

<style scoped>
/* Sits inside PaymentConfirmSheet's .stage (which owns outer padding),
   so the panel only manages its own internal rhythm. */
.onchain-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ─── Balance row ─── */
.balance-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  justify-content: center;
}

.balance-label {
  font-size: 12px;
  color: var(--text-muted);
  letter-spacing: 0.01em;
}

.max-pill {
  border: none;
  background: var(--brand-accent-soft);
  color: var(--brand-accent);
  border-radius: var(--radius-pill);
  padding: 4px 12px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
  transition: filter 0.15s ease, transform 0.08s ease;
}
.max-pill:hover:not(:disabled) { filter: brightness(1.05); }
.max-pill:active:not(:disabled) { transform: scale(0.96); }
.max-pill:disabled { opacity: 0.4; cursor: not-allowed; }

/* One quiet line under the balance row. */
.use-all-note {
  margin-top: -6px;
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
  color: var(--text-secondary);
}

/* ─── Speed selection ─── */
.section-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 8px;
}

.speed-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.speed-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 14px 10px 12px;
  background: var(--bg-input);
  border: 1px solid var(--border-card);
  border-radius: var(--radius-lg);
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    transform 0.08s ease;
  font-family: inherit;
}

.speed-card:active:not(:disabled) { transform: scale(0.98); }
.speed-card:disabled { opacity: 0.6; cursor: not-allowed; }
/* A speed whose fee would leave the address too little: plainly not on offer. */
.speed-card--unavailable:disabled { opacity: 0.32; }

.speed-card--selected {
  border-color: var(--brand-accent);
  background: var(--brand-accent-soft);
  box-shadow: inset 0 0 0 1px var(--brand-accent);
}

.speed-recommended {
  position: absolute;
  top: -8px;
  right: 10px;
  background: var(--brand-accent);
  color: #fff;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 2px 8px;
  border-radius: 999px;
}

/* Icon tile picks up the muted secondary tone for unselected cards and
   flips to brand-accent on the selected one. Driven entirely off CSS
   variables so light/dark mode follow the same rule. */
.speed-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-bottom: 2px;
  color: var(--text-secondary);
  transition: color 0.15s ease;
}
.speed-card--selected .speed-icon { color: var(--brand-accent); }
.speed-name { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.speed-fee {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  margin-top: 2px;
}

.speed-card--selected .speed-fee { color: var(--brand-accent); }

/* ─── Fee loading ─── */
.fee-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-muted);
  font-size: 13px;
}

/* ─── Summary ─── */
.summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  background: var(--bg-input);
  border-radius: var(--radius-lg);
}

.summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: var(--text-primary);
}

.summary-row--muted {
  color: var(--text-secondary);
  font-size: 12.5px;
}

.summary-value {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.summary-value--total {
  font-size: 15px;
  color: var(--text-primary);
}

.summary-divider {
  height: 1px;
  background: var(--border-card);
  margin: 4px 0;
}

.summary-row--total {
  font-size: 14px;
  font-weight: 600;
  margin-top: 2px;
}

/* ─── Insufficient balance ─── */
.balance-warning {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  line-height: 1.4;
  background: rgba(239, 68, 68, 0.10);
  color: #DC2626;
  box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.22);
}
.body--dark .balance-warning {
  background: rgba(239, 68, 68, 0.14);
  color: #FCA5A5;
  box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.32);
}

@media (max-width: 480px) {
  .speed-card { padding: 12px 8px 10px; }
  .speed-icon { width: 26px; height: 26px; }
}
</style>
