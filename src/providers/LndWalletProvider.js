import { Invoice } from '@getalby/lightning-tools';
import { WalletProvider } from './WalletProvider.js';
import { nodeRequest } from '../services/nodeHttp.js';
import { nodeCredentials } from '../services/nodeCredentials.js';
import { nodeAuthority } from '../utils/lndConnect.js';
import { verifiedPreimage, hashHex, hexBytes, safeAmount, toBase64 } from '../utils/lndCodec.js';
import { invoiceMsat, invoiceSats } from '../utils/lightningInvoice.js';
import { nodeHistory, invoiceRow, nodeRowId, outgoingRow, paymentAmounts } from '../utils/lndHistory.js';
import { lndFeeLimit } from '../utils/payingWallets.js';
import { canReadNodeChannels, nodeChannelList, channelSummary, maxNodePayment } from '../utils/nodeChannels.js';
import { lndAccess } from '../utils/lndMacaroon.js';
import { PAYMENT_FAILED, unconfirmedPayment } from '../utils/paymentOutcome.js';
import { NODE_SEND_DEADLINE_MS } from '../utils/openSends.js';

const failure = (code) => Object.assign(new Error(code), { code });

// Transport failures the native layer only reports when nothing reached the node:
// the request was refused before connecting, or the node's certificate was.
const NOT_DISPATCHED = new Set(['NODE_TLS_ERROR', 'NODE_INVALID_ARGUMENT', 'NODE_NATIVE_ONLY']);
function transportFailure(error, trust) {
  const code = typeof error?.code === 'string' && error.code.startsWith('NODE_') ? error.code : 'NODE_NETWORK_ERROR';
  if (!NOT_DISPATCHED.has(code)) return failure(code);
  // A pinned node that presents another certificate changed it; say so from the first request.
  const named = code === 'NODE_TLS_ERROR' && trust?.mode === 'pin' ? 'NODE_CERT_CHANGED' : code;
  return Object.assign(failure(named), { rejectedBeforeDispatch: true });
}

// Failures that change what the wallet can do until the owner acts or the node is back.
const KEY_OR_CERTIFICATE = new Set(['NODE_TLS_ERROR', 'NODE_CERT_CHANGED', 'NODE_ACCESS_DENIED']);
const CONNECTION_SIGNALS = new Set([...KEY_OR_CERTIFICATE, 'NODE_TIMEOUT', 'NODE_NETWORK_ERROR', 'NODE_UNREACHABLE']);

