/**
 * LNBitsWalletProvider - LNBits direct API implementation
 *
 * Connects directly to an LNBits server using wallet ID and admin key.
 * LNBits is a multi-wallet system where each user can have multiple wallets.
 * Each wallet is identified by a unique wallet ID and has its own admin/invoice keys.
 *
 * Required connection data:
 * - serverUrl: The LNBits server URL (e.g., https://legend.lnbits.com)
 * - walletId: The LNBits wallet ID (32-char hex string)
 * - adminKey: The admin API key for full wallet access
 *
 * API Endpoints used:
 * - GET  /api/v1/wallet - Get wallet info and balance
 * - PATCH /api/v1/wallet - With an empty body: the wallet's read-only invoice
 *   key, once (LNbits 0.12 to 1.6 change nothing but its "updated" time)
 * - POST /api/v1/payments - Create invoice (out: false) or pay invoice (out: true)
 * - GET  /api/v1/payments/fee-reserve - What the server lets an invoice cost
 *   on top of its amount (getFeeReserveSats)
 * - GET  /api/v1/payments/<hash> - Check payment status
 * - GET  /api/v1/payments - List payments
 * - POST /api/v1/payments/decode - Decode invoice
 * - WS   /api/v1/ws/<invoice key> - Each settled payment, live (watchPayments).
 *   Keyed by the invoice key, never the admin key: LNbits logs the path.
 *
 * Optional (lnurlp extension, feature-detected at runtime):
 * - GET  /lnurlp/api/v1/links - List pay links (lightning addresses when `username` is set)
 * - POST /lnurlp/api/v1/links - Create a pay link / lightning address
 */

// Defaults applied when creating a new lightning address via the lnurlp extension.
// These are chosen for a good out-of-the-box experience; power users can still
// fine-tune any link directly in the LNBits admin UI afterwards.
const LN_ADDRESS_DEFAULTS = Object.freeze({
  minSats: 1,
  maxSats: 1_000_000,
  commentChars: 300,  // generous comment field so senders can leave a message
  zapsEnabled: true,  // nostr zaps on by default
});

import { WalletProvider } from './WalletProvider';
import { payLinksStatusOf } from '../utils/lnbitsAddress.js';
import { SUCCESS_ACTION_MAX_CHARS } from '../utils/successAction.js';
import { readInvoice } from '../utils/nwcWallet.js';
import { wholeSats } from '../utils/lightningInvoice.js';
import { PAYMENT_COMPLETION_TIMEOUT_MS, PAYMENT_FAILED, PAYMENT_LOOKUP_WAIT_MS, assertOnline, unconfirmedPayment, withinPaymentDeadline } from '../utils/paymentOutcome.js';

/**
 * True when LNbits itself turned a pay call down, so nothing was paid: a
 * request it refused (4xx), or its own payment error (HTTP 520 with its
 * reason) that does not call the payment pending. No answer at all, a
 * proxy's error page, a timeout or any other server error says nothing
 * about the payment: LNbits may have it and still be paying.
 */
export function lnbitsRefusedPayment(error) {
  const status = error?.status;
  if (!Number.isInteger(status) || error.paymentStatus === 'pending') return false;
  if (status >= 400 && status < 500) return status !== 408;
  return status === 520 && error.fromLnbits === true;
}

/**
 * What one live message says: `{ paymentHash }` for a payment record, an
 * empty hint for any other well-formed message, null for anything that is
 * not LNbits' JSON. Read defensively: the channel takes posts from anyone
 * who knows its key, so nothing here is trusted beyond "look now".
 */
