/**
 * BreezSparkWalletProvider - Spark wallets on the Breez SDK
 *
 * The app's Spark implementation, on @breeztech/breez-sdk-spark. Every
 * consumer — Wallet.vue orchestration, receive/kiosk monitors, deposit
 * classifier UI, batch send, auto-withdraw, tax report — talks to the
 * WalletProvider contract this class implements: integer-sat numbers,
 * the completed/pending/failed status vocabulary, and stable user-facing
 * error strings.
 *
 * Key derivation follows the Spark purpose path (m/8797555'/{account}'),
 * so wallets created under the previously integrated direct Spark SDK
 * resolve to the identical identity, funds, and on-network history.
 * initializeWithMnemonic() asserts that at runtime against the wallet's
 * stored spark address and refuses to connect on any mismatch.
 *
 * Implementation notes (full rationale: Plans WIP/breez-spark-migration.md):
 *  - Breez `PaymentDetails` is a flattened tagged union — every read goes
 *    through a discriminant switch on `details.type`, never property access
 *    on a variant name.
 *  - Amounts: Breez reports amount and fees separately; BuhoGO's normalizer
 *    expects fee-inclusive gross rows, so the mapper re-adds the fee.
 *  - No SDK-side auto-claiming (config bounds it to 0): the app's deposit
 *    classifier remains the only claimer.
 *  - Invoice ids are BOLT11 payment hashes (Breez has no receive-request
 *    UUID); status lookups scan listPayments for the hash.
 *  - The instance registry, event fan-out, and churn-surviving caches live
 *    in services/breezSdk.js.
 */

import { WalletProvider } from './WalletProvider.js';
import { AUTO_CLAIM_THRESHOLDS } from '../stores/bitcoinPreferences.js';
import { Invoice } from '@getalby/lightning-tools';
import { fetchAddressPayRequest, lightningAddressUrl, requestPayInvoice } from '../utils/lnurlPay.js';
import { fiatRatesService } from '../utils/fiatRates.js';
import { isBitcoinAddress, payableSilentPaymentAddress } from '../utils/addressUtils.js';
import { invoiceSats } from '../utils/lightningInvoice.js';
import { decodeSparkDestination, identityPublicKeyFromSparkAddress } from '../utils/sparkPayment.js';
import { registerRandomLightningAddress } from '../utils/lightningAddressNames.js';
import * as breezSdk from '../services/breezSdk.js';
import {
  BREEZ_PAYMENT_STATUS as PAYMENT_STATUS,
  detailsArm,
  paymentHashOf,
  bolt11ReceiveMethod,
  preimageOf,
  mapBreezPaymentsToTxList,
  mapWithdrawFeeQuoteToTiers,
  pickBolt11Route,
  claimErrorKind,
  depositFeeLimit,
  classifyFromMatureQuote,
  withdrawalStatusFromPayment,
  claimDepositOutcome,
  deferredClaimError,
  sdkDepositClaimed,
  mergePendingDeposits,
  waitQuoteFromMature,
} from '../utils/breezPayments.js';
import { exitBuildFrom, exitQuoteFrom, movedFundsQuoteFrom, movedLeafIds, ownExitLeafIds } from '../utils/breezExit.js';
import { reportSparkAttempt } from '../services/sparkReachabilityCheck.js';
import { classifyTransportFailure } from '../utils/userErrors.js';
import { FEE_RESERVE_MIN_SATS, unquotedFeeLimitSats } from '../utils/payingWallets.js';
import { readInvoice } from '../utils/nwcWallet.js';
import { assertMaySend } from '../utils/sendingHold.js';
import { PAYMENT_BALANCE_NOT_READY, PAYMENT_COMPLETION_TIMEOUT_MS, PAYMENT_FAILED, assertOnline, beforePaymentLeaves, isUnconfirmedPayment, unconfirmedPayment, withinPaymentDeadline } from '../utils/paymentOutcome.js';

/**
 * One fresh synchronization per SDK instance at a time. Keyed by the SDK
 * object, so a rebuilt instance never joins (or inherits) the old one's work.
 * Value: { promise, startedAt }.
 */
const freshSyncs = new WeakMap();
/** walletId -> ms of the last completed network synchronization (survives provider churn). */
const lastNetworkSync = new Map();

export const FRESH_SYNC_TIMEOUT_MS = 20000;

/** SDK events after which a saved exit kit may be out of date. */
const EXIT_DATA_EVENTS = new Set(['unilateralExitStateChanged', 'recoverableFunds', 'paymentSucceeded', 'claimedDeposits']);

/**
 * The destination the SDK actually prepared, not merely the input: callers
 * that showed the person a recipient compare it before the send.
 */
function preparedRouteOf(method, input, useSpark = false) {
  const value = method?.type === 'bolt11Invoice' ? method.invoiceDetails?.invoice?.bolt11
    : method?.type === 'sparkAddress' ? method.address
      : method?.type === 'sparkInvoice' ? method.sparkInvoiceDetails?.invoice : null;
  const exposed = typeof value === 'string' && !!value;
  return {
    kind: useSpark ? 'optimizedSpark' : !exposed ? 'unknown'
      : method.type === 'bolt11Invoice' ? 'lightning' : method.type,
    value: exposed ? value : input,
  };
}

// Breez returns the parsed Spark invoice and the final amount separately, both
// amounts as bigint; an invoice that names none has no amount of its own.
// This wallet only reviews sats. A token amount must never be treated as sats,
// even if the request text happens to match a verified merchant.
function assertSparkInvoicePreparation(prep, invoice, expectedSats) {
  const method = prep?.paymentMethod;
  const details = method?.sparkInvoiceDetails;
  const amount = prep?.amount;
  const matches = method?.type === 'sparkInvoice'
    && typeof details?.invoice === 'string' && details.invoice.toLowerCase() === invoice.toLowerCase()
    && !prep.tokenIdentifier && !method.tokenIdentifier && !details.tokenIdentifier && !prep.conversionEstimate
    && method.fee === 0n
    && Number.isSafeInteger(expectedSats) && expectedSats > 0
    && amount === BigInt(expectedSats)
    && (details.amount == null || details.amount === 0n || details.amount === BigInt(expectedSats));
  if (!matches) {
    throw Object.assign(new Error('Review the payment request again'), {
      code: 'PAYMENT_REVIEW_REQUIRED', reason: 'spark_request',
    });
  }
}

/** A deposit worth no more than claiming it costs. It stays claimable once fees fall. */
const tooSmallToClaim = (cause) => Object.assign(
  new Error('Deposit too small to claim: the fee would exceed the amount.'),
  { kind: 'depositTooSmall', cause },
);

/** The SDK's word that Spark could not be reached: it says nothing about a payment. */
const isUnreachableSpark = (error) => error?.kind === 'networkError';

/**
 * True when the SDK stopped a send before anything left the wallet: it
 * holds too little for it, or it will not take the input. Every other
 * error from a send says nothing about the payment (a dropped connection,
 * a service error after the request went out), so it is never a failure.
 */
export function sparkRefusedPayment(error) {
  if (isUnreachableSpark(error)) return false;
  const message = String(error?.message || error || '');
  return /\binsufficient funds\b/i.test(message) || /\binvalid (input|uuid)\b/i.test(message);
}

/**
 * The same for a send to a Bitcoin address, where the service also turns a
 * request down over the wallet's balance or a fee quote it no longer
 * honours. Nothing was taken on in either case.
 */
function sparkRefusedWithdrawal(error) {
  if (isUnreachableSpark(error)) return false;
  const message = String(error?.message || error || '').toLowerCase();
  return sparkRefusedPayment(error) || message.includes('insufficient') || message.includes('balance') || message.includes('quote');
}

/**
 * True when Spark could not put the amount together. It pays with whole
 * pieces of the balance and exchanges them in the background for sizes that
 * fit. An exchange cut short, as when the app is closed right after a
 * payment, keeps its pieces for up to five minutes. The SDK chooses the
 * pieces before it sends, so the payment has not left.
 */
const isBalanceNotReady = (error) => /\bfailed to select leaves\b/i.test(String(error?.message || error || ''));

const balanceNotReady = (cause) => Object.assign(
  new Error(String(cause?.message || cause)),
  { code: PAYMENT_BALANCE_NOT_READY, neverSent: true, cause },
);