// Convert a node error to a fixed code. Node-supplied text can echo the original request.
function rpcFailure(status, detail) {
  const message = String(detail?.message ?? detail?.error ?? '').toLowerCase();
  if (status === 404 && /payment (?:isn't|is not) initiated/.test(message)) return failure('NODE_NEVER_SENT');
  // A node that never created an invoice words it differently.
  if (status === 404 && /unable to locate invoice|invoice not found|no existing invoices/.test(message))
    return failure('NODE_INVOICE_MISSING');
  if (status === 409 || /already paid|already exists|in transition|already in flight/.test(message))
    return failure('NODE_ALREADY_SENT');
  if (status === 403 || Number(detail?.code) === 7 || /permission denied/.test(message))
    return Object.assign(failure('NODE_METHOD_DENIED'), { rejectedBeforeDispatch: status === 403 });
  if (status === 401 || Number(detail?.code) === 16 || /macaroon/.test(message))
    return Object.assign(failure('NODE_ACCESS_DENIED'), { rejectedBeforeDispatch: status === 401 });
  return failure('NODE_RPC_ERROR');
}

function readBody(response, streamed) {
  let records;
  try {
    records = streamed
      ? response.body
          .trim()
          .split(/\r?\n/)
          .map((line) => JSON.parse(line))
      : [JSON.parse(response.body)];
  } catch {
    throw rpcFailure(response.status, null);
  }
  if (response.status < 200 || response.status >= 300)
    throw rpcFailure(response.status, records[0]?.error?.message ? records[0].error : records[0]);
  for (const record of records) {
    if (!record || typeof record !== 'object') throw failure('NODE_INVALID_RESPONSE');
    if (record.error) throw rpcFailure(response.status, record.error);
  }
  const last = records[records.length - 1];
  return streamed ? last.result : last;
}

async function paymentResult(payment, expectedHash, expectedMsat) {
  if (!payment || hashHex(payment.payment_hash) !== expectedHash) throw failure('NODE_INVALID_RESPONSE');
  if (payment.status === 'FAILED') return { status: 'failed', reason: payment.failure_reason };
  if (payment.status !== 'SUCCEEDED') return { status: 'pending' };
  const { amount, amountMsat, fee } = paymentAmounts(payment);
  if (expectedMsat != null && amountMsat !== expectedMsat) throw failure('NODE_INVALID_RESPONSE');
  const preimage = verifiedPreimage(payment.payment_preimage, expectedHash);
  if (!preimage) throw failure('NODE_INVALID_RESPONSE');
  return { status: 'completed', id: nodeRowId('send', expectedHash), paymentHash: expectedHash, preimage, amount, fee };
}

export class LndWalletProvider extends WalletProvider {
  #key = null;
  #generation = 0;
  #nextPage = {};
  constructor(walletId, data, { request = nodeRequest, credentials = nodeCredentials } = {}) {
    super(walletId, data);
    this.request = request;
    this.credentials = credentials;
    this.origin = nodeAuthority(data.host, data.port);
    this.trust = null;
    this.access = lndAccess(data.permissions);
  }
  getType() {
    return 'lnd';
  }
  async rpc(path, { body, streamed = false, unauthenticated = false, timeoutMs = 10000, longRunning = false } = {}) {
    if (!unauthenticated && !this.#key) throw failure('NODE_RECONNECT');
    if (!unauthenticated && this.walletData.expiresAt != null && Date.now() >= this.walletData.expiresAt) {
      this.onConnectionError?.('NODE_KEY_EXPIRED');
      throw failure('NODE_KEY_EXPIRED');
    }
    const headers = { accept: 'application/json' };
    if (!unauthenticated) headers['grpc-metadata-macaroon'] = this.#key;
    if (body !== undefined) headers['content-type'] = 'application/json';
    try {
      let result;
      try {
        result = await this.request({
          url: this.origin + path,
          trust: this.trust,
          method: body === undefined ? 'GET' : 'POST',
          headers,
          timeoutMs,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch (error) {
        throw transportFailure(error, this.trust);
      }
      return readBody(result, streamed);
    } catch (error) {
      // A payment can stay on its way past any timeout: its silence says nothing about reach.
      const reach = longRunning ? KEY_OR_CERTIFICATE : CONNECTION_SIGNALS;
      if (reach.has(error.code)) this.onConnectionError?.(error.code);
      throw error;
    }
  }
  async connect() {
    this.disconnect();
    const generation = this.#generation;
    try {
      const credentials = await this.credentials(this.walletId, this.walletData);
      if (generation !== this.#generation || !credentials?.macaroon) throw failure('NODE_RECONNECT');
      this.trust = Object.freeze({ ...credentials.trust });
      const state = await this.rpc('/v1/state', { unauthenticated: true });
      if (state.state !== 'SERVER_ACTIVE') throw failure('NODE_NOT_READY');
      if (generation !== this.#generation) throw failure('NODE_RECONNECT');
      this.#key = credentials.macaroon;
      if (this.walletData.permissions?.includes('info:read')) {
        const info = await this.rpc('/v1/getinfo');
        if (!info.synced_to_chain) throw failure('NODE_NOT_READY');
        if (!/^0\.(?:2[0-9]|[3-9]\d)\.|^[1-9]\d*\./.test(info.version || ''))
          throw failure('NODE_UPDATE_REQUIRED');
        this.info = {
          alias: info.alias,
          pubkey: info.identity_pubkey,
          network: info.chains?.[0]?.network,
          version: info.version,
          lightningAddress: null,
        };
      } else if (this.access.balance) await this.rpc('/v1/balance/channels');
      else if (this.access.lookup) await this.rpc('/v1/invoices?num_max_invoices=1');
      else throw failure('NODE_INSUFFICIENT_ACCESS');
      if (generation !== this.#generation) throw failure('NODE_RECONNECT');
      this.isConnected = true;
    } catch (error) {
      if (generation === this.#generation) this.disconnect();
      throw error;
    }
  }
  disconnect() {
    this.#generation++;
    this.isConnected = false;
    this.#nextPage = {};
    this.#key = null;
    this.info = null;
  }
  async getInfo() {
    return this.info || { alias: this.walletData.name || '', lightningAddress: null };
  }
  async getBalance() {
    const balance = await this.rpc('/v1/balance/channels');
    return {
      balance: safeAmount(balance.local_balance?.sat),
      pending: safeAmount(balance.pending_open_local_balance?.sat ?? '0'),
    };
  }
  async readNodeChannels() {
    if (!canReadNodeChannels(this.walletData)) throw failure('NODE_INSUFFICIENT_ACCESS');
    const [open, pending] = await Promise.all([
      this.rpc('/v1/channels?peer_alias_lookup=true'),
      this.rpc('/v1/channels/pending'),
    ]);
    return [open.channels, pending];
  }
  async channelLimits() {
    if (!canReadNodeChannels(this.walletData)) return null;
    return channelSummary(...await this.readNodeChannels());
  }
  async listChannels() {
    return nodeChannelList(...await this.readNodeChannels());
  }
  async checkLimit(direction, amount) {
    const limits = await this.channelLimits();
    if (!limits) return;
    const maximum = direction === 'send' ? maxNodePayment(limits.send) : limits.receive;
    if (amount > maximum) {
      const code = direction === 'send' ? 'NODE_SEND_LIMIT' : 'NODE_RECEIVE_LIMIT';
      throw Object.assign(failure(code), { limitSats: maximum, neverSent: true });
    }
  }
  async createInvoice({ amount, description = '', expiry = 3600 }) {
    if (!this.access.receive) throw failure('NODE_INSUFFICIENT_ACCESS');
    const value = safeAmount(amount);
    if (!value || !Number.isSafeInteger(expiry) || expiry < 1) throw failure('NODE_INVALID_INVOICE');
    await this.checkLimit('receive', value);
    const row = await this.rpc('/v1/invoices', {
      body: { value: String(value), memo: description, expiry: String(expiry) },
    });
    const decoded = new Invoice({ pr: row.payment_request });
    const hash = hashHex(row.r_hash);
    if (hashHex(decoded.paymentHash) !== hash || decoded.satoshi !== value)
      throw failure('NODE_INVALID_INVOICE');
    return {
      paymentRequest: row.payment_request,
      paymentHash: hash,
      expiresAt: decoded.timestamp + (decoded.expiry ?? expiry),
    };
  }
  async payInvoice({ invoice, amountSats, feeLimitSats }) {
    if (!this.isConnected || !this.access.send) throw failure('NODE_INSUFFICIENT_ACCESS');
    const decoded = new Invoice({ pr: invoice });
    const hash = hashHex(decoded.paymentHash);
    const fixed = invoiceSats(decoded);
    const amount = fixed || safeAmount(amountSats);
    if (!amount || (fixed && amountSats != null && fixed !== safeAmount(amountSats)))
      throw Object.assign(failure('NODE_INVALID_AMOUNT'), { neverSent: true });
    const fee = lndFeeLimit(amount);
    if (feeLimitSats == null || safeAmount(feeLimitSats) < fee) {
      throw Object.assign(failure('NODE_FEE_LIMIT_CHANGED'), { neverSent: true });
    }
    const body = {
      payment_request: invoice,
      fee_limit_sat: String(fee),
      timeout_seconds: 60,
      max_parts: 16,
      no_inflight_updates: true,
    };
    if (!fixed) body.amt = String(amount);
    const expectedMsat = fixed ? BigInt(safeAmount(invoiceMsat(decoded))) : BigInt(amount) * 1000n;
    if (!this.#key) throw failure('NODE_RECONNECT');
    if (this.walletData.expiresAt != null && Date.now() >= this.walletData.expiresAt)
      throw failure('NODE_ACCESS_DENIED');
    try { await this.checkLimit('send', amount); }
    catch (error) { throw Object.assign(error, {neverSent:true}); }
    let result;
    try {
      const record = await this.rpc('/v2/router/send', { body, streamed: true, timeoutMs: NODE_SEND_DEADLINE_MS, longRunning: true });
      result = await paymentResult(record, hash, expectedMsat);
    } catch (error) {
      if (error.rejectedBeforeDispatch || error.code === 'NODE_RECONNECT') throw error;
      if (error.code !== 'NODE_ALREADY_SENT')
        throw unconfirmedPayment('Payment not confirmed', { paymentHash: hash });
      try {
        result = await this.outgoingPayment(hash, expectedMsat);
      } catch {
        throw unconfirmedPayment('Payment not confirmed', { paymentHash: hash });
      }
    }
    if (result.status === 'failed')
      throw Object.assign(failure(PAYMENT_FAILED), { paymentHash: hash, reason: result.reason });
    if (result.status !== 'completed')
      throw unconfirmedPayment('Payment not confirmed', { paymentHash: hash });
    return result;
  }
  async outgoingPayment(paymentHash, expectedMsat) {
    if (!this.access.history) throw failure('NODE_TRACK_UNAVAILABLE');
    const hash = hashHex(paymentHash);
    try {
      const row = await this.rpc(this.trackPath(hash), { streamed: true });
      return await paymentResult(row, hash, expectedMsat);
    } catch (error) {
      if (error.code === 'NODE_NEVER_SENT') return { status: 'never_sent' };
      throw error;
    }
  }
  async lookupInvoice(paymentHash, { strict = false } = {}) {
    const hash = hashHex(paymentHash);
    try {
      const row = await this.rpc('/v1/invoice/' + hash);
      if (hashHex(row.r_hash) !== hash) throw failure('NODE_INVALID_RESPONSE');
      let preimage = null;
      if (row.state === 'SETTLED' && row.r_preimage && !row.is_amp) {
        preimage = verifiedPreimage(row.r_preimage, hash);
        if (!preimage) throw failure('NODE_INVALID_RESPONSE');
      }
      return {
        paid: row.state === 'SETTLED',
        paymentHash: hash,
        amount: safeAmount(row.amt_paid_sat),
        preimage,
        settledAt: safeAmount(row.settle_date),
      };
    } catch (error) {
      if (error.code === 'NODE_INVOICE_MISSING') return { paid: false };
      if (strict) throw error;
      return { paid: false, unknown: true };
    }
  }

  async getTransactions({ limit = 50, offset = 0, invoicesOnly = false } = {}) {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 10000 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw failure('NODE_INVALID_PAGE');
    const list = invoicesOnly ? 'invoices' : 'all';
    const cached = this.#nextPage[list];
    const page = offset && cached?.offset === offset ? cached : null;
    delete this.#nextPage[list];
    const generation = this.#generation;
    const stream = page?.stream || nodeHistory((path) => this.rpc(path), this.access, Math.min(limit, 100), invoicesOnly);
    if (!page) {
      for (let skipped = 0; skipped < offset; skipped++) if ((await stream.next()).done) return [];
    }
    const rows = [];
    while (rows.length < limit) {
      const entry = await stream.next();
      if (entry.done) break;
      rows.push(entry.value);
    }
    if (generation !== this.#generation) throw failure('NODE_RECONNECT');
    if (rows.length === limit) this.#nextPage[list] = { offset: offset + limit, stream };
    return rows;
  }
  async listPayments(options) {
    return this.getTransactions(options);
  }
  async getPayment(paymentHash, direction = null) {
    const hash = hashHex(paymentHash);
    if (this.access.lookup && direction !== 'send') {
      try {
        const invoice = await this.rpc('/v1/invoice/' + hash);
        if (hashHex(invoice.r_hash) !== hash) throw failure('NODE_INVALID_RESPONSE');
        return invoiceRow(invoice);
      } catch (error) {
        if (error.code !== 'NODE_INVOICE_MISSING') throw error;
      }
    }
    if (direction === 'receive') return null;
    if (!this.access.history) throw failure('NODE_TRACK_UNAVAILABLE');
    try {
      const row = await this.rpc(this.trackPath(hash), { streamed: true });
      if (hashHex(row.payment_hash) !== hash) throw failure('NODE_INVALID_RESPONSE');
      return outgoingRow(row);
    } catch (error) {
      if (error.code === 'NODE_NEVER_SENT') return null;
      throw error;
    }
  }
  trackPath(hash) {
    // The REST gateway accepts the URL-safe alphabet and requires the padding.
    const encoded = toBase64(hexBytes(hash)).replace(/\+/g, '-').replace(/\//g, '_');
    return '/v2/router/track/' + encodeURIComponent(encoded);
  }
}