export function lnbitsPaymentHint(data) {
  if (typeof data !== 'string' || data.length > 100_000) return null;
  let message;
  try { message = JSON.parse(data); } catch { return null; }
  if (!message || typeof message !== 'object') return null;
  const hash = String(message.payment?.payment_hash || '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hash) ? { paymentHash: hash } : {};
}

export class LNBitsWalletProvider extends WalletProvider {
  constructor(walletId, walletData) {
    super(walletId, walletData);

    this.serverUrl = walletData.serverUrl;
    this.lnbitsWalletId = walletData.walletId; // LNBits internal wallet ID
    this.adminKey = walletData.adminKey;
    // Read-only key for the live payment channel. Fetched once when missing;
    // the store keeps it next to the admin key (`_onInvoiceKey`).
    this.invoiceKey = walletData.invoiceKey || null;
    this._onInvoiceKey = null;
    this._invoiceKeyRequest = null;
    // Live channels this provider opened; disconnect() closes them all.
    this._watches = new Set();
    this.metadata = walletData.metadata || {};
    this.walletInfo = null;
  }

  getType() {
    return 'lnbits';
  }

  isSpark() {
    return false;
  }

  /**
   * Make an authenticated API request to LNBits.
   *
   * Errors thrown from here carry classification metadata so callers (most
   * importantly `setError`) can tell a credential failure apart from a
   * transient connectivity blip:
   *   - `error.status`         : HTTP status code, when the server responded
   *   - `error.isNetworkError` : true when fetch itself rejected (offline,
   *                              DNS, TLS, refused). No status available.
   *   - `error.fromLnbits`     : true when the error body was LNbits' own
   *                              JSON reason, not a proxy's page
   *   - `error.paymentStatus`  : the `status` LNbits put beside that reason
   *                              ("failed" or "pending"), when it did
   */
  async _apiRequest(endpoint, options = {}) {
    const url = `${this.serverUrl}${endpoint}`;
    const headers = {
      'X-Api-Key': this.adminKey,
      'Content-Type': 'application/json',
      ...options.headers,
    };

    let response;
    try {
      response = await fetch(url, { ...options, headers });
    } catch (error) {
      // fetch() rejects with TypeError for genuine transport failures.
      // The credentials may still be perfectly valid, so we tag the error
      // rather than letting it look like a credential problem upstream.
      if (error.name === 'TypeError') {
        const networkError = new Error('Network error: Unable to reach LNBits server');
        networkError.isNetworkError = true;
        throw networkError;
      }
      throw error;
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      let detail;
      let fromLnbits = false;
      let paymentStatus = null;
      try {
        const errorJson = JSON.parse(errorText);
        detail = errorJson.detail || errorJson.message || errorText;
        fromLnbits = !!errorJson && typeof errorJson === 'object' && !!(errorJson.detail || errorJson.message);
        paymentStatus = typeof errorJson?.status === 'string' ? errorJson.status.toLowerCase() : null;
      } catch {
        detail = errorText || `HTTP ${response.status}`;
      }
      const apiError = new Error(`LNBits API error: ${detail}`);
      apiError.status = response.status;
      apiError.fromLnbits = fromLnbits;
      apiError.paymentStatus = paymentStatus;
      throw apiError;
    }

    const text = await response.text();
    if (!text) return null;
    return JSON.parse(text);
  }

  async connect() {
    if (this.isConnected) {
      return;
    }

    try {
      // Validate connection by fetching wallet info
      const walletInfo = await this._apiRequest('/api/v1/wallet');

      if (!walletInfo || typeof walletInfo.balance === 'undefined') {
        throw new Error('Invalid response from LNBits server');
      }

      this.walletInfo = walletInfo;
      this.isConnected = true;
      this.clearError();
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async disconnect() {
    for (const watch of [...this._watches]) watch.stop();
    this.isConnected = false;
    this.walletInfo = null;
  }

  async getBalance() {
    this._ensureConnected();

    try {
      const walletInfo = await this._apiRequest('/api/v1/wallet');

      // LNBits returns balance in millisats, convert to sats
      const balanceMsats = walletInfo.balance || 0;
      const balanceSats = Math.floor(balanceMsats / 1000);

      return {
        balance: balanceSats,
        pending: 0
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async getInfo() {
    this._ensureConnected();

    try {
      const walletInfo = await this._apiRequest('/api/v1/wallet');
      this.walletInfo = walletInfo;

      return {
        alias: walletInfo.name || this.walletData.name || 'LNBits Wallet',
        color: '#FF1FE1', // LNBits magenta
        pubkey: null,
        lightningAddress: null,
        network: 'mainnet',
        type: 'lnbits',
        walletId: walletInfo.id
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  async createInvoice({ amount, description, expiry = 3600 }) {
    this._ensureConnected();

    try {
      const payload = {
        out: false,
        amount: amount,
        memo: description || 'BuhoGO Payment',
        expiry: expiry
      };

      const response = await this._apiRequest('/api/v1/payments', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      if (!response || !response.payment_request) {
        throw new Error('Invalid invoice response from LNBits');
      }

      return {
        paymentRequest: response.payment_request,
        paymentHash: response.payment_hash,
        expiresAt: null // LNBits doesn't return expiry timestamp directly
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  /**
   * Pay an invoice. "completed" is returned only when LNbits says the
   * payment is paid; one it marks failed is thrown as PAYMENT_FAILED;
   * anything else is still on its way ("pending").
   *
   * Once the pay call has left, an error is a failure only when LNbits
   * itself refused (lnbitsRefusedPayment). A dropped connection, a wait
   * past PAYMENT_COMPLETION_TIMEOUT_MS or an answer that cannot be read
   * is PAYMENT_UNCONFIRMED: LNbits may have paid.
   *
   * There is no fee limit to pass: the pay call has no field for one. The
   * server holds the payment to its own fee reserve (getFeeReserveSats).
   */
  async payInvoice({ invoice, completionTimeoutMs = PAYMENT_COMPLETION_TIMEOUT_MS }) {
    this._ensureConnected();

    try {
      const payload = {
        out: true,
        // The field every LNbits version reads. Newer servers also take
        // `payment_request` and call this one legacy; older ones know no other.
        bolt11: invoice
      };

      // Without a network nothing leaves: a plain failure.
      assertOnline();
      let response;
      try {
        response = await withinPaymentDeadline(this._apiRequest('/api/v1/payments', {
          method: 'POST',
          body: JSON.stringify(payload)
        }), completionTimeoutMs);
        if (!response) throw new Error('No answer to the pay call from LNBits');
      } catch (error) {
        // The invoice's hash is what History lists the payment under.
        throw lnbitsRefusedPayment(error) ? error : unconfirmedPayment(error, { paymentHash: readInvoice(invoice)?.paymentHash ?? null });
      }

      // LNbits 1.x answers with the payment itself; older servers only with
      // its hash, which says nothing about how it stands.
      const paymentHash = response.payment_hash;
      let status = this._outgoingStatus(response);
      let preimage = response.preimage || null;
      let fee = 0;

      // The payment's own record says more, and is the newer word. A read
      // that fails or takes too long changes nothing about the payment.
      try {
        const record = await withinPaymentDeadline(this._apiRequest(`/api/v1/payments/${paymentHash}`), PAYMENT_LOOKUP_WAIT_MS);
        if (record) {
          const details = record.details && typeof record.details === 'object' ? record.details : record;
          status = this._outgoingStatus(record);
          preimage = record.preimage || details.preimage || preimage;
          // A payment's fee is rounded up like its amount: never below what was charged.
          fee = details.fee ? wholeSats(Math.abs(details.fee)) : 0;
        }
      } catch (e) {
        // The record could not be read: the pay call's own answer stands.
      }

      if (status === 'failed') {
        throw Object.assign(new Error('LNbits marked the payment as failed'), { code: PAYMENT_FAILED, paymentHash });
      }

      return {
        preimage: preimage,
        fee: fee,
        status: status,
        paymentHash: paymentHash
      };
    } catch (error) {
      this.setError(error);
      throw error;
    }
  }

  /**
   * The most LNbits lets this invoice cost on top of its amount, in sats:
   * the fee reserve its server holds the payment to (the routing fee limit
   * it hands its funding source, plus its own service fee where the operator
   * charges one). The same figure is what the server wants in the wallet
   * beyond the invoice's amount before it pays at all.
   *
   * Asked of the server, never worked out here: both parts are the
   * operator's settings. Rounded up to whole sats, so the figure is never
   * below what can be charged.
   *
   * Null means the server gave no figure: an invoice without an amount (it
   * has none for one), a server from before this endpoint, an error, no
   * answer within PAYMENT_LOOKUP_WAIT_MS, or an answer that is not a count.
   * Never throws and never guesses.
   * @param {string} invoice BOLT11
   * @returns {Promise<number|null>}
   */
  async getFeeReserveSats(invoice) {
    if (!this.isConnected || !(readInvoice(invoice)?.amountSats > 0)) return null;
    try {
      const answer = await withinPaymentDeadline(
        this._apiRequest(`/api/v1/payments/fee-reserve?invoice=${encodeURIComponent(invoice)}`),
        PAYMENT_LOOKUP_WAIT_MS
      );
      const msat = answer?.fee_reserve;
      return Number.isSafeInteger(msat) && msat >= 0 ? Math.ceil(msat / 1000) : null;
    } catch {
      return null;
    }
  }

  /**
   * How an outgoing payment stands, read from LNbits' record of it
   * (`{ paid, status?, details? }`) or from the payment itself. Only
   * `paid: true` or a "success" status says paid, and only "failed" says
   * not paid. A record that says neither is a payment still on its way.
   */
  _outgoingStatus(record) {
    if (!record || typeof record !== 'object') return 'pending';
    if (record.paid === true) return 'completed';
    const details = record.details && typeof record.details === 'object' ? record.details : record;
    const said = [details.status, record.status].find((value) => typeof value === 'string');
    const status = said === undefined ? null : this._parsePaymentStatus(said);
    if (status === 'failed') return 'failed';
    if (record.paid === false) return 'pending';
    if (status) return status;
    // Before LNbits had a status, a record carried only `pending`.
    return details.pending === false ? 'completed' : 'pending';
  }

  /**
   * How the server says an outgoing payment stands, by the hash of the
   * invoice it paid: { status: 'completed' | 'pending' | 'failed', preimage,
   * fee }. Throws when the server has no such payment or cannot be asked:
   * neither says the payment was not made.
   */
  async outgoingPayment(paymentHash) {
    this._ensureConnected();
    const record = await this._apiRequest(`/api/v1/payments/${encodeURIComponent(paymentHash)}`);
    if (!record) throw new Error('No answer to the payment lookup from LNbits');
    const details = record.details && typeof record.details === 'object' ? record.details : record;
    return {
      status: this._outgoingStatus(record),
      preimage: record.preimage || details.preimage || null,
      // A payment's fee is rounded up like its amount: never below what was charged.
      fee: details.fee ? wholeSats(Math.abs(details.fee)) : 0,
    };
  }

  async lookupInvoice(paymentHash, { strict = false } = {}) {
    this._ensureConnected();

    try {
      const response = await this._apiRequest(`/api/v1/payments/${paymentHash}`);

      if (!response) {
        return { paid: false };
      }

      // LNBits uses status string: "pending", "success", "failed"
      const details = response.details || response;
      const status = this._parsePaymentStatus(details.status, details.pending);
      const isPaid = response.paid === true || (response.paid !== false && status === 'completed');
      const amount = details.amount != null ? Math.floor(Math.abs(details.amount) / 1000) : undefined;
      const receiverFee = details.fee ? Math.floor(Math.abs(details.fee) / 1000) : 0;

      return {
        paid: isPaid,
        preimage: response.preimage || null,
        amount,
        paymentHash: details.payment_hash || null,
        transactionId: details.payment_hash || details.checking_id || null,
        ...(isPaid && receiverFee > 0 ? { receivedSats: Math.max(0, amount - receiverFee) } : {}),
      };
    } catch (error) {
      if (strict) throw error;
      // Payment not found or error - assume not paid
      console.warn('lookupInvoice error:', error.message);
      return { paid: false };
    }
  }

  /**
   * Payments newest first, as the app's transaction rows. Errors are
   * thrown: a caller that must know whether it read anything (the payment
   * watch) cannot take an empty list for "no payments".
   */
  async listPayments({ limit = 50, offset = 0 } = {}) {
    this._ensureConnected();
    const response = await this._apiRequest(`/api/v1/payments?limit=${limit}&offset=${offset}`);
    return Array.isArray(response) ? response.map((tx) => this._toTransaction(tx)) : [];
  }

  async getTransactions({ limit = 50, offset = 0 } = {}) {
    this._ensureConnected();
    try {
      return await this.listPayments({ limit, offset });
    } catch (error) {
      console.warn('getTransactions error:', error.message);
      return [];
    }
  }

  /**
   * One payment of this wallet by its hash, as a transaction row, or null
   * when LNbits does not know it as this wallet's.
   */
  async getPayment(paymentHash) {
    this._ensureConnected();
    const response = await this._apiRequest(`/api/v1/payments/${encodeURIComponent(paymentHash)}`);
    // `details` comes only for this wallet's own payments (its key was sent).
    const details = response?.details;
    if (!details || typeof details !== 'object') return null;
    const row = this._toTransaction(details);
    if (response.paid === true) {
      row.status = 'completed';
      // When it was paid, for the receipt ledger: LNbits 1.x moves
      // `updated_at` on settlement, while `time` stays when the invoice was
      // made. Kept off the list rows, whose time the screens show as is.
      row.settled_at = this._parseTimestamp(details.updated_at || details.time);
      row.receiptTimeIsCreation = !details.updated_at;
    }
    return row;
  }

  /** One LNbits payment record as the app's transaction row. */
  _toTransaction(tx) {
    const status = this._parsePaymentStatus(tx.status, tx.pending);
    return {
      id: tx.payment_hash || tx.checking_id,
      paymentHash: tx.payment_hash || null,
      type: tx.amount > 0 ? 'receive' : 'send',
      // LNbits counts in thousandths. What left the wallet is the whole
      // figure the review showed, rounded up (utils/lightningInvoice.js);
      // what arrived is rounded down, never above what came in.
      amount: tx.amount > 0 ? Math.floor(tx.amount / 1000) : wholeSats(-tx.amount),
      timestamp: this._parseTimestamp(tx.time || tx.created_at),
      // Keep History's existing display time, but let receipts distinguish
      // verified settlement from an invoice's creation-time fallback.
      // updated_at can also change on a later metadata edit. Never promote
      // a list update time into settlement proof or a ledger checkpoint.
      receiptTimeIsCreation: true,
      // LNbits' /payments list only ever gives us one timestamp per
      // record — there's no separate "settled at" — so created_at
      // mirrors the same value rather than inventing a second one.
      created_at: this._parseTimestamp(tx.created_at || tx.time),
      description: tx.memo || '',
      status,
      // The fee of what left is rounded up like its amount; a received payment costs nothing here.
      fee: tx.fee ? (tx.amount > 0 ? Math.floor(Math.abs(tx.fee) / 1000) : wholeSats(Math.abs(tx.fee))) : 0,
      bolt11: tx.bolt11 || tx.payment_request || null,
      preimage: tx.preimage || null,
      expiry: tx.expiry ?? null,
      tag: tx.tag || null,
      extra: tx.extra || null
    };
  }

  /**
   * The wallet's invoice key: read-only (it can list and receive, never
   * spend). The admin key asks LNbits for it once; an empty PATCH returns
   * the wallet with its keys and changes nothing but its "updated" time.
   * Refused when LNbits answers for another wallet.
   */
  async getInvoiceKey() {
    if (this.invoiceKey) return this.invoiceKey;
    this._invoiceKeyRequest ||= (async () => {
      const wallet = await this._apiRequest('/api/v1/wallet', { method: 'PATCH', body: '{}' });
      const key = String(wallet?.inkey || '');
      if (!/^[0-9a-f]{32}$/i.test(key)) throw new Error('LNbits did not return an invoice key');
      if (this.lnbitsWalletId && wallet.id && wallet.id !== this.lnbitsWalletId) {
        throw new Error('LNbits answered for another wallet');
      }
      this.invoiceKey = key;
      try { this._onInvoiceKey?.(key); } catch { /* the key still works for this session */ }
      return key;
    })().finally(() => { this._invoiceKeyRequest = null; });
    return this._invoiceKeyRequest;
  }

  /**
   * Watch this wallet's payments live: LNbits pushes every settled payment
   * over a websocket keyed by the invoice key. Each message only says
   * "look now" (`onActivity({ paymentHash })`): anyone who knows the key
   * can post into that channel, so the payment is read from the API before
   * anything is believed.
   *
   * No replay: what settles while the socket is closed arrives through the
   * caller's catch-up read. A closed socket stays closed until `revive()`,
   * which the caller runs on its own schedule (services/walletWatch).
   *
   * @param {(hint: { paymentHash?: string }) => void} onActivity
   * @param {{ WebSocket?: typeof WebSocket }} [deps]
   * @returns {Promise<{ stop: () => void, revive: () => void }>}
   */
  async watchPayments(onActivity, { WebSocket: Socket = globalThis.WebSocket } = {}) {
    this._ensureConnected();
    if (typeof Socket !== 'function') throw new Error('No WebSocket in this environment');
    const key = await this.getInvoiceKey();
    const address = `${this.serverUrl.replace(/^http/i, 'ws')}/api/v1/ws/${key}`;
    let socket = null;
    let stopped = false;

    const open = () => {
      const ws = new Socket(address);
      socket = ws;
      ws.onmessage = (event) => {
        const hint = lnbitsPaymentHint(event?.data);
        if (hint && !stopped) onActivity(hint);
      };
      // The close that follows says enough; the address carries a key and
      // is never logged.
      ws.onerror = () => {};
      ws.onclose = () => { if (socket === ws) socket = null; };
    };

    open();
    const watch = {
      stop: () => {
        stopped = true;
        this._watches.delete(watch);
        const ws = socket;
        socket = null;
        try { ws?.close(); } catch { /* already closed */ }
      },
      // Open again when the socket is gone (closed by the server, the
      // network or the OS). One that is open or opening is left alone.
      revive: () => {
        if (stopped || (socket && socket.readyState <= 1)) return;
        try { open(); } catch { /* the next revive tries again */ }
      },
    };
    this._watches.add(watch);
    return watch;
  }

  /**
   * Parse LNBits timestamp to Unix seconds
   * LNBits can return time as:
   * - Unix timestamp in seconds (integer)
   * - Unix timestamp in milliseconds (integer)
   * - Unix timestamp in microseconds (integer) - common in Python
   * - ISO datetime string
   * - Numeric string
   *
   * Returns: Unix timestamp in seconds (to match other providers)
   */
  _parseTimestamp(time) {
    if (!time) return null;

    // If it's a string, try to parse it
    if (typeof time === 'string') {
      // Check if it's a numeric string
      const numValue = Number(time);
      if (!isNaN(numValue) && time.trim() !== '') {
        return this._parseTimestamp(numValue);
      }

      // Try parsing as ISO datetime string
      const parsed = Date.parse(time);
      if (!isNaN(parsed)) {
        // Date.parse returns milliseconds, convert to seconds
        return Math.floor(parsed / 1000);
      }

      return null;
    }

    // If it's a number, determine the unit and convert to seconds
    if (typeof time === 'number') {
      // Thresholds for year 2100 in different units
      const MAX_SECONDS = 4102444800;           // Year 2100 in seconds
      const MAX_MILLISECONDS = 4102444800000;   // Year 2100 in milliseconds
      const MAX_MICROSECONDS = 4102444800000000; // Year 2100 in microseconds

      // Sanity check: timestamp should be positive
      if (time <= 0) return null;

      // If in seconds range (reasonable timestamps: 1970-2100)
      if (time < MAX_SECONDS) {
        return Math.floor(time);
      }

      // If in milliseconds range - convert to seconds
      if (time < MAX_MILLISECONDS) {
        return Math.floor(time / 1000);
      }

      // If in microseconds range (common in Python/LNBits) - convert to seconds
      if (time < MAX_MICROSECONDS) {
        return Math.floor(time / 1000000);
      }

      // If in nanoseconds range - convert to seconds
      return Math.floor(time / 1000000000);
    }

    // If it's a Date object - convert to seconds
    if (time instanceof Date) {
      return Math.floor(time.getTime() / 1000);
    }

    return null;
  }

  /**
   * Parse LNBits payment status
   * LNBits returns status as string: "pending", "success", "failed"
   * Some older versions may return a boolean 'pending' field
   */
  _parsePaymentStatus(status, pendingFallback) {
    // Handle string status (current LNBits format)
    if (typeof status === 'string') {
      const statusLower = status.toLowerCase();
      if (statusLower === 'success' || statusLower === 'completed') {
        return 'completed';
      }
      if (statusLower === 'failed') {
        return 'failed';
      }
      return 'pending';
    }

    // Fallback to boolean pending field (older format)
    if (typeof pendingFallback === 'boolean') {
      return pendingFallback ? 'pending' : 'completed';
    }

    return 'completed';
  }

  /**
   * Decode a Lightning invoice
   * @param {string} invoice - BOLT11 invoice
   * @returns {Promise<Object>} Decoded invoice data
   */
  async decodeInvoice(invoice) {
    this._ensureConnected();

    try {
      const response = await this._apiRequest('/api/v1/payments/decode', {
        method: 'POST',
        body: JSON.stringify({ data: invoice })
      });

      return response;
    } catch (error) {
      console.warn('decodeInvoice error:', error.message);
      throw error;
    }
  }

  /**
   * Validate LNBits connection credentials
   * @param {string} serverUrl - LNBits server URL
   * @param {string} walletId - Wallet ID
   * @param {string} adminKey - Admin API key
   * @returns {Promise<Object>} Wallet info if valid
   */
  static async validateCredentials(serverUrl, walletId, adminKey) {
    // Normalize server URL
    let normalizedUrl = serverUrl.trim();
    if (normalizedUrl.endsWith('/')) {
      normalizedUrl = normalizedUrl.slice(0, -1);
    }

    // Ensure HTTPS (except for localhost)
    if (!normalizedUrl.startsWith('http://localhost') &&
        !normalizedUrl.startsWith('https://')) {
      if (normalizedUrl.startsWith('http://')) {
        normalizedUrl = normalizedUrl.replace('http://', 'https://');
      } else {
        normalizedUrl = 'https://' + normalizedUrl;
      }
    }

    try {
      const response = await fetch(`${normalizedUrl}/api/v1/wallet`, {
        headers: {
          'X-Api-Key': adminKey,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Invalid API key');
        } else if (response.status === 404) {
          throw new Error('LNBits API not found at this URL');
        }
        throw new Error(`Server returned ${response.status}`);
      }

      const walletInfo = await response.json();

      if (typeof walletInfo.balance === 'undefined') {
        throw new Error('Invalid response from server');
      }

      // Verify wallet ID matches
      if (walletId && walletInfo.id !== walletId) {
        throw new Error(`Wallet ID mismatch. Expected ${walletId}, got ${walletInfo.id}. The admin key belongs to a different wallet.`);
      }

      return {
        valid: true,
        serverUrl: normalizedUrl,
        walletInfo: {
          name: walletInfo.name || 'LNBits Wallet',
          balance: Math.floor(walletInfo.balance / 1000),
          id: walletInfo.id
        }
      };
    } catch (error) {
      if (error.name === 'TypeError' && error.message.includes('fetch')) {
        throw new Error('Unable to reach server. Check the URL and try again.');
      }
      throw error;
    }
  }

  // ==========================================
  // Lightning Address support (lnurlp extension)
  // ==========================================

  /**
   * Is the lnurlp extension ("Pay Links" in LNbits) usable for this wallet?
   *
   * - 'available' — the extension answered.
   * - 'off'       — the server answered that it is not there: 404 when it is
   *                 not installed, 403 when it is installed but not enabled
   *                 for this account. Someone can fix that in LNbits.
   * - 'unknown'   — anything else (no network, server error, key refused).
   *                 That says nothing about the extension, so callers must
   *                 not tell the user it is off.
   *
   * A passive capability probe: never throws.
   *
   * @returns {Promise<'available'|'off'|'unknown'>}
   */
  async lnurlpStatus() {
    try {
      await this._apiRequest('/lnurlp/api/v1/links?all_wallets=false');
      return 'available';
    } catch (error) {
      return payLinksStatusOf(error);
    }
  }

  /**
   * List lightning addresses already configured on this wallet.
   *
   * Only pay links that have a `username` set are returned — those are the ones
   * that resolve as `username@domain` lightning addresses. Regular pay links
   * (no username) are filtered out.
   *
   * @returns {Promise<Array<{id: string, username: string, address: string, min: number, max: number}>>}
   */
  async listLightningAddresses() {
    let links;
    try {
      links = await this._apiRequest('/lnurlp/api/v1/links?all_wallets=false');
    } catch (error) {
      // Caller should have already called lnurlpStatus; but be defensive.
      return [];
    }

    if (!Array.isArray(links)) return [];

    const domain = this._getServerDomain();

    return links
      .filter((link) => link && typeof link.username === 'string' && link.username.trim().length > 0)
      .map((link) => ({
        id: link.id,
        username: link.username,
        // Prefer the server-reported domain if present (handles custom LN-address domains),
        // otherwise derive from serverUrl.
        address: `${link.username}@${link.domain || domain}`,
        min: link.min,
        max: link.max,
      }));
  }

  /**
   * Create a new lightning address (lnurlp pay link with a username) on this wallet.
   *
   * Applies BuhoGO's sensible defaults: 1-1,000,000 sat range, 300-char comments,
   * and nostr zaps enabled. These are overridable by passing explicit fields.
   *
   * @param {Object} params
   * @param {string} params.username - Desired username (the part before the @)
   * @param {string} [params.description] - Human-readable description shown to senders
   * @param {number} [params.min] - Minimum amount in sats
   * @param {number} [params.max] - Maximum amount in sats
   * @param {number} [params.commentChars] - Max comment length (0-799)
   * @param {boolean} [params.zaps] - Enable nostr zaps
   * @returns {Promise<{id: string, username: string, address: string}>}
   * @throws {Error} if the username is already taken or the server rejects the request
   */
  async createLightningAddress({
    username,
    description,
    min = LN_ADDRESS_DEFAULTS.minSats,
    max = LN_ADDRESS_DEFAULTS.maxSats,
    commentChars = LN_ADDRESS_DEFAULTS.commentChars,
    zaps = LN_ADDRESS_DEFAULTS.zapsEnabled,
    successText = '',
  } = {}) {
    const cleanUsername = (username || '').trim().toLowerCase();
    if (!cleanUsername) {
      throw new Error('Username is required');
    }

    const walletLabel = this.walletInfo?.name || this.walletData?.name || 'BuhoGO';
    const payload = {
      description: description || `Lightning Address for ${walletLabel}`,
      min,
      max,
      comment_chars: commentChars,
      username: cleanUsername,
      zaps,
      // Fiat fields left null so the paylink operates in sats. Users can switch
      // to fiat-denominated paylinks via the LNBits admin UI if they want to.
      currency: null,
      fiat_base_multiplier: 100,
    };

    // LUD-09 receiver-side support — the ONE place BuhoGO can attach a
    // post-payment message to funds it receives. The LNbits LNURLp extension
    // serves this pay-link's callback and echoes `success_text` back as the
    // `{ tag: "message" }` successAction every payer sees. It is STATIC (set
    // once here at creation), not per-payment, because BuhoGO runs no server of
    // its own. (The extension also supports `success_url` for the `url`
    // variant; left unwired until there's a UI for it.) Spark and NWC addresses
    // are served by their own infrastructure and cannot carry a successAction
    // at all — see BreezSparkWalletProvider.getSparkAddress / NWCWalletProvider.getInfo.
    const trimmedText = (successText || '').trim();
    if (trimmedText) payload.success_text = trimmedText.slice(0, SUCCESS_ACTION_MAX_CHARS);

    const response = await this._apiRequest('/lnurlp/api/v1/links', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (!response || !response.id) {
      throw new Error('Unexpected response from server when creating the lightning address');
    }

    const domain = response.domain || this._getServerDomain();
    return {
      id: response.id,
      username: response.username || cleanUsername,
      address: `${response.username || cleanUsername}@${domain}`,
    };
  }

  /**
   * Extract the hostname portion of the LNBits server URL for use as the
   * lightning-address domain (e.g. "https://my.lnbits.com" → "my.lnbits.com").
   *
   * @returns {string} hostname, or the raw serverUrl if parsing fails
   * @private
   */
  _getServerDomain() {
    try {
      return new URL(this.serverUrl).hostname;
    } catch {
      return this.serverUrl;
    }
  }

  // ==========================================
  // Private helper methods
  // ==========================================

  /**
   * Override the base-class behaviour, which flips `isConnected = false`
   * on every recorded error.
   *
   * LNBits has no persistent connection — just stateless HTTPS authenticated
   * by the admin key. Every request stands on its own; a failed call (timeout,
   * 5xx, brief Wi-Fi drop, even a revoked-key 404) is not evidence the
   * underlying state is broken, and there is nothing to "reconnect" that
   * could recover from a real credential failure: the next request would
   * fail identically with the same key.
   *
   * Tearing down `isConnected` on every error is what caused the long-running
   * "payments fail until app restart" bug — any single hiccup from the 30-second
   * balance poll would permanently mark the wallet disconnected, and every
   * subsequent send would throw "wallet is not connected" until relaunch.
   *
   * We therefore only record the error message. The connection state is
   * cleared exclusively by `disconnect()` (explicit logout / wallet removal).
   * Real credential failures propagate to the caller as the original API
   * error (e.g. LNBits returns HTTP 404 "Wallet not found." when a key has
   * been revoked), which is far more actionable than a generic
   * "wallet is not connected".
   */
  setError(error) {
    this.connectionError = error instanceof Error ? error.message : String(error);
  }

  _ensureConnected() {
    if (!this.isConnected) {
      throw new Error('LNBits wallet is not connected');
    }
  }
}

export default LNBitsWalletProvider;