/** A new key for one payment, where the platform can make one. */
function newIdempotencyKey() {
  return (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : undefined;
}

function syncError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const BITCOIN_L1 = {
  REQUIRED_CONFIRMATIONS: 3,
  DEFAULT_MEMPOOL_API: 'https://mempool.space/api'
};

export class BreezSparkWalletProvider extends WalletProvider {
  constructor(walletId, walletData) {
    super(walletId, walletData);

    this.sdk = walletData?._testSdk || null;
    this.mnemonic = null;
    this.sparkAddress = null;
    this.network = walletData.network || 'MAINNET';
    this.accountNumber = walletData.accountNumber ?? (this.network === 'MAINNET' ? 1 : 0);

    this.isSyncing = false;
    this.syncReason = null;

    this._identityPubkey = null;
    this._lightningAddress = null;
    this._hasLightningAddressSnapshot = false;
    this._cachedL1Address = null;
    this._eventUnsubscribers = new Set();
    // invoice -> { prepareResponse, at } (fee estimate reused by the send)
    this._preparedSends = new Map();
  }

  setSyncing(syncing, reason = null) {
    this.isSyncing = syncing;
    this.syncReason = reason;
  }

  getType() {
    return 'spark';
  }

  isSpark() {
    return true;
  }

  static calculateRecommendedFee(amountSats) {
    return Math.max(5, Math.ceil(amountSats * 0.0017));
  }

  static _utf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    return unescape(encodeURIComponent(str)).length;
  }

  static _truncateMemoToBytes(str, maxBytes = 120) {
    if (!str) return str;
    if (typeof TextEncoder !== 'undefined') {
      const encoder = new TextEncoder();
      if (encoder.encode(str).length <= maxBytes) return str;
      let lo = 0, hi = str.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (encoder.encode(str.slice(0, mid)).length <= maxBytes) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return str.slice(0, lo);
    }
    while (unescape(encodeURIComponent(str)).length > maxBytes) {
      str = str.slice(0, -1);
    }
    return str;
  }

  static isTransientTransportError(err) {
    if (isUnreachableSpark(err)) return true;
    const msg = String(err?.message || err || '');
    return /Transport error|Load failed|Failed to fetch|NetworkError|fetch failed|ECONNRESET|ETIMEDOUT/i.test(msg);
  }

  async _withTransportRetry(operation, { attempts = 3, baseDelayMs = 300 } = {}) {
    let lastError;
    for (let i = 0; i < attempts; i++) {
      try {
        return await operation();
      } catch (err) {
        lastError = err;
        const isLast = i === attempts - 1;
        if (isLast || !BreezSparkWalletProvider.isTransientTransportError(err)) {
          throw err;
        }
        const delay = baseDelayMs * Math.pow(3, i);
        console.warn(`Breez transport error (attempt ${i + 1}/${attempts}), retrying in ${delay}ms:`, err.message);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
    throw lastError;
  }

  static decodeInvoiceAmount(invoice) {
    try {
      const cleanInvoice = invoice.replace(/^lightning:/i, '');
      // The whole figure the review shows (utils/lightningInvoice.js).
      const amount = invoiceSats(new Invoice({ pr: cleanInvoice }));
      return {
        amount: amount > 0 ? amount : null,
        isZeroAmount: amount === 0
      };
    } catch (error) {
      console.warn('Invoice decode failed, assuming fixed amount:', error.message);
      return { amount: null, isZeroAmount: false };
    }
  }

  // ==========================================
  // Connection lifecycle
  // ==========================================

  /**
   * Connect this wallet: resolves `true`, sets isConnected, caches the
   * spark address. The registry in breezSdk dedupes live instances per
   * wallet, so calling this repeatedly (startup, switch, poll, self-heal)
   * reuses one SDK.
   */
  async initializeWithMnemonic(mnemonic, { forceReinit = false } = {}) {
    try {
      if (!this.sdk || forceReinit) {
        const entry = await breezSdk.acquire(this.walletId, {
          mnemonic,
          accountNumber: this.accountNumber,
          network: this.network,
          forceReinit,
        });
        this.sdk = entry.sdk;
      }
      // Deliberately NOT retained: every reconnect path re-decrypts the
      // phrase, and provider objects can be replaced without disconnect -
      // holding the plaintext here would only widen its lifetime.
      this.mnemonic = null;

      const info = await this.sdk.getInfo({});
      this._identityPubkey = info?.identityPubkey || null;

      await this._assertSameIdentity();

      this.sparkAddress = await this._resolveSparkAddress();
      this.isConnected = true;
      this.connectionError = null;

      // Best-effort nicety, never a connect gate. The Lightning-address
      // cache fills through the store's ensureLightningAddress step after
      // the connect completes.
      this._armPrivacyMode();

      return true;
    } catch (error) {
      this.isConnected = false;
      this.setError(error);
      throw error;
    }
  }

  /**
   * Every connect must land on the wallet this entry has always been. The
   * spark address recorded at the wallet's first connect is the reference;
   * if the SDK now derives a different identity (account-number mixup,
   * corrupted stored state), showing it would present a stranger's wallet —
   * refuse the connection instead.
   */
  async _assertSameIdentity() {
    const expected = this.walletData?.metadata?.sparkAddress
      || this.walletData?.expectedSparkAddress
      || null;
    if (!expected || !this._identityPubkey) return;

    let expectedPubkey = null;
    try {
      expectedPubkey = identityPublicKeyFromSparkAddress(expected);
    } catch (e) {
      return; // Unparseable stored address — nothing to assert against.
    }
    if (!expectedPubkey) return;

    const got = String(this._identityPubkey).toLowerCase();
    if (String(expectedPubkey).toLowerCase() !== got) {
      await breezSdk.release(this.walletId);
      this.sdk = null;
      const err = new Error(
        'This connection derived a different wallet identity than expected. Please restart the app; if this persists, restore from your recovery phrase.'
      );
      err.code = 'BREEZ_IDENTITY_MISMATCH';
      throw err;
    }
  }

  async _resolveSparkAddress() {
    const response = await this.sdk.receivePayment({
      paymentMethod: { type: 'sparkAddress' }
    });
    return response?.paymentRequest || null;
  }

  _armPrivacyMode() {
    try {
      this.sdk.updateUserSettings({ sparkPrivateModeEnabled: true }).catch((e) => {
        console.warn('Could not enable Spark privacy mode:', e?.message || e);
      });
    } catch (e) {
      console.warn('Could not enable Spark privacy mode:', e?.message || e);
    }
  }

  /**
   * Make sure this wallet holds a Lightning address, assigning one when
   * needed. The rule is that every Spark wallet on this engine has one.
   *
   * Resolution order:
   *   1. The server already has an address for this identity — keep it.
   *      (Registrations are server-side per pubkey, so restored wallets
   *      find their old address here and nothing is overwritten.)
   *   2. The server confirms NONE, but this wallet is on record as having
   *      held one (`previousAddress`) — re-register that exact username.
   *      The server reserves a released name for the pubkey that released
   *      it, so asking for it back restores the wallet precisely; if the
   *      name has since moved on, the request is refused and a fresh name
   *      is minted, which is the right answer in that case.
   *   3. Mint a random {adjective}{animal}{digits} name, retrying on
   *      collision.
   *
   * Throws when the server LOOKUP fails: registering blind could orphan an
   * address that actually exists. Callers retry on the next connect.
   *
   * @param {Object} [options]
   * @param {string|null} [options.previousAddress] - last address this
   *   wallet is known to have held (user@domain or bare username)
   * @returns {Promise<string>} the wallet's address (kept, reclaimed, or new)
   */
  async ensureLightningAddress({ previousAddress = null, beforeRegister = async () => {} } = {}) {
    this._ensureConnected();
    if (this._hasLightningAddressSnapshot) {
      if (this._lightningAddress) return this._lightningAddress;
      return registerRandomLightningAddress(this, { beforeRegister });
    }

    let info;
    try {
      info = await this.sdk.getLightningAddress();
    } catch (error) {
      throw new Error('Lightning address lookup failed, skipped auto-registration');
    }
    if (info?.lightningAddress) {
      this._lightningAddress = info.lightningAddress;
      return info.lightningAddress;
    }

    const previousUsername = previousAddress
      ? String(previousAddress).trim().split('@')[0]
      : '';
    if (previousUsername) {
      // Only a confirmed collision justifies abandoning the remembered name.
      // Network errors and rate limits must not consume another reservation.
      if (await this.checkLightningAddressAvailable(previousUsername)) {
        await beforeRegister(previousUsername);
        const reclaimed = await this.registerLightningAddress(previousUsername);
        if (reclaimed?.lightningAddress) {
          this._lightningAddress = reclaimed.lightningAddress;
          return reclaimed.lightningAddress;
        }
      }
    }

    return registerRandomLightningAddress(this, { beforeRegister });
  }

  async connect() {
    if (!this.sdk) {
      throw new Error(
        'Spark wallet requires mnemonic to connect. Use initializeWithMnemonic()'
      );
    }
  }

  async disconnect() {
    for (const unsub of this._eventUnsubscribers) {
      try { unsub(); } catch (e) { /* ignore */ }
    }
    this._eventUnsubscribers.clear();
    this._preparedSends.clear();

    await breezSdk.release(this.walletId);

    this.sdk = null;
    this.mnemonic = null;
    this.sparkAddress = null;
    this._identityPubkey = null;
    this._lightningAddress = null;
    this._cachedL1Address = null;
    this.isConnected = false;
    this._hasLightningAddressSnapshot = false;
  }

  enablePrivacyMode() {
    if (this.sdk) this._armPrivacyMode();
  }

  _ensureConnected() {
    if (!this.sdk || !this.isConnected) {
      throw new Error('Spark wallet is not connected');
    }
  }

  // ==========================================
  // Balance + info
  // ==========================================

  /**
   * Balance after a real network synchronization (syncWallet), bounded.
   *
   * The result says what it is: `fresh: true` only when this call's sync
   * completed. When the sync fails or times out the last local figure is
   * returned labelled `fresh: false` with `syncError`, so display callers
   * keep a value while recovery sees the failure. Money decisions pass
   * `requireFresh: true` and get the failure thrown instead of a stale
   * number they might act on.
   *
   * @param {{ requireFresh?: boolean, timeoutMs?: number }} [options]
   * @returns {Promise<{ balance:number, pending:number, tokenBalances:Array,
   *   fresh:boolean, source:'sync'|'cache', syncedAt:number|null, syncError?:string }>}
   */
  async getBalance({ requireFresh = false, timeoutMs = FRESH_SYNC_TIMEOUT_MS } = {}) {
    this._ensureConnected();

    let sync = null;
    let failure = null;
    try {
      sync = await this.syncNow({ timeoutMs });
    } catch (error) {
      failure = error;
      // A failed or unverified sync is not a lost connection: no setError()
      // here, which would flip isConnected and force a needless reconnect.
      // Recovery decisions belong to the lifecycle (services/sparkLifecycle).
      if (requireFresh || error?.code === 'BREEZ_SYNC_OBSOLETE') throw error;
    }

    try {
      const info = await this.sdk.getInfo({});
      const result = {
        balance: Number(info?.balanceSats ?? 0),
        // Pending incoming Spark transfers have no separate figure here —
        // the SDK claims them automatically; deposits surface through the
        // dedicated deposit flow, not here.
        pending: 0,
        tokenBalances: [],
        fresh: !!sync,
        source: sync ? 'sync' : 'cache',
        syncedAt: sync?.syncedAt ?? this.lastSyncedAt(),
      };
      if (failure) result.syncError = failure.message || String(failure);
      return result;
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  /**
   * Local (unsynced) balance read — display use only; spend/max logic must
   * read getBalance({ requireFresh: true }). Never counts as network health.
   */
  async getCachedBalance() {
    this._ensureConnected();

    try {
      const info = await this.sdk.getInfo({});
      return {
        balance: Number(info?.balanceSats ?? 0),
        pending: 0,
        tokenBalances: [],
        fresh: false,
        source: 'cache',
        syncedAt: this.lastSyncedAt(),
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  /**
   * Request a real network synchronization (SDK `syncWallet`) and wait for
   * it, bounded by `timeoutMs`.
   *
   * - Concurrent callers on the same SDK instance share one sync.
   * - A sync that outlives its instance (rebuild, removal) rejects with
   *   BREEZ_SYNC_OBSOLETE instead of reporting success for the new one.
   * - Each attempt reports one outcome to the Spark reachability check
   *   (#381), once, when it settles: Spark answered, or it did not. A
   *   failure alone never marks Spark as down; the check then proves the
   *   internet works and the operators fail before it does. Callers that
   *   time out only ask for that check. A local cache read reports nothing.
   *
   * @returns {Promise<{ syncedAt:number, durationMs:number }>}
   */
  async syncNow({ timeoutMs = FRESH_SYNC_TIMEOUT_MS } = {}) {
    this._ensureConnected();
    const sdk = this.sdk;
    const walletId = this.walletId;

    let shared = freshSyncs.get(sdk);
    // A sync stuck far past every caller's patience is abandoned, so one
    // hung request cannot hold the wallet's freshness hostage forever.
    if (shared && Date.now() - shared.startedAt > Math.max(timeoutMs, FRESH_SYNC_TIMEOUT_MS) * 3) {
      freshSyncs.delete(sdk);
      shared = null;
    }
    if (!shared) {
      const startedAt = Date.now();
      // The SDK resolves syncWallet even when every request failed (measured
      // offline, 0.25 and 0.32), so success is decided by whether Spark
      // actually answered during the sync. Without an observer (unit tests
      // on a scripted SDK) the resolved sync is the only signal there is.
      const network = this._network();
      const before = network?.snapshot();
      const promise = Promise.resolve()
        .then(() => sdk.syncWallet({}))
        .then(() => {
          if (network && !network.answeredBetween(before, network.snapshot())) {
            throw syncError('Spark did not answer the sync', 'BREEZ_SYNC_UNVERIFIED');
          }
          const syncedAt = Date.now();
          return { syncedAt, durationMs: syncedAt - startedAt };
        });
      shared = { promise, startedAt };
      freshSyncs.set(sdk, shared);
      const entry = shared;
      // Freshness and reachability belong to the instance that synced; a
      // rebuilt or removed connection says nothing about Spark.
      const current = () => this.sdk === sdk || breezSdk.peek?.(walletId)?.sdk === sdk;
      promise
        .then(
          ({ syncedAt }) => {
            if (!current()) return;
            lastNetworkSync.set(walletId, syncedAt);
            reportSparkAttempt({ answered: true });
          },
          () => {
            if (!current()) return;
            const seen = network && before ? network.between(before, network.snapshot()) : null;
            // Any real answer means Spark is there, even if the sync failed.
            if (seen?.ok > 0) reportSparkAttempt({ answered: true });
            else reportSparkAttempt({ answered: false, errored: (seen?.serverErrors || 0) > 0 });
          },
        )
        .finally(() => {
          if (freshSyncs.get(sdk) === entry) freshSyncs.delete(sdk);
        });
    }

    let timer = null;
    try {
      const outcome = await Promise.race([
        shared.promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(syncError('breez sync timeout', 'BREEZ_SYNC_TIMEOUT')), timeoutMs);
        }),
      ]);
      if (this.sdk !== sdk) throw syncError('Spark sync finished for a replaced connection', 'BREEZ_SYNC_OBSOLETE');
      return outcome;
    } catch (error) {
      // A slow sync proves nothing either way: ask for a check, record nothing.
      if (error?.code === 'BREEZ_SYNC_TIMEOUT') reportSparkAttempt({ answered: false });
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** The Spark traffic observer (null under unit tests unless injected). */
  _network() {
    return this.walletData?._testNetwork ?? breezSdk.sparkNetwork?.() ?? null;
  }

  /** Last completed network sync for this wallet (ms), or null. */
  lastSyncedAt() {
    return lastNetworkSync.get(this.walletId) ?? null;
  }

  /**
   * Initial readiness only: resolves once the SDK finished its startup sync
   * (getInfo ensureSynced). It reads the local cache afterwards and is
   * therefore NOT evidence of fresh data or network health.
   */
  async whenInitiallySynced({ timeoutMs = FRESH_SYNC_TIMEOUT_MS } = {}) {
    this._ensureConnected();
    const ready = this.sdk.getInfo({ ensureSynced: true });
    ready.catch(() => {});
    let timer = null;
    try {
      return await Promise.race([
        ready,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(syncError('breez initial sync timeout', 'BREEZ_SYNC_TIMEOUT')), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async getInfo() {
    this._ensureConnected();

    try {
      const sparkAddress = await this.getSparkAddress();
      return {
        alias: this.walletData.name || 'Spark Wallet',
        color: '#15DE72',
        pubkey: this._identityPubkey,
        lightningAddress: this._lightningAddress,
        sparkAddress,
        type: 'spark'
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async getSparkAddress() {
    this._ensureConnected();
    if (this.sparkAddress) return this.sparkAddress;
    this.sparkAddress = await this._resolveSparkAddress();
    return this.sparkAddress;
  }

  // ==========================================
  // Lightning address
  // ==========================================

  /** Cached user@domain, or null when none is registered / domain dormant. */
  getLightningAddressSync() {
    return this._lightningAddress;
  }

  /** A server lookup by the store can be newer than the SDK's local cache. */
  noteLightningAddress(info) {
    this._lightningAddress = info?.lightningAddress || null;
    this._hasLightningAddressSnapshot = true;
  }

  async getLightningAddress() {
    this._ensureConnected();
    if (this._hasLightningAddressSnapshot) {
      return this._lightningAddress ? { lightningAddress: this._lightningAddress, username: this._lightningAddress.split('@')[0] } : null;
    }
    const info = await this.sdk.getLightningAddress();
    this._lightningAddress = info?.lightningAddress || null;
    return info || null;
  }

  async checkLightningAddressAvailable(username) {
    this._ensureConnected();
    return this.sdk.checkLightningAddressAvailable({ username });
  }

  async registerLightningAddress(username, description = undefined) {
    this._ensureConnected();
    const info = await this.sdk.registerLightningAddress({ username, description });
    if (!info?.lightningAddress) throw new Error('Registration returned no address');
    this._lightningAddress = info?.lightningAddress || null;
    return info;
  }

  async deleteLightningAddress() {
    this._ensureConnected();
    await this.sdk.deleteLightningAddress();
    this._lightningAddress = null;
  }

  /** The wallet's identity public key (known once connected): where an address transfer is addressed. */
  identityPubkey() {
    return this._identityPubkey || null;
  }

  /**
   * Sign over this wallet's Lightning address to another wallet's identity
   * key. Nothing moves until the other wallet claims it.
   * @returns {Promise<{username, pubkey, signature, domain, timestamp}>}
   */
  async authorizeLightningAddressTransfer(transfereePubkey) {
    this._ensureConnected();
    if (!transfereePubkey) throw new Error('A transfer needs the receiving wallet\'s identity key');
    return this.sdk.authorizeLightningAddressTransfer({ transfereePubkey });
  }

  /** Take over an address another wallet authorised for this one; it replaces this wallet's own. */
  async claimLightningAddressTransfer(authorization) {
    this._ensureConnected();
    const info = await this.sdk.claimLightningAddressTransfer({ authorization });
    this._lightningAddress = info?.lightningAddress || null;
    return info;
  }

  // ==========================================
  // Lightning receive
  // ==========================================

  async createInvoice({
    amount,
    description,
    includeSparkAddress,
    includeSparkInvoice = false,
    descriptionHash = null,
    expiry
  }) {
    this._ensureConnected();

    if (includeSparkAddress === true && includeSparkInvoice === true) {
      throw new Error(
        'createInvoice: includeSparkAddress and includeSparkInvoice are mutually exclusive'
      );
    }
    if (description && descriptionHash) {
      throw new Error(
        'createInvoice: description and descriptionHash are mutually exclusive'
      );
    }
    if (descriptionHash) {
      // Nothing in the app asks for one; refusing loudly beats minting an
      // invoice that doesn't match what the caller asked for.
      throw new Error('createInvoice: descriptionHash is not supported');
    }

    const memo = BreezSparkWalletProvider._truncateMemoToBytes(description || '');
    const amountSats = Number(amount) > 0 ? Math.round(Number(amount)) : undefined;

    try {
      // A request whose reply was lost never reached the screen, so nobody can
      // pay it. Asking again is safe for every caller, the register included.
      const response = await this._withTransportRetry(() =>
        this.sdk.receivePayment({
          paymentMethod: bolt11ReceiveMethod({ description: memo, amountSats, expiry })
        })
      );

      const paymentRequest = response?.paymentRequest;
      if (!paymentRequest) {
        throw new Error('Invalid invoice response from Spark wallet');
      }

      let paymentHash = null;
      let expiresAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
      try {
        const decoded = new Invoice({ pr: paymentRequest });
        paymentHash = decoded.paymentHash || null;
        if (decoded.expiryDate instanceof Date) {
          expiresAt = Math.floor(decoded.expiryDate.getTime() / 1000);
        }
      } catch (e) {
        console.warn('Could not decode minted invoice:', e?.message || e);
      }

      if (paymentHash) {
        breezSdk.rememberInvoice(paymentHash, {
          expiresAt,
          createdAt: Math.floor(Date.now() / 1000),
        });
      }

      return {
        paymentRequest,
        paymentHash,
        // Breez has no receive-request UUID; the payment hash is the stable
        // identifier every status lookup on this engine accepts.
        id: paymentHash,
        expiresAt
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  /**
   * Find the receive payment for an invoice id (payment hash). A bolt11
   * invoice can settle over Lightning OR as a native Spark transfer, so both
   * detail arms are checked. Scans newest-first with paging.
   */
  async _findReceiveByHash(paymentHash, { maxPages = 3, pageSize = 100, createdAt, expiresAt } = {}) {
    const record = breezSdk.getInvoiceRecord(paymentHash);
    const savedCreation = Number.isSafeInteger(createdAt) && createdAt > 0 ? Math.floor(createdAt / 1000) : null;
    const savedExpiry = Number.isSafeInteger(expiresAt) && expiresAt > 0 ? expiresAt : null;
    // Without a record (foreign restart, pre-persistence invoice) bound the
    // scan to the last 24h - the maximum invoice lifetime this engine mints -
    // instead of walking the whole history every poll tick.
    const fromTimestamp = savedCreation || record?.createdAt
      ? Math.max(0, (savedCreation || record.createdAt) - 60)
      : Math.floor(Date.now() / 1000) - 24 * 60 * 60;
    // A saved register request is read between its creation and an hour past
    // its expiry: it may settle after a restart or behind newer pages, but
    // never after it expired. Without both ends the bounded read is kept.
    const toTimestamp = savedCreation && savedExpiry ? savedExpiry + 60 * 60 : undefined;
    const pages = toTimestamp ? Number.MAX_SAFE_INTEGER : maxPages;
    for (let page = 0; page < pages; page++) {
      const response = await this.sdk.listPayments({
        typeFilter: ['receive'],
        fromTimestamp,
        ...(toTimestamp ? { toTimestamp } : {}),
        offset: page * pageSize,
        limit: pageSize,
        sortAscending: false,
      });
      const payments = response?.payments || [];
      const match = payments.find((p) => String(paymentHashOf(p) || '').toLowerCase() === String(paymentHash).toLowerCase());
      if (match) return match;
      if (payments.length < pageSize) return null;
    }
    return null;
  }

  async getLightningReceiveStatus(invoiceId) {
    this._ensureConnected();

    try {
      const payment = await this._findReceiveByHash(invoiceId);
      const record = breezSdk.getInvoiceRecord(invoiceId);
      const isExpired = !!(record?.expiresAt && Math.floor(Date.now() / 1000) > record.expiresAt);

      if (!payment) {
        return {
          id: invoiceId,
          status: isExpired ? 'expired' : PAYMENT_STATUS.PENDING,
          isPaid: false,
          isExpired,
          amount: 0,
          amountReceived: 0,
          preimage: null
        };
      }

      const arm = detailsArm(payment, 'lightning', 'spark');
      const isPaid = payment.status === PAYMENT_STATUS.COMPLETED;
      return {
        id: invoiceId,
        status: payment.status,
        isPaid,
        isExpired: !isPaid && isExpired,
        amount: Number(payment.amount),
        amountReceived: isPaid ? Number(payment.amount) : 0,
        preimage: arm?.htlcDetails?.preimage || null
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async lookupInvoice(paymentHash, options = {}) {
    this._ensureConnected();

    try {
      const isHash = /^[0-9a-f]{64}$/i.test(String(paymentHash || ''));
      let payment = null;

      if (isHash) {
        payment = await this._findReceiveByHash(paymentHash, options);
      } else if (paymentHash) {
        try {
          const response = await this.sdk.getPayment({ paymentId: paymentHash });
          payment = response?.payment || null;
        } catch (e) {
          payment = null;
        }
      }

      if (!payment || payment.status !== PAYMENT_STATUS.COMPLETED) {
        return { paid: false, preimage: null, amount: 0 };
      }
      const arm = detailsArm(payment, 'lightning', 'spark');
      return {
        paid: true,
        preimage: arm?.htlcDetails?.preimage || null,
        amount: Number(payment.amount) + Number(payment.fees || 0),
        ...(Number(payment.fees) > 0 ? { receivedSats: Number(payment.amount) } : {}),
        paymentHash: paymentHashOf(payment),
        transactionId: payment.id,
      };
    } catch (error) {
      if (options.strict) throw error;
      // Transport/connection failures must PROPAGATE - PaymentMonitor bails
      // out after consecutive throws, and a swallowed error would keep a
      // dead wallet "waiting for payment" for the full poll budget.
      if (BreezSparkWalletProvider.isTransientTransportError(error)
        || String(error?.message || '').includes('not connected')) {
        this.setError(error);
        throw error;
      }
      return { paid: false, preimage: null, amount: 0 };
    }
  }

  async waitForInvoicePayment(invoiceId, options = {}) {
    const {
      intervalMs = 3000,
      timeoutMs = 300000,
      onStatusChange = null
    } = options;

    const startedAt = Date.now();
    let lastStatus = null;

    while (Date.now() - startedAt < timeoutMs) {
      const status = await this.getLightningReceiveStatus(invoiceId);
      if (onStatusChange && status.status !== lastStatus) {
        onStatusChange(status);
        lastStatus = status.status;
      }
      if (status.isPaid || status.isExpired) return status;
      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    throw new Error('Invoice payment check timed out');
  }

  // ==========================================
  // Lightning send
  // ==========================================

  /**
   * Prepare a send for a raw payment request (bolt11 / spark address /
   * spark invoice / bitcoin address). Cached briefly per input so the
   * fee-estimate → pay sequence costs one SDK prepare, not two.
   * `feePolicy` 'feesIncluded' takes the fee out of the amount instead of
   * adding it on top (the SDK's default); it is part of what is cached.
   */
  async _prepareSend(input, { amountSats = null, fresh = false, feePolicy = null } = {}) {
    const key = `${input}::${amountSats ?? ''}::${feePolicy ?? ''}`;
    if (!fresh) {
      const cached = this._preparedSends.get(key);
      if (cached && Date.now() - cached.at < 30000) {
        return cached.prepareResponse;
      }
    }

    const prepareResponse = await this._askToPrepare({
      paymentRequest: { type: 'input', input },
      amount: amountSats != null ? BigInt(Math.round(amountSats)) : undefined,
      ...(feePolicy ? { feePolicy } : {}),
    });

    this._preparedSends.set(key, { prepareResponse, at: Date.now() });
    if (this._preparedSends.size > 12) {
      const oldest = this._preparedSends.keys().next().value;
      this._preparedSends.delete(oldest);
    }
    return prepareResponse;
  }

  /**
   * The SDK's prepare. It moves nothing: a service that never answers ends
   * as a plain failure, so neither a quote nor a send waits on it for good,
   * and a balance that was not ready is asked for once more after a sync.
   */
  async _askToPrepare(request) {
    const prepare = () => this.sdk.prepareSendPayment(request);
    const prepareTwice = async () => {
      try {
        return await prepare();
      } catch (error) {
        if (!isBalanceNotReady(error)) throw error;
        try { await this.sdk.syncWallet({}); } catch { /* best-effort */ }
        return prepare();
      }
    };
    try {
      return await beforePaymentLeaves(prepareTwice());
    } catch (error) {
      throw isBalanceNotReady(error) ? balanceNotReady(error) : error;
    }
  }

  /**
   * Drop cached prepares for an input once a send consumed them - a retry
   * of the same destination must go through a fresh prepare, never re-submit
   * an already-spent prepare response.
   */
  _consumePrepared(input) {
    for (const key of this._preparedSends.keys()) {
      if (key.startsWith(`${input}::`)) this._preparedSends.delete(key);
    }
  }

  /**
   * Hand a prepared payment to the SDK. From here on the payment may be
   * made, so an error is a failure only when the SDK names a reason that
   * stops a send before it leaves (`refused`, sparkRefusedPayment unless
   * the kind of send knows more). Any other error, and a wait past
   * `deadlineMs`, is PAYMENT_UNCONFIRMED, carrying what the payment can be
   * found by (`found`).
   *
   * `idempotencyKey` belongs to one payment: sent again with the same
   * key, Spark recognises it and does not pay a second time.
   */
  async _sendPrepared(request, { idempotencyKey = null, deadlineMs = PAYMENT_COMPLETION_TIMEOUT_MS, found = {}, refused = sparkRefusedPayment } = {}) {
    // A wallet whose emergency exit runs does not send, on any path: a plain
    // refusal (utils/sendingHold).
    assertMaySend(this.walletId);
    // Without a network nothing leaves: a plain failure.
    assertOnline();
    try {
      return await withinPaymentDeadline(
        this.sdk.sendPayment({ ...request, idempotencyKey: idempotencyKey || newIdempotencyKey() }),
        deadlineMs,
        found,
      );
    } catch (error) {
      if (isUnconfirmedPayment(error) || refused(error)) throw error;
      if (isBalanceNotReady(error)) throw balanceNotReady(error);
      throw unconfirmedPayment(error, found);
    }
  }

  /** A send that ended in `error`. One stopped before it left says nothing about the connection. */
  _noteSendError(error) {
    if (error?.code === 'PAYMENT_REVIEW_REQUIRED' || error?.code === PAYMENT_BALANCE_NOT_READY) return;
    this.setError(error);
  }

  async getLightningSendFeeEstimate(invoice, amountSats = null) {
    this._ensureConnected();

    const cleanInvoice = String(invoice || '').replace(/^lightning:/i, '');
    try {
      const decoded = BreezSparkWalletProvider.decodeInvoiceAmount(cleanInvoice);
      const prep = await this._prepareSend(cleanInvoice, {
        amountSats: decoded.isZeroAmount ? amountSats : null,
      });
      const pm = prep?.paymentMethod;
      if (pm?.type !== 'bolt11Invoice') {
        throw new Error('Not a Lightning invoice');
      }
      // Estimate with the SAME route selection payInvoice will make - every
      // in-app Spark send passes preferSpark, and this estimate flows back
      // in as payInvoice's fee cap, so a cheaper-rail estimate against a
      // preferred-rail send would refuse payable invoices.
      const { useSpark, routeFee } = pickBolt11Route({
        sparkTransferFeeSats: pm.sparkTransferFeeSats,
        lightningFeeSats: pm.lightningFeeSats,
        preferSpark: true,
      });
      return { estimatedFeeSats: routeFee, invoice: cleanInvoice, preparedRoute: preparedRouteOf(pm, cleanInvoice, useSpark) };
    } catch (error) {
      // Nothing reached Spark: there is no fee to tell, and the payment
      // cannot go through either. The caller says so instead of a guess.
      if (classifyTransportFailure(error?.message || String(error)) === 'offline') throw error;
      // Fallback chain: invoice amount, then the caller's hint, then an
      // assumed 10k sats — so a zero-amount invoice never yields a 5-sat
      // percentage-floor cap that would block the eventual send.
      const fallbackAmount = BreezSparkWalletProvider.decodeInvoiceAmount(cleanInvoice).amount
        || amountSats
        || 10000;
      return {
        estimatedFeeSats: BreezSparkWalletProvider.calculateRecommendedFee(fallbackAmount),
        invoice: cleanInvoice,
        isEstimated: true
      };
    }
  }

  /**
   * Pay a BOLT11 invoice. The route fee is capped before any funds move:
   *   - `maxFee` is a fee the person was shown as a quote, and the payment
   *     is held to exactly that. A route that has become dearer since is
   *     not paid and is not a failure: it goes back for another look
   *     (PAYMENT_REVIEW_REQUIRED, reason 'fee'), with the new quote kept
   *     for the next estimate.
   *   - `feeLimitSats` is a limit the person was shown ("Up to"); it holds
   *     as it is.
   *   - With neither, nothing was shown, and the cap is unquotedFeeLimitSats
   *     of the amount: batch send, Auto-Transfer, transfers between wallets
   *     and purchases never pay an unbounded fee. The amount is the
   *     invoice's, else the one passed for an amountless invoice, else the
   *     one the engine is about to send (an invoice this decoder cannot
   *     read). With none of them, the cap is the limit's floor.
   * A route above the cap is refused with code LIGHTNING_FEE_ABOVE_LIMIT.
   */
  async payInvoice({
    invoice,
    maxFee = null,
    feeLimitSats = null,
    preferSpark = false,
    amountSats = null,
    awaitCompletion = true,
    completionTimeoutMs = PAYMENT_COMPLETION_TIMEOUT_MS,
    onPreparedRoute = null,
    idempotencyKey = null,
  }) {
    this._ensureConnected();

    const cleanInvoice = String(invoice || '').replace(/^lightning:/i, '');

    try {
      const decoded = BreezSparkWalletProvider.decodeInvoiceAmount(cleanInvoice);
      const prep = await this._prepareSend(cleanInvoice, {
        amountSats: decoded.isZeroAmount ? amountSats : null,
      });
      const pm = prep?.paymentMethod;
      if (pm?.type !== 'bolt11Invoice') {
        throw new Error('Not a Lightning invoice');
      }

      const { useSpark, routeFee } = pickBolt11Route({
        sparkTransferFeeSats: pm.sparkTransferFeeSats,
        lightningFeeSats: pm.lightningFeeSats,
        preferSpark,
      });

      // The engine has no SDK-side fee cap, so the cap is enforced here,
      // against the quoted route fee (see the method's comment).
      const paidSats = [decoded.isZeroAmount ? amountSats : decoded.amount, prep?.amount]
        .map(Number).find((sats) => Number.isFinite(sats) && sats > 0);
      const quoted = typeof feeLimitSats !== 'number' && typeof maxFee === 'number';
      const feeCap = typeof feeLimitSats === 'number' ? feeLimitSats
        : quoted ? maxFee
          : paidSats ? unquotedFeeLimitSats(paidSats) : FEE_RESERVE_MIN_SATS;
      if (routeFee > feeCap && quoted) {
        throw Object.assign(
          new Error(`The route now costs ${routeFee} sats, more than the ${maxFee} sats quoted`),
          { code: 'PAYMENT_REVIEW_REQUIRED', reason: 'fee', feeSats: routeFee, quotedSats: maxFee },
        );
      }
      if (routeFee > feeCap) {
        throw Object.assign(
          new Error(`Lightning payment failed: fee ${routeFee} sats exceeds the ${feeCap} sats limit`),
          { code: 'LIGHTNING_FEE_ABOVE_LIMIT', feeSats: routeFee, limitSats: feeCap },
        );
      }

      // What the person reviewed is bound to this actual prepared route,
      // including a cache-expiry reprepare. The caller may refuse it
      // (PAYMENT_REVIEW_REQUIRED) before any debit.
      if (typeof onPreparedRoute === 'function') {
        await onPreparedRoute(preparedRouteOf(pm, cleanInvoice, useSpark));
      }

      // The SDK waits `completionSecs` for the payment to complete after it
      // has sent it; the send itself gets the same wait again on top.
      const completionSecs = awaitCompletion ? Math.max(1, Math.round(completionTimeoutMs / 1000)) : 1;
      // The invoice's hash is what History lists the payment under.
      const found = { paymentHash: readInvoice(cleanInvoice)?.paymentHash ?? null };
      let sendResponse;
      try {
        sendResponse = await this._sendPrepared({
          prepareResponse: prep,
          options: {
            type: 'bolt11Invoice',
            preferSpark: useSpark,
            completionTimeoutSecs: completionSecs,
          },
        }, { idempotencyKey, deadlineMs: completionSecs * 1000 + PAYMENT_COMPLETION_TIMEOUT_MS, found });
      } finally {
        // Sent or not, this prepare is spent: another try prepares afresh.
        this._consumePrepared(cleanInvoice);
      }

      const payment = sendResponse?.payment;
      if (!payment) {
        throw unconfirmedPayment('The wallet returned no payment', found);
      }
      if (payment.status === PAYMENT_STATUS.FAILED) {
        throw Object.assign(new Error('Lightning payment failed'), { code: PAYMENT_FAILED, ...found });
      }

      return {
        id: payment.id || null,
        preimage: preimageOf(payment),
        fee: Number(payment.fees ?? 0),
        // What the wallet itself says it sent, without the fee: the figure
        // History lists this payment with.
        amountSats: Number(payment.amount ?? 0),
        status: payment.status === PAYMENT_STATUS.COMPLETED
          ? PAYMENT_STATUS.COMPLETED
          : PAYMENT_STATUS.PENDING
      };
    } catch (error) {
      this._noteSendError(error);
      throw error;
    }
  }

  /**
   * How the payment sent under `key` stands: 'completed', 'pending' or
   * 'failed'. Null when this wallet's storage holds no payment for the key.
   * A payment's id is the key it was sent with (measured on regtest).
   *
   * Null is not "never sent": a payment the storage has not synced yet is
   * not in it either, and an interrupted Lightning send only appears once
   * the SDK has finished it.
   */
  async sendStatusByKey(key) {
    this._ensureConnected();
    try {
      const response = await this.sdk.getPayment({ paymentId: key });
      return response?.payment?.status || null;
    } catch (error) {
      if (/not found/i.test(String(error?.message || error))) return null;
      throw error;
    }
  }

  async getLightningSendStatus(paymentId) {
    this._ensureConnected();

    try {
      const response = await this.sdk.getPayment({ paymentId });
      const payment = response?.payment;
      if (!payment) {
        return { id: paymentId, status: PAYMENT_STATUS.PENDING, amount: 0, fee: 0, preimage: null, isComplete: false, isFailed: false };
      }
      const arm = detailsArm(payment, 'lightning', 'spark');
      return {
        id: payment.id,
        status: payment.status,
        amount: Number(payment.amount ?? 0),
        fee: Number(payment.fees ?? 0),
        preimage: arm?.htlcDetails?.preimage || null,
        isComplete: payment.status === PAYMENT_STATUS.COMPLETED,
        isFailed: payment.status === PAYMENT_STATUS.FAILED
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async waitForPaymentCompletion(paymentId, { intervalMs = 3000, timeoutMs = 60000, onStatusChange = null } = {}) {
    const startedAt = Date.now();
    let lastStatus = null;

    while (Date.now() - startedAt < timeoutMs) {
      const result = await this.getLightningSendStatus(paymentId);
      if (onStatusChange && result.status !== lastStatus) {
        onStatusChange(result);
        lastStatus = result.status;
      }
      if (result.isComplete || result.isFailed) return result;
      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    throw new Error('Payment status check timed out');
  }

  /**
   * Pay a Lightning address: its invoice asked for and checked by
   * utils/lnurlPay.js, then paid with the fee limit the Send sheet shows.
   * @param {string} lightningAddress
   * @param {number} amountSats  the amount confirmed (in the recipient's
   *   currency, the estimate)
   * @param {string} [comment]
   * @param {{code: string, amount: number}|null} [payout]  LUD-21 amount
   * @param {{ payerData?: { identifier?: string|null }|null }} [options]  LUD-18
   *   details the person agreed to share
   */
  async payLightningAddress(lightningAddress, amountSats, comment = '', payout = null, { payerData = null, idempotencyKey = null } = {}) {
    this._ensureConnected();

    try {
      // Asked for and checked by utils/lnurlPay.js: a refusal keeps the
      // service's reason, and the invoice must be for the amount confirmed.
      if (!lightningAddressUrl(lightningAddress)) {
        throw new Error('Invalid Lightning address format');
      }
      const { payRequest } = await fetchAddressPayRequest(lightningAddress);
      const invoice = await requestPayInvoice(payRequest, { amountSats, payout, comment, payerData });

      // Invoice already carries the amount — passing amountSats would be
      // rejected (zero-amount invoices only). No fee could be quoted before
      // the invoice existed: the limit is the one the Send sheet shows, of
      // the amount confirmed.
      const result = await this.payInvoice({
        invoice: invoice.pr,
        preferSpark: true,
        feeLimitSats: unquotedFeeLimitSats(amountSats),
        idempotencyKey,
      });

      return {
        ...result,
        lightningAddress: lightningAddress,
        // What the invoice asked for: in the recipient's currency, the
        // estimate confirmed plus the service's fee.
        invoiceSats: invoice.amountSats,
        successAction: invoice.successAction,
        verify: invoice.verify,
        payerData: invoice.payerData,
      };
    } catch (error) {
      this._noteSendError(error);
      throw error;
    }
  }

  // ==========================================
  // Spark-native transfers
  // ==========================================

  /**
   * The app presents spark-native transfers as fee-free (WalletFactory sets
   * `isZeroFee` and every confirm surface says so), and nothing on this path
   * discloses or caps a fee. The prepare response still carries a quoted
   * `fee`, so if the service ever prices this rail, refuse loudly instead of
   * silently debiting an amount the user never saw.
   */
  _assertZeroSparkFee(paymentMethod) {
    const quotedFee = Number(paymentMethod?.fee ?? 0) || 0;
    if (quotedFee > 0) {
      throw new Error(`Transfer not sent: a ${quotedFee} sat fee was quoted on a transfer shown as fee-free`);
    }
  }

  /** Quote only the fee the SDK prepared, never an assumed native fee. */
  async getSparkSendFeeEstimate(input, amountSats = null) {
    this._ensureConnected();
    const request = String(input || '').trim();
    const destination = decodeSparkDestination(request);
    if (destination.kind === 'token_invoice') throw new Error('Spark token payments are not supported');
    const fixedInvoice = destination.kind === 'sats_invoice' && destination.amountSats > 0;
    if (!fixedInvoice && (!Number.isSafeInteger(amountSats) || amountSats <= 0)) {
      throw new Error('Amount must be a positive whole number of sats');
    }
    const prep = await this._prepareSend(request, { amountSats: fixedInvoice ? null : amountSats });
    const method = prep?.paymentMethod;
    const expectedType = destination.kind === 'address' ? 'sparkAddress' : 'sparkInvoice';
    if (method?.type !== expectedType) throw new Error('No Spark fee quote available');
    const fee = typeof method.fee === 'bigint' ? Number(method.fee) : NaN;
    if (!Number.isSafeInteger(fee) || fee < 0) throw new Error('No Spark fee quote available');
    this._assertZeroSparkFee(method);
    if (expectedType === 'sparkInvoice') {
      assertSparkInvoicePreparation(prep, request, destination.amountSats ?? amountSats);
    }
    return { estimatedFeeSats: fee, isEstimated: false, request, preparedRoute: preparedRouteOf(method, request) };
  }

  async transferToSparkAddress(sparkAddress, amount, { idempotencyKey = null } = {}) {
    this._ensureConnected();

    if (!WalletProvider.isSparkAddress(sparkAddress)) {
      throw new Error('Invalid Spark address');
    }
    const amountSats = Number(amount);
    if (!Number.isFinite(amountSats) || amountSats <= 0) {
      throw new Error('Invalid transfer amount');
    }

    try {
      const prep = await this._prepareSend(sparkAddress, {
        amountSats,
        fresh: true,
      });
      if (prep?.paymentMethod?.type !== 'sparkAddress') {
        throw new Error('Invalid Spark address');
      }
      this._assertZeroSparkFee(prep.paymentMethod);

      let sendResponse;
      try {
        sendResponse = await this._sendPrepared({
          prepareResponse: prep,
          options: { type: 'sparkAddress' },
        }, { idempotencyKey });
      } finally {
        this._consumePrepared(sparkAddress);
      }

      const payment = sendResponse?.payment;
      if (!payment) {
        throw unconfirmedPayment('The wallet returned no payment');
      }
      if (payment.status === PAYMENT_STATUS.FAILED) {
        throw Object.assign(new Error('Spark transfer failed'), { code: PAYMENT_FAILED });
      }
      return {
        id: payment.id || null,
        status: payment.status || PAYMENT_STATUS.COMPLETED
      };
    } catch (error) {
      this._noteSendError(error);
      throw error;
    }
  }

  async createSparkInvoice({ amountSats = null, memo = '', expirySeconds = 3600 } = {}) {
    this._ensureConnected();

    const expiryTime = Math.floor(Date.now() / 1000) + expirySeconds;
    const response = await this.sdk.receivePayment({
      paymentMethod: {
        type: 'sparkInvoice',
        amount: amountSats != null ? BigInt(Math.round(amountSats)) : undefined,
        description: memo || undefined,
        expiryTime,
      }
    });

    return {
      invoice: response?.paymentRequest || null,
      amountSats: amountSats != null ? Math.round(amountSats) : null,
      memo,
      expiresAt: new Date(expiryTime * 1000).toISOString()
    };
  }

  async fulfillSparkInvoice(invoice, { amountSats = null, idempotencyKey = null, onPreparedRoute = null } = {}) {
    this._ensureConnected();

    const request = decodeSparkDestination(invoice);
    const expectedSats = request.amountSats ?? amountSats;
    if (request.kind !== 'sats_invoice' || request.isExpired || !Number.isSafeInteger(expectedSats)
      || expectedSats <= 0 || (amountSats != null && amountSats !== expectedSats)) {
      throw new Error('Invalid Spark invoice or amount');
    }

    try {
      const prep = await this._prepareSend(invoice, {
        amountSats: request.amountSats == null ? expectedSats : null,
        fresh: true,
      });
      const pm = prep?.paymentMethod;
      this._assertZeroSparkFee(pm);
      assertSparkInvoicePreparation(prep, invoice, expectedSats);
      if (onPreparedRoute) await onPreparedRoute(preparedRouteOf(pm, invoice));

      let sendResponse;
      try {
        sendResponse = await this._sendPrepared({ prepareResponse: prep }, { idempotencyKey });
      } finally {
        this._consumePrepared(invoice);
      }

      const payment = sendResponse?.payment;
      if (!payment) {
        throw unconfirmedPayment('The wallet returned no payment');
      }
      if (payment.status === PAYMENT_STATUS.FAILED) {
        throw Object.assign(new Error('Spark invoice payment failed'), { code: PAYMENT_FAILED });
      }
      return {
        id: payment.id || null,
        status: payment.status || PAYMENT_STATUS.COMPLETED
      };
    } catch (error) {
      if (error?.code === 'PAYMENT_REVIEW_REQUIRED') this._consumePrepared(invoice);
      this._noteSendError(error);
      throw error;
    }
  }

  async querySparkInvoiceStatus(invoice) {
    this._ensureConnected();

    try {
      const response = await this.sdk.listPayments({ limit: 100, sortAscending: false });
      const payments = response?.payments || [];
      const match = payments.find((p) => {
        const arm = detailsArm(p, 'spark');
        return arm?.invoiceDetails?.invoice === invoice;
      });
      if (!match) return 'NOT_FOUND';
      if (match.status === PAYMENT_STATUS.COMPLETED) return 'FINALIZED';
      return 'PENDING';
    } catch (error) {
      return 'UNRECOGNIZED';
    }
  }

  // ==========================================
  // Transaction history
  // ==========================================

  async getTransaction(paymentId) {
    this._ensureConnected();
    const response = await this._withTransportRetry(() => this.sdk.getPayment({ paymentId }));
    return mapBreezPaymentsToTxList(response?.payment ? [response.payment] : [])[0] || null;
  }

  async getTransactions({ limit = 50, offset = 0 } = {}) {
    this._ensureConnected();

    try {
      const response = await this._withTransportRetry(() =>
        this.sdk.listPayments({ offset, limit, sortAscending: false })
      );
      return mapBreezPaymentsToTxList(response?.payments);
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  // ==========================================
  // Events
  // ==========================================

  /**
   * Incoming-payment notifications. Fires the callback only for settled
   * receives — the payment-settled signal the receive monitors key on;
   * outgoing payments and deposit bookkeeping events never reach it.
   */
  onPaymentReceived(callback) {
    this._ensureConnected();

    const unsub = breezSdk.subscribe(this.walletId, (event) => {
      if (event?.type !== 'paymentSucceeded') return;
      const payment = event.payment;
      if (!payment || payment.paymentType !== 'receive') return;

      Promise.resolve()
        .then(async () => {
          let balance = 0;
          try {
            const info = await this.sdk.getInfo({});
            balance = Number(info?.balanceSats ?? 0);
          } catch (e) { /* balance is best-effort in the callback */ }
          // The payment itself rides along so a listener can check it is
          // the one it waits for (invoice hash), not any receive.
          callback(payment.id, balance, payment);
        })
        .catch((e) => console.warn('onPaymentReceived callback failed:', e?.message || e));
    });

    this._eventUnsubscribers.add(unsub);
    return () => {
      this._eventUnsubscribers.delete(unsub);
      unsub();
    };
  }

  onConnectionChange(onConnect, onDisconnect) {
    // The SDK exposes no stream-connection events; the registry
    // rebuilds dead instances on demand instead. Contract-compatible no-op.
    return () => {};
  }

  // ==========================================
  // L1 deposits
  // ==========================================

  async getL1DepositAddress() {
    this._ensureConnected();

    if (this._cachedL1Address) {
      return this._cachedL1Address;
    }

    try {
      const response = await this.sdk.receivePayment({
        paymentMethod: { type: 'bitcoinAddress' }
      });
      const address = response?.paymentRequest;
      if (!address) {
        throw new Error('No deposit address available');
      }
      this._cachedL1Address = address;
      return address;
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  /**
   * Deposits not yet in the wallet: the explorer's UTXOs at the current
   * deposit address (confirmations, unconfirmed arrivals) merged with the
   * SDK's own deposit records (every address it issued; claim state).
   * Throws only when neither source answered — unknown is not empty.
   */
  async getPendingDeposits() {
    this._ensureConnected();

    let chainError = null;
    const [chain, sdkRows] = await Promise.all([
      this._chainDeposits().catch((e) => { chainError = e; return null; }),
      this.listSdkDeposits().catch(() => null),
    ]);

    if (chain === null && sdkRows === null) {
      // An empty list would clear real deposits from every screen and prune
      // their processing state. Callers keep their last list and retry.
      const err = new Error('Could not check for incoming Bitcoin right now');
      err.code = 'L1_EXPLORER_UNAVAILABLE';
      err.cause = chainError || undefined;
      throw err;
    }

    return mergePendingDeposits({
      chain,
      sdkRows,
      requiredConfirmations: BITCOIN_L1.REQUIRED_CONFIRMATIONS,
    });
  }

  /** The SDK's deposit records (unclaimed, or claimed early and settling). */
  async listSdkDeposits() {
    this._ensureConnected();
    const response = await this.sdk.listUnclaimedDeposits({});
    return Array.isArray(response?.deposits) ? response.deposits : [];
  }

  async _sdkDeposit(txId, outputIndex = 0) {
    const rows = await this.listSdkDeposits();
    return rows.find(d => d.txid === txId && (Number(d.vout) || 0) === (Number(outputIndex) || 0)) || null;
  }

  async _chainDeposits() {
    const address = await this.getL1DepositAddress();

    let utxos = null;
    let usedBaseUrl = null;
    let lastError = null;

    for (const baseUrl of this._mempoolBaseUrls()) {
      try {
        const response = await fetch(`${baseUrl}/address/${address}/utxo`);
        if (response.ok) {
          utxos = await response.json();
          usedBaseUrl = baseUrl;
          break;
        }
      } catch (e) {
        lastError = e;
      }
    }

    if (utxos === null) {
      throw lastError || new Error('Block explorer unavailable');
    }

    if (utxos.length === 0) {
      return [];
    }

    let currentHeight = 0;
    try {
      const heightResponse = await fetch(`${usedBaseUrl}/blocks/tip/height`);
      if (heightResponse.ok) {
        currentHeight = await heightResponse.json();
      }
    } catch (e) {
      console.warn('[L1 Deposit] Could not fetch block height, confirmations may be inaccurate');
    }

    const requiredConfirmations = BITCOIN_L1.REQUIRED_CONFIRMATIONS;
    return utxos.map(utxo => {
      let confirmations = 0;
      if (utxo.status?.confirmed && utxo.status?.block_height && currentHeight) {
        confirmations = currentHeight - utxo.status.block_height + 1;
      }
      return {
        txId: utxo.txid,
        outputIndex: utxo.vout,
        amount: utxo.value,
        confirmations,
        confirmed: confirmations >= requiredConfirmations
      };
    });
  }

  /**
   * Fee quote for claiming a deposit. The engine returns both a mature and
   * (when offered) an instant quote in one call; this surfaces the mature
   * leg in the direct-engine shape and carries feeSats for the claim call.
   */
  async getClaimFeeQuote(txId, outputIndex = 0) {
    this._ensureConnected();

    try {
      const quote = await this.sdk.fetchClaimDepositQuote({ txid: txId, vout: outputIndex });
      const mature = quote?.mature;
      if (!mature) {
        throw new Error('No claim quote available');
      }
      return {
        creditAmountSats: Number(mature.creditAmountSats || 0),
        feeSats: Number(mature.feeSats || 0),
        // True while the service will not yet quote the deposit and the
        // SDK priced it from current network fees instead.
        isEstimate: mature.isEstimate === true,
        signature: null,
        transactionId: txId,
        outputIndex
      };
    } catch (error) {
      if (claimErrorKind(error) === 'too_small') throw tooSmallToClaim(error);
      this.setError(error);
      throw error;
    }
  }

  async classifyConfirmedDeposit(deposit) {
    if (!deposit?.txId || !deposit?.confirmed) {
      throw new Error('classifyConfirmedDeposit requires a confirmed deposit');
    }

    const depositAmountSats = Number(deposit.amount || 0);
    const withoutQuote = (category, error) => ({
      category, quote: null, feeSats: 0, feeRatio: 0, classifiedAt: Date.now(), ...(error ? { error } : {}),
    });

    if (depositAmountSats < AUTO_CLAIM_THRESHOLDS.MIN_DEPOSIT_SATS) return withoutQuote('too_small');

    let quote;
    try {
      quote = await this.getClaimFeeQuote(deposit.txId, deposit.outputIndex || 0);
    } catch (error) {
      return withoutQuote(claimErrorKind(error) === 'too_small' ? 'too_small' : 'quote_failed', error);
    }

    const { category, feeSats, feeRatio } = classifyFromMatureQuote({
      depositAmountSats,
      quote,
      thresholds: AUTO_CLAIM_THRESHOLDS,
    });

    return { category, quote, feeSats, feeRatio, classifiedAt: Date.now() };
  }

  async classifyUnconfirmedDeposit(deposit) {
    if (!deposit?.txId || deposit.confirmed) {
      throw new Error('classifyUnconfirmedDeposit requires an unconfirmed deposit');
    }

    let quote;
    try {
      quote = await this.sdk.fetchClaimDepositQuote({
        txid: deposit.txId,
        vout: deposit.outputIndex || 0,
      });
    } catch (error) {
      return { category: 'quote_failed', quote: null, plan: null, creditSats: 0, feeSats: 0, classifiedAt: Date.now(), error };
    }

    // One call prices both ways of adding the deposit; the wait leg rides
    // along so the sheet can show the two side by side.
    const wait = waitQuoteFromMature(quote?.mature);
    const instant = quote?.instant;
    if (!instant) {
      return { category: 'no_instant_plan', quote: null, plan: null, wait, creditSats: 0, feeSats: 0, classifiedAt: Date.now() };
    }

    const creditSats = Number(instant.creditAmountSats || 0);
    const feeSats = Number(instant.feeSats || 0);

    return {
      category: 'instant',
      quote: { transactionId: deposit.txId, outputIndex: deposit.outputIndex || 0, creditAmountSats: creditSats, feeSats },
      plan: instant,
      wait,
      confirmations: quote.confirmations,
      creditSats,
      feeSats,
      classifiedAt: Date.now(),
    };
  }

  /**
   * Add a deposit before it matures, at the fee the instant quote named.
   *
   * The SDK throws on errors and resolves with an outcome: 'submitted'
   * (accepted early claim, settles asynchronously), 'settled' (the deposit
   * matured meanwhile and took the normal claim) or 'deferred' (nothing was
   * claimed). Deferred throws here, so a resolve is always an accepted claim
   * and callers mark the txid claimed. `settled` is false for the early case
   * so the caller can nudge the balance until the credit lands.
   */
  async claimInstantDeposit(txId, quote, plan, outputIndex = 0) {
    this._ensureConnected();

    this.setSyncing(true, 'claiming_deposit');
    try {
      const feeSats = Number(plan?.feeSats ?? quote?.feeSats ?? 0);
      const result = await this.sdk.claimDeposit({
        txid: txId,
        vout: outputIndex,
        maxFee: depositFeeLimit(feeSats),
      });
      const outcome = claimDepositOutcome(result);
      if (outcome.status === 'deferred') throw deferredClaimError(outcome.reason);
      return { success: true, claimId: outcome.claimId, settled: outcome.status === 'settled' };
    } finally {
      this.setSyncing(false);
    }
  }

  async claimDeposit(txId, quoteData, outputIndex = 0) {
    this._ensureConnected();

    const creditAmountSats = Number(quoteData?.creditAmountSats || 0);
    const maxFeeSats = Number(
      quoteData?.feeSats != null ? quoteData.feeSats : Math.max(0, Number(quoteData?.amount || 0) - creditAmountSats)
    );

    this.setSyncing(true, 'claiming_deposit');

    try {
      const result = await this.sdk.claimDeposit({
        txid: txId,
        vout: outputIndex,
        maxFee: depositFeeLimit(maxFeeSats),
      });

      this.setSyncing(false);
      const outcome = claimDepositOutcome(result);
      // Deferred claimed nothing: surface it as a retryable error so no
      // caller records the deposit as claimed.
      if (outcome.status === 'deferred') throw deferredClaimError(outcome.reason);
      // Submitted settles asynchronously; still a claim, so the claimed
      // registry records the txid and the user isn't re-prompted.
      if (outcome.status === 'submitted') {
        return {
          success: true,
          processing: true,
          message: 'Claim is being processed. Your balance will update shortly.',
          amount: creditAmountSats,
          transferId: null
        };
      }
      return {
        success: true,
        amount: creditAmountSats,
        transferId: outcome.claimId
      };
    } catch (error) {
      this.setSyncing(false);
      if (error?.code === 'DEPOSIT_CLAIM_DEFERRED') throw error;

      const kind = claimErrorKind(error);
      // The lock holder is usually the SDK's capped background attempt, which
      // fails: retry later instead of recording the deposit as claimed —
      // unless the SDK's own record shows an early claim already has it.
      if (kind === 'in_progress') {
        const row = await this._sdkDeposit(txId, outputIndex).catch(() => null);
        if (sdkDepositClaimed(row)) {
          return {
            success: true,
            processing: true,
            message: 'Claim is being processed. Your balance will update shortly.',
            amount: creditAmountSats,
            transferId: null
          };
        }
        const err = new Error('Deposit claim is busy. Retrying shortly.');
        err.code = 'DEPOSIT_CLAIM_IN_PROGRESS';
        err.cause = error;
        throw err;
      }
      // A claim already done is a race, not a failure —
      // callers must still record the txid as claimed.
      if (kind === 'processing') {
        console.warn('Claim already in progress, will complete shortly');
        return {
          success: true,
          processing: true,
          message: 'Claim is being processed. Your balance will update shortly.',
          amount: creditAmountSats,
          transferId: null
        };
      }
      if (kind === 'too_small') {
        throw tooSmallToClaim(error);
      }
      if (kind === 'confirmations') {
        throw new Error('Deposit needs more confirmations. Please wait.');
      }
      if (kind === 'fee_changed') {
        throw new Error('Claim fee has changed. Please try again.');
      }
      this.setError(error);
      throw error;
    }
  }

  async refundDeposit({ txId, outputIndex = 0, destinationAddress, satsPerVbyteFee } = {}) {
    this._ensureConnected();

    if (!txId) {
      throw new Error('Refund requires a deposit transaction ID');
    }

    const [resolvedAddress, resolvedFee] = await Promise.all([
      destinationAddress
        ? Promise.resolve(destinationAddress)
        : this._deriveSenderAddress(txId),
      satsPerVbyteFee != null
        ? Promise.resolve(satsPerVbyteFee)
        : this._fetchRecommendedFeeRate('halfHour')
    ]);

    if (!resolvedAddress) {
      throw new Error(
        'Could not determine refund destination. Provide an address manually.'
      );
    }
    if (!this._isValidBitcoinAddress(resolvedAddress)) {
      throw new Error('Refund destination is not a valid Bitcoin address');
    }
    if (!Number.isFinite(resolvedFee) || resolvedFee < 1) {
      throw new Error('Could not determine a valid refund fee rate');
    }

    try {
      const result = await this.sdk.refundDeposit({
        txid: txId,
        vout: outputIndex,
        destinationAddress: resolvedAddress,
        fee: { type: 'rate', satPerVbyte: Math.ceil(resolvedFee) },
      });

      return {
        success: true,
        txId: result?.txId || null,
        destinationAddress: resolvedAddress,
        satsPerVbyteFee: Math.ceil(resolvedFee)
      };
    } catch (error) {
      const msg = String(error?.message || '').toLowerCase();
      if (msg.includes('not found')) {
        throw new Error('Deposit not found or already claimed');
      }
      if (msg.includes('confirm')) {
        throw new Error('Deposit needs more confirmations');
      }
      this.setError(error);
      throw error;
    }
  }

  // ==========================================
  // L1 withdrawals
  // ==========================================

  /**
   * The fee, per speed, for a payment of `amountSats` to a Bitcoin address or
   * a silent payment address. The SDK quotes and sends both the same way.
   *
   * With `wholeBalance`, `amountSats` is all the wallet holds and the quote
   * is the SDK's own for sending all of it, the fee taken out of the amount
   * (feePolicy 'feesIncluded'): what arrives is the amount less the fee of
   * the speed chosen. Such a quote only prices. It is never kept to send
   * with: the amount it leaves is quoted again as any other amount is.
   */
  async getWithdrawalFeeQuote(amountSats, destinationAddress, { wholeBalance = false } = {}) {
    this._ensureConnected();

    if (!this._isPayableOnchain(destinationAddress)) {
      throw new Error('Invalid Bitcoin address');
    }

    let prep;
    try {
      prep = await this._prepareSend(destinationAddress, {
        amountSats: Number(amountSats),
        fresh: true,
        ...(wholeBalance ? { feePolicy: 'feesIncluded' } : {}),
      });
    } catch (error) {
      // Quoting here is a real send-prepare, so it can fail on balance.
      // While the user is still typing an amount that is a "no quote
      // yet", not a payment error dialog.
      const msg = String(error?.message || '').toLowerCase();
      if (msg.includes('insufficient') || msg.includes('balance')) {
        throw new Error('No withdrawal fee quote available right now. Please try again.');
      }
      this._noteSendError(error);
      throw error;
    }

    const pm = prep?.paymentMethod;
    const feeQuote = pm?.type === 'bitcoinAddress' ? pm.feeQuote : null;
    // The legacy display mapper tolerates absent legs by filling zeros.
    // A live SDK quote must be complete before showing it or retaining it
    // as a withdrawal quote that can authorize the eventual send.
    const validFee = value => Number.isSafeInteger(value) && value >= 0;
    const validQuote = feeQuote && typeof feeQuote.id === 'string' && feeQuote.id.trim().length > 0
      && ['speedSlow', 'speedMedium', 'speedFast'].every(speed => {
        const leg = feeQuote[speed];
        return leg && validFee(leg.userFeeSat) && validFee(leg.l1BroadcastFeeSat)
          && Number.isSafeInteger(leg.userFeeSat + leg.l1BroadcastFeeSat);
      });
    if (!validQuote) {
      throw new Error('No withdrawal fee quote available right now. Please try again.');
    }

    if (!wholeBalance) {
      breezSdk.rememberWithdrawQuote(this.walletId, feeQuote.id, {
        prepareResponse: prep,
        amountSats: Number(amountSats),
        destinationAddress,
        expiresAt: feeQuote.expiresAt,
      });
    }

    return mapWithdrawFeeQuoteToTiers(feeQuote);
  }

  async withdrawToL1({
    amountSats,
    destinationAddress,
    speed = 'medium',
    feeQuoteId,
    feeAmountSats,
    deductFeeFromWithdrawalAmount = false,
    idempotencyKey = null,
  }) {
    this._ensureConnected();

    if (!this._isPayableOnchain(destinationAddress)) {
      throw new Error('Invalid Bitcoin address');
    }
    if (!feeQuoteId) {
      throw new Error('Missing feeQuoteId: call getWithdrawalFeeQuote() first');
    }
    if (typeof feeAmountSats !== 'number' || feeAmountSats < 0) {
      throw new Error('Missing or invalid feeAmountSats');
    }

    try {
      // A remembered quote is used only for the very amount and address it
      // was made for; anything else is prepared afresh below.
      const remembered = breezSdk.getWithdrawQuote(this.walletId, feeQuoteId);
      let prep = remembered && remembered.amountSats === Number(amountSats)
        && remembered.destinationAddress === destinationAddress ? remembered.prepareResponse : null;

      // A provider replacement between quote and confirm loses nothing: the
      // request itself carries everything needed to re-prepare.
      if (!prep || deductFeeFromWithdrawalAmount) {
        const request = {
          paymentRequest: { type: 'input', input: destinationAddress },
          amount: BigInt(Math.round(amountSats)),
        };
        if (deductFeeFromWithdrawalAmount) {
          request.feePolicy = 'feesIncluded';
        }
        prep = await this._askToPrepare(request);
      }

      if (prep?.paymentMethod?.type !== 'bitcoinAddress') {
        const err = new Error('No withdrawal fee quote available right now. Please try again.');
        err.code = 'BREEZ_NO_QUOTE';
        throw err;
      }

      const speedKey = String(speed || 'medium').toLowerCase();
      const confirmationSpeed = speedKey === 'fast' ? 'fast' : speedKey === 'slow' ? 'slow' : 'medium';

      // The fee lock the contract promises: the UI showed feeAmountSats for
      // the chosen speed; if the live quote now charges more, refuse instead
      // of silently debiting the higher figure (the SSP can reprice between
      // quote and confirm).
      const speedQuote = confirmationSpeed === 'fast'
        ? prep.paymentMethod.feeQuote?.speedFast
        : confirmationSpeed === 'slow'
          ? prep.paymentMethod.feeQuote?.speedSlow
          : prep.paymentMethod.feeQuote?.speedMedium;
      const liveFee = Number(speedQuote?.userFeeSat || 0) + Number(speedQuote?.l1BroadcastFeeSat || 0);
      if (liveFee > feeAmountSats) {
        const err = new Error('Fee quote expired. Please try again.');
        err.code = 'BREEZ_FEE_DRIFT';
        throw err;
      }

      // A Bitcoin-address payment cannot be taken back: from here on an
      // error is a failure only on the service's own refusal, and the
      // caller's key makes a second try of the same payment the same one.
      const sendResponse = await this._sendPrepared({
        prepareResponse: prep,
        options: { type: 'bitcoinAddress', confirmationSpeed },
      }, { idempotencyKey, refused: sparkRefusedWithdrawal });

      const payment = sendResponse?.payment;
      if (!payment?.id) {
        throw unconfirmedPayment('The wallet returned no request for the withdrawal');
      }

      return {
        requestId: payment.id,
        status: payment.status === PAYMENT_STATUS.COMPLETED
          ? 'completed'
          : payment.status === PAYMENT_STATUS.FAILED ? 'failed' : 'pending',
        amount: amountSats
      };
    } catch (error) {
      if (error?.code === 'BREEZ_NO_QUOTE' || error?.code === 'BREEZ_FEE_DRIFT' || error?.code === PAYMENT_BALANCE_NOT_READY) {
        throw error; // already user-facing; don't let the substring mapper rewrite it
      }
      // Sent off with no word on how it ended: kept as it is, by its code.
      if (isUnconfirmedPayment(error)) {
        this.setError(error);
        throw error;
      }
      const msg = String(error?.message || '').toLowerCase();
      if (msg.includes('balance') || msg.includes('insufficient')) {
        throw new Error('Insufficient balance for this withdrawal');
      }
      if (msg.includes('quote') || msg.includes('expired')) {
        throw new Error('Fee quote expired. Please try again.');
      }
      this.setError(error);
      throw error;
    }
  }

  async getWithdrawalStatus(requestId) {
    this._ensureConnected();

    try {
      let payment = null;
      try {
        const response = await this.sdk.getPayment({ paymentId: requestId });
        payment = response?.payment || null;
      } catch (e) {
        payment = null;
      }

      // Broadcast-with-txid is terminal-for-UX: funds have left, the tx is
      // verifiable on mempool — terminal for the UX.
      return withdrawalStatusFromPayment(payment, requestId);
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async waitForWithdrawalCompletion(requestId, options = {}) {
    const {
      intervalMs = 15000,
      timeoutMs = 30 * 60 * 1000,
      onStatusChange = null
    } = options;

    const startedAt = Date.now();
    let lastStatus = null;

    while (Date.now() - startedAt < timeoutMs) {
      const result = await this.getWithdrawalStatus(requestId);

      if (onStatusChange && result.status !== lastStatus) {
        onStatusChange(result);
        lastStatus = result.status;
      }

      if (result.isComplete || result.isFailed) {
        return result;
      }

      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }

    throw new Error('Withdrawal status check timed out');
  }

  // ==========================================
  // Mempool helpers (engine-independent)
  // ==========================================

  /** A plain Bitcoin address: the only kind a deposit refund can go to. */
  _isValidBitcoinAddress(address) {
    return isBitcoinAddress(address);
  }

  /** An address a payment can go to: a plain one or a silent payment address. */
  _isPayableOnchain(address) {
    return this._isValidBitcoinAddress(address) || !!payableSilentPaymentAddress(address);
  }

  getMempoolExplorerUrl() {
    const apiUrl = fiatRatesService.getApiUrl();
    return apiUrl.replace(/\/api\/v1\/?$/, '');
  }

  async _deriveSenderAddress(txId) {
    for (const baseUrl of this._mempoolBaseUrls()) {
      try {
        const response = await fetch(`${baseUrl}/tx/${txId}`);
        if (!response.ok) continue;
        const tx = await response.json();
        const senderAddress = tx?.vin?.[0]?.prevout?.scriptpubkey_address;
        if (senderAddress) return senderAddress;
      } catch (e) {
        continue;
      }
    }
    return null;
  }

  async _fetchRecommendedFeeRate(tier = 'halfHour') {
    const tierKey = {
      fastest: 'fastestFee',
      halfHour: 'halfHourFee',
      hour: 'hourFee'
    }[tier] || 'halfHourFee';

    for (const baseUrl of this._mempoolBaseUrls()) {
      try {
        const response = await fetch(`${baseUrl}/v1/fees/recommended`);
        if (!response.ok) continue;
        const fees = await response.json();
        const rate = Number(fees?.[tierKey]);
        if (Number.isFinite(rate) && rate >= 1) return rate;
      } catch (e) {
        continue;
      }
    }

    return 5;
  }

  _mempoolBaseUrls() {
    const customUrl = fiatRatesService.getApiUrl().replace(/\/+$/, '').replace(/\/v1$/, '');
    const fallbackUrl = BITCOIN_L1.DEFAULT_MEMPOOL_API;
    return customUrl !== fallbackUrl ? [customUrl, fallbackUrl] : [fallbackUrl];
  }
  // ==========================================
  // Emergency exit (unilateral exit)
  // ==========================================

  /**
   * Quote an exit from local exit data. Sends nothing, needs no funds, and
   * works with the operators unreachable. Without `leafIds` the SDK picks
   * every leaf worth more than its own exit cost.
   *
   * Only leaves that leave on their own are quoted: money the operators
   * moved on-chain needs their signature and no fee money, so it is not part
   * of leaving without them.
   */
  async prepareUnilateralExit({ feeRateSatPerVbyte, destination, leafIds = [] }) {
    this._ensureConnected();
    const prepare = (selection) => this._prepareRecovery({ feeRateSatPerVbyte, destination, selection });
    const prepared = await prepare(leafIds.length ? { type: 'specific', leafIds } : { type: 'all' });
    const own = ownExitLeafIds(prepared);
    if (!own.length) return exitQuoteFrom({ feeRateSatPerVbyte, destination });
    if (own.length === prepared.leaves.length) return exitQuoteFrom(prepared);
    return exitQuoteFrom(await prepare({ type: 'specific', leafIds: own }));
  }

  /**
   * Build and sign the whole exit set from a quote's `prepared` and real
   * fee-money UTXOs.
   * The SDK never broadcasts; the app owns package submission. Idempotent:
   * re-running returns already-confirmed steps as confirmed.
   */
  async buildUnilateralExit({ prepared, fundingInputs, signer }) {
    this._ensureConnected();
    return exitBuildFrom(await this.sdk.recoverFunds({ prepared, fundingInputs }, signer));
  }

  _prepareRecovery({ feeRateSatPerVbyte, destination, selection }) {
    return this.sdk.prepareRecoverFunds({ feeRateSatPerVbyte, destination, selection, fundingKind: { type: 'p2wpkh' } });
  }

  // ==========================================
  // Money the operators moved on-chain (services/movedFunds)
  // ==========================================

  /** What left the balance on-chain, as of the last sync. Includes pieces too small to bring back. No sync. */
  async getMovedFundsSatsLocal() {
    this._ensureConnected();
    const info = await this.sdk.getInfo({});
    return Number(info?.recoverableFundsSats ?? 0);
  }

  /** One quote per piece that can come back at this fee rate: they are signed and sent one by one. */
  async quoteMovedFunds({ feeRateSatPerVbyte, destination, exceptLeafIds = [] }) {
    this._ensureConnected();
    const prepare = (selection) => this._prepareRecovery({ feeRateSatPerVbyte, destination, selection });
    const leafIds = movedLeafIds(await prepare({ type: 'recoverableOnly' })).filter(id => !exceptLeafIds.includes(id));
    const quotes = [];
    for (const leafId of leafIds) quotes.push(movedFundsQuoteFrom(await prepare({ type: 'specific', leafIds: [leafId] })));
    return quotes.filter(Boolean);
  }

  /**
   * The signed transaction for one quote's `prepared`: `{ txid, txHex,
   * recovery }`, where `recovery` is what the SDK wants back to follow it, as
   * text. Null when the piece already arrived. ALREADY_SENT when another
   * transaction for it is waiting to confirm. The SDK never broadcasts.
   */
  async signMovedFunds(prepared) {
    this._ensureConnected();
    const recovery = await this.sdk.recoverFunds({ prepared });
    const failure = recovery.failed?.[0]?.error;
    if (failure) {
      const code = { replacementFeeTooLow: 'ALREADY_SENT', operatorsUnavailable: 'SPARK_UNAVAILABLE' }[failure.type] || 'NOT_SIGNED';
      throw Object.assign(new Error(failure.message || failure.type), { code });
    }
    const [transaction] = recovery.transactions;
    return transaction ? { txid: transaction.txid, txHex: transaction.txHex, recovery: JSON.stringify(recovery) } : null;
  }

  /** True once the piece is paid out in a block, by this transaction or another one. Then it also leaves getMovedFundsSatsLocal. */
  async isMovedFundsReturnDone(recovery) {
    this._ensureConnected();
    const { verdict } = await this.sdk.checkRecoverFunds({ recovery: JSON.parse(recovery) });
    return verdict.type === 'done';
  }

  /** The exit kit: everything needed to leave without the operators. Opaque, can be several MB. */
  async exportUnilateralExitState() {
    this._ensureConnected();
    const { exitState } = await this.sdk.exportUnilateralExitState();
    return exitState;
  }

  async importUnilateralExitState(exitState) {
    this._ensureConnected();
    await this.sdk.importUnilateralExitState({ exitState });
  }

  /** Local balance read, no sync: the number an offline quote should be compared against. */
  async getBalanceSatsLocal() {
    this._ensureConnected();
    const info = await this.sdk.getInfo({});
    return Number(info?.balanceSats ?? 0);
  }

  /**
   * Fires whenever the exit kit may be stale (EXIT_DATA_EVENTS).
   */
  onExitDataChanged(callback) {
    this._ensureConnected();
    const unsub = breezSdk.subscribe(this.walletId, (event) => {
      const type = event?.type;
      if (EXIT_DATA_EVENTS.has(type)) {
        try { callback(type); } catch (e) { console.warn('onExitDataChanged callback failed:', e?.message || e); }
      }
    });
    this._eventUnsubscribers.add(unsub);
    return () => {
      this._eventUnsubscribers.delete(unsub);
      unsub();
    };
  }

}
