/**
 * Breez SDK Spark — module singleton.
 *
 * Owns every piece of Breez state that must outlive a provider instance:
 *
 *  - The WASM init latch. The package's default export installs the
 *    IndexedDB storage globals and then loads the WASM module; it must run
 *    exactly once per app lifecycle, and only when the Breez engine is
 *    actually used (dynamic import keeps the ~12.8 MB module off the boot
 *    path entirely).
 *
 *  - The per-wallet instance registry with an init mutex. The direct Spark
 *    SDK dedupes live instances internally (getOrCreateWallet); Breez has no
 *    equivalent, and BuhoGO reconnects the same wallet from many call sites
 *    (startup, wallet switch, balance poll, self-heal). Without the registry
 *    every reconnect would leak an SDK instance, duplicate its event stream,
 *    and open a second handle on the same IndexedDB database — which the SDK
 *    forbids. Multiple *different* wallets may be live at once (internal
 *    every Spark wallet stays connected; kiosk can pin a non-active wallet); each
 *    gets its own storage database.
 *
 *  - One SDK event listener per instance, fanned out to any number of
 *    provider-level subscribers, so provider objects can be replaced freely
 *    without listener churn.
 *
 *  - Caches that must survive provider churn: invoice records (payment hash
 *    → expiry) and withdrawal fee-quote prepare responses.
 *
 * On web, `storageDir` is not a filesystem path — it becomes the IndexedDB
 * database name (plus a `<name>-tree` sibling). Created names are tracked in
 * localStorage so wallet deletion and full resets can remove them.
 */

import { BREEZ_API_KEY, BREEZ_LNURL_DOMAIN } from '../config/breez.js';
import { depositFeeLimit } from '../utils/breezPayments.js';
import { createSparkNetworkObserver } from '../utils/sparkNetwork.js';
import { sparkChainService } from './sparkChainService.js';

/**
 * Observes the SDK's own Spark traffic (the WASM uses the page's fetch).
 * The SDK resolves syncWallet and emits `synced` even when every request
 * failed, so this is the evidence a fresh sync and Spark health rest on.
 */
const networkObserver = createSparkNetworkObserver();
let fetchObserved = false;

function observeSparkFetch() {
  if (fetchObserved || typeof globalThis.fetch !== 'function') return;
  globalThis.fetch = networkObserver.wrap(globalThis.fetch);
  fetchObserved = true;
}

/** The Spark network observer, or null before the SDK was ever loaded. */
export function sparkNetwork() {
  return fetchObserved ? networkObserver : null;
}

const DB_NAMES_KEY = 'buhoGO_breez_dbs';

let sdkModulePromise = null;
let wasmInitPromise = null;
let loggingArmed = false;
/** Where the SDK's own log lines go: the support log, set once at boot (boot/support-log.js). */
let sdkLogSink = null;
/** @param {((entry: { level: string, line: string }) => void)|null} sink receives every line; it cleans what it keeps */
export function setSdkLogSink(sink) {
  sdkLogSink = typeof sink === 'function' ? sink : null;
}

/** walletId -> { sdk, listenerId, subscribers:Set<fn>, storageDir } */
const instances = new Map();
/** walletId -> in-flight acquire promise (init mutex) */
const initLocks = new Map();

/**
 * paymentHash -> { expiresAt (unix s), createdAt (unix s) }.
 * Persisted: the expiry judgment must survive an app reload, or a
 * reopened receive screen would poll an expired invoice forever and the
 * status scan would lose its time bound.
 */
const INVOICE_RECORDS_KEY = 'buhoGO_breez_invoices';
const INVOICE_RECORDS_MAX = 200;
const invoiceRecords = loadInvoiceRecords();

function loadInvoiceRecords() {
  try {
    const raw = JSON.parse(localStorage.getItem(INVOICE_RECORDS_KEY) || '[]');
    return new Map(Array.isArray(raw) ? raw : []);
  } catch (e) {
    return new Map();
  }
}

function saveInvoiceRecords() {
  try {
    localStorage.setItem(INVOICE_RECORDS_KEY, JSON.stringify([...invoiceRecords]));
  } catch (e) { /* persistence is best-effort */ }
}

/** `${walletId}:${quoteId}` -> { prepareResponse, amountSats, destinationAddress, expiresAt } */
const withdrawQuotes = new Map();
const WITHDRAW_QUOTES_MAX = 20;

async function loadSdkModule() {
  if (!sdkModulePromise) {
    const p = import('@breeztech/breez-sdk-spark');
    sdkModulePromise = p;
    // A rejected load must not be latched: on the web the module (and its
    // ~12.8 MB wasm) arrives over the network, and caching a one-off fetch
    // failure would permanently fail every later connect this session.
    p.catch(() => {
      if (sdkModulePromise === p) sdkModulePromise = null;
    });
  }
  return sdkModulePromise;
}

/**
 * Load the WASM module (once). Must complete before any other SDK call.
 */
export async function ensureWasmInit() {
  observeSparkFetch();
  const mod = await loadSdkModule();
  // Latch on the PROMISE, not a done-flag: the module's own init has no
  // in-flight guard, and a second concurrent instantiation would replace
  // the wasm binding under live handles. A rejection clears the latch: a
  // failed init leaves no live binding, so the next caller retries cleanly.
  if (!wasmInitPromise) {
    const p = typeof mod.default === 'function'
      ? mod.default()
      : Promise.resolve();
    wasmInitPromise = p;
    p.catch(() => {
      if (wasmInitPromise === p) wasmInitPromise = null;
    });
  }
  await wasmInitPromise;
  // The SDK's own log, up to and including debug, as its production guide
  // asks. Its lines carry invoices, hashes and addresses: the console gets
  // them in dev builds only, and the support log cleans every line it keeps.
  if (!loggingArmed && (sdkLogSink || import.meta.env?.DEV)) {
    loggingArmed = true;
    try {
      await mod.initLogging(
        {
          log: (entry) => {
            if (import.meta.env?.DEV) console.debug(`[breez:${entry.level}] ${entry.line}`);
            try {
              sdkLogSink?.(entry);
            } catch { /* a log line must never break the SDK */ }
          },
        },
        'debug'
      );
    } catch (e) {
      // Repeat initLogging calls (or an unsupported env) throw; ignore.
    }
  }
  return mod;
}

/**
 * Spark's published service status ('operational', 'degraded', 'partial',
 * 'major' or 'unknown'). Needs no wallet instance. The status is curated by
 * people, so it confirms an outage the app measured and never starts one.
 */
export async function getSparkStatus() {
  const mod = await ensureWasmInit();
  const result = await mod.getSparkStatus();
  return String(result?.status || 'unknown');
}

/** BuhoGO network name -> Breez Network. Breez supports mainnet/regtest only. */
function toBreezNetwork(network) {
  const key = String(network || 'MAINNET').toUpperCase();
  if (key === 'MAINNET') return 'mainnet';
  if (key === 'REGTEST') return 'regtest';
  throw new Error(`Breez engine does not support the ${key} network`);
}

/**
 * Chain lookups through several servers (services/sparkChainService). If
 * that cannot be set up, the SDK keeps its own single server.
 */
async function withSparkChainService(mod, builder, network) {
  const chainService = await sparkChainService(mod, toBreezNetwork(network)).catch(() => null);
  return chainService ? builder.withChainService(chainService) : builder;
}

function storageDirFor(walletId) {
  return `breez-${walletId}`;
}

function trackDbName(name) {
  try {
    const list = JSON.parse(localStorage.getItem(DB_NAMES_KEY) || '[]');
    if (!list.includes(name)) {
      list.push(name);
      localStorage.setItem(DB_NAMES_KEY, JSON.stringify(list));
    }
  } catch (e) { /* tracking is best-effort */ }
}

function untrackDbName(name) {
  try {
    const list = JSON.parse(localStorage.getItem(DB_NAMES_KEY) || '[]');
    const next = list.filter((n) => n !== name);
    localStorage.setItem(DB_NAMES_KEY, JSON.stringify(next));
  } catch (e) { /* ignore */ }
}

/**
 * How every Spark wallet of this app is set up. The SDK checks the shape when
 * the wallet is built and refuses all of them over one wrong field, so
 * services/__tests__/breezSdkContract.spec.js hands this to the real SDK.
 *
 * @param {object} mod      the initialised Breez SDK module
 * @param {string} network  'mainnet' | 'regtest'
 */
export function walletConfig(mod, network) {
  const config = mod.defaultConfig(network);
  config.apiKey = BREEZ_API_KEY;
  // Spark private mode from the first initialization onward; the provider
  // additionally re-asserts it per connect via updateUserSettings.
  config.privateEnabledDefault = true;
  // Disable SDK-side auto-claiming: BuhoGO's own deposit classifier is the
  // only claimer (fee disclosure + approval thresholds live in the app), and
  // a racing SDK claim would leave the app's claimed-registry unrecorded.
  // A 0-sat limit declines every automatic claim; explicit
  // claimDeposit({maxFee}) calls are unaffected.
  config.maxDepositClaimFee = depositFeeLimit(0);
  // Both guard the money when Spark's operators cannot be relied on, and the
  // SDK turns both on by itself. Stated so a changed default cannot drop them:
  // the emergency exit needs every leaf's pre-signed chain on this device, and
  // the fee ladder lets a watchtower defend a balance at the fees of the day.
  config.exitChainAutoFetchEnabled = true;
  config.watchtowerFeeLadderEnabled = true;
  if (BREEZ_LNURL_DOMAIN) config.lnurlDomain = BREEZ_LNURL_DOMAIN;
  return config;
}

/** A quiet instance that only asks for a Lightning address (readLightningAddress). */
export function addressLookupConfig(mod, network) {
  // The server preset also disables leaf/token optimization. Simply turning
  // off backgroundTasksEnabled on the client preset is rejected by the SDK.
  const config = mod.defaultServerConfig(network);
  config.apiKey = BREEZ_API_KEY;
  config.lnurlDomain = BREEZ_LNURL_DOMAIN || 'breez.tips';
  config.backgroundTasksEnabled = false;
  config.realTimeSyncServerUrl = undefined;
  config.maxDepositClaimFee = depositFeeLimit(0);
  return config;
}

async function buildInstance(walletId, { mnemonic, accountNumber, network }) {
  // The SDK itself refuses to build on mainnet without a key ("Missing
  // Breez API key", verified in-browser); fail before WASM init with a
  // message that names the fix.
  if (!BREEZ_API_KEY) {
    const err = new Error(
      'Breez engine needs an API key. Set VITE_BREEZ_API_KEY in .env.local and rebuild.'
    );
    err.code = 'BREEZ_API_KEY_MISSING';
    throw err;
  }

  const mod = await ensureWasmInit();

  const config = walletConfig(mod, toBreezNetwork(network));
  const storageDir = storageDirFor(walletId);

  // wasm-bindgen consumes the receiver handle on every builder step —
  // reassignment is mandatory, and withDefaultStorage returns a Promise.
  let builder = mod.SdkBuilder.new(config, {
    type: 'mnemonic',
    mnemonic,
    passphrase: undefined,
  });
  builder = builder.withAccountNumber(accountNumber);
  builder = await builder.withDefaultStorage(storageDir);
  builder = await withSparkChainService(mod, builder, network);
  const sdk = await builder.build();
  trackDbName(storageDir);

  const entry = { sdk, listenerId: null, subscribers: new Set(), storageDir };

  try {
    entry.listenerId = await sdk.addEventListener({
      onEvent: (event) => {
        for (const fn of entry.subscribers) {
          try {
            fn(event);
          } catch (e) {
            console.warn('[breez] event subscriber failed:', e?.message || e);
          }
        }
      },
    });
  } catch (e) {
    // A wallet without events still works (polling covers the contract);
    // never fail the connect over the listener.
    console.warn('[breez] addEventListener failed:', e?.message || e);
  }

  return entry;
}

async function teardownEntry(entry) {
  if (!entry) return;
  try {
    if (entry.listenerId) {
      await entry.sdk.removeEventListener(entry.listenerId);
    }
  } catch (e) { /* listener may already be gone */ }
  try {
    await entry.sdk.disconnect();
  } catch (e) {
    console.warn('[breez] disconnect failed:', e?.message || e);
  }
}

/**
 * Look at one Spark account of a recovery phrase without touching any real
 * wallet state: restore uses it to find the accounts a phrase has used and
 * to tell a Spark phrase from an Arkade one.
 *
 * Builds a throwaway instance in its own storage, waits for a bounded sync
 * so a funded account reports real numbers, then reads everything that
 * proves the account was used: balance, one payment, unclaimed on-chain
 * deposits and a registered Lightning address. Disconnects and deletes the
 * probe storage afterwards. Each secondary read is best effort; only the
 * build itself can fail the probe.
 *
 * @returns {Promise<{
 *   hasActivity: boolean, balance: number, transferCount: number,
 *   balanceSats: number, paymentCount: number, hasUnclaimedDeposit: boolean,
 *   lightningAddress: string|null, synced: boolean,
 * }>} `hasActivity`/`balance`/`transferCount` describe money movement only;
 *   the other fields are the evidence `isRestorableAccount` weighs.
 */
export async function probeAccountActivity(mnemonic, { accountNumber, network = 'MAINNET', syncTimeoutMs = 30000 } = {}) {
  const mod = await ensureWasmInit();

  if (!BREEZ_API_KEY) {
    throw new Error('Breez engine needs an API key. Set VITE_BREEZ_API_KEY in .env.local and rebuild.');
  }
  const config = walletConfig(mod, toBreezNetwork(network));

  // Unique per call: restore runs probes for several accounts in parallel,
  // and two instances must never share a storage database.
  const probeId = `probe-${accountNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let builder = mod.SdkBuilder.new(config, {
    type: 'mnemonic',
    mnemonic,
    passphrase: undefined,
  });
  builder = builder.withAccountNumber(accountNumber);
  builder = await builder.withDefaultStorage(storageDirFor(probeId));
  builder = await withSparkChainService(mod, builder, network);
  const sdk = await builder.build();

  try {
    let info;
    let synced = true;
    try {
      const pending = sdk.getInfo({ ensureSynced: true });
      pending.catch(() => {});
      info = await Promise.race([
        pending,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('probe sync timeout')), syncTimeoutMs)
        ),
      ]);
      // The SDK answers after a failed first sync too, and says so here.
      if (info?.lastSyncError) synced = false;
    } catch (e) {
      synced = false;
      info = await sdk.getInfo({});
    }
    const FAILED = Symbol('read failed');
    const payments = await sdk.listPayments({ limit: 1, sortAscending: false }).catch(() => FAILED);
    const deposits = await sdk.listUnclaimedDeposits({}).catch(() => FAILED);
    const address = await sdk.getLightningAddress().catch(() => FAILED);
    const read = (value) => (value === FAILED ? null : value);

    const balance = Number(info?.balanceSats ?? 0);
    const transferCount = read(payments)?.payments?.length || 0;
    return {
      hasActivity: balance > 0 || transferCount > 0,
      balance,
      transferCount,
      balanceSats: balance,
      paymentCount: transferCount,
      hasUnclaimedDeposit: (read(deposits)?.deposits?.length || 0) > 0,
      lightningAddress: read(address)?.lightningAddress || null,
      // A read that failed is not a read that found nothing.
      synced: synced && ![payments, deposits, address].includes(FAILED),
    };
  } finally {
    try { await sdk.disconnect(); } catch (e) { /* probe teardown is best-effort */ }
    await deleteWalletStorage(probeId);
  }
}

/**
 * Authoritative address lookup without the live SDK's cached registration.
 * getLightningAddress only contacts LNURL when its storage has never
 * recovered an address. A quiet, disposable instance gives that supported API
 * an empty cache. It never syncs balances, claims deposits, or joins the live
 * registry. The phrase exists only while constructing this instance.
 */
export async function lookupLightningAddress(mnemonic, { timeoutMs = 15000, ...options } = {}) {
  let timer;
  try {
    return await Promise.race([
      readLightningAddress(mnemonic, options),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Lightning address lookup timed out')), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

// A timed-out caller never receives a late result. The read is allowed to
// settle only so its disposable SDK and database can always be cleaned up.
async function readLightningAddress(mnemonic, { accountNumber, network = 'MAINNET', transfereePubkey }) {
  if (!BREEZ_API_KEY) throw new Error('Breez API key is missing');
  const mod = await ensureWasmInit();
  const config = addressLookupConfig(mod, toBreezNetwork(network));
  const id = `address-lookup-${crypto.randomUUID()}`;
  let sdk;
  try {
    let builder = mod.SdkBuilder.new(config, { type: 'mnemonic', mnemonic, passphrase: undefined });
    builder = builder.withAccountNumber(accountNumber);
    builder = await builder.withDefaultStorage(storageDirFor(id));
    sdk = await builder.build();
    const info = await sdk.getLightningAddress();
    if (!info) return null;
    // Authorization also reads the SDK cache. Produce it on this freshly
    // recovered instance, never on a live instance that may sign an old name.
    if (transfereePubkey) {
      return { ...info, transferAuthorization: await sdk.authorizeLightningAddressTransfer({ transfereePubkey }) };
    }
    return info;
  } finally {
    if (sdk) await sdk.disconnect().catch(() => {});
    await deleteWalletStorage(id);
  }
}

/**
 * Get (or build) the live SDK instance for a wallet. Deduped: a second
 * acquire for the same wallet returns the existing instance; concurrent
 * acquires share one in-flight build. `forceReinit` tears the instance down
 * first — the recovery path for a suspended/dead WASM SDK.
 *
 * @returns {Promise<{ sdk: object }>} the registry entry
 */
export async function acquire(walletId, { mnemonic, accountNumber, network, forceReinit = false }) {
  // Fast path: a live instance and nobody rebuilding it.
  if (!forceReinit && !initLocks.get(walletId) && instances.has(walletId)) {
    return instances.get(walletId);
  }

  // Serialize per wallet by CHAINING onto whatever is in flight - two
  // concurrent forceReinits must run one after the other, never both
  // tearing down and rebuilding against the same IndexedDB database.
  const prev = initLocks.get(walletId) || Promise.resolve();
  const work = prev
    .catch(() => { /* a failed predecessor doesn't poison the chain */ })
    .then(async () => {
      const existing = instances.get(walletId);
      if (existing && !forceReinit) return existing;
      if (existing) {
        instances.delete(walletId);
        await teardownEntry(existing);
      }
      const entry = await buildInstance(walletId, { mnemonic, accountNumber, network });
      // A rebuild adopts the old entry's subscriber Set (the same object, so
      // earlier unsubscribe closures stay valid). Without this, a self-heal
      // forceReinit would silently detach every live subscriber - an open
      // receive screen would keep waiting on events that now go nowhere.
      if (existing) entry.subscribers = existing.subscribers;
      instances.set(walletId, entry);
      return entry;
    });

  initLocks.set(walletId, work);
  try {
    return await work;
  } finally {
    if (initLocks.get(walletId) === work) initLocks.delete(walletId);
  }
}

/** The live entry, or null. Never builds. */
export function peek(walletId) {
  return instances.get(walletId) || null;
}

/**
 * Subscribe to SDK events for a wallet. Returns an unsubscribe function.
 * Safe to call for a wallet without a live instance (no-op unsubscribe).
 */
export function subscribe(walletId, handler) {
  const entry = instances.get(walletId);
  if (!entry) return () => {};
  entry.subscribers.add(handler);
  return () => entry.subscribers.delete(handler);
}

/**
 * Tear down a wallet's live instance (disconnect paths).
 *
 * Serialized through the same per-wallet chain as acquire(): a release that
 * raced an in-flight build used to no-op, and the build then registered a
 * live SDK the store believed was gone (leaked instance, duplicate event
 * stream, and storage deletion running under an open handle). Chained, the
 * release waits for the build and tears down whatever it produced.
 */
export async function release(walletId) {
  const prev = initLocks.get(walletId) || Promise.resolve();
  const work = prev
    .catch(() => { /* a failed predecessor doesn't poison the chain */ })
    .then(async () => {
      const entry = instances.get(walletId);
      if (!entry) return;
      instances.delete(walletId);
      await teardownEntry(entry);
    });

  initLocks.set(walletId, work);
  try {
    await work;
  } finally {
    if (initLocks.get(walletId) === work) initLocks.delete(walletId);
  }
}

/**
 * Permanently delete a wallet's Breez storage. The SDK derives the actual
 * IndexedDB database names from the storage dir (observed shape:
 * `<dir>/<network>/<hash>` plus a `-tree` sibling), so deletion enumerates
 * the databases and removes everything under the dir prefix. Call only on
 * wallet removal, after release(); a live handle would block deletion in
 * some browsers (best-effort either way).
 */
export async function deleteWalletStorage(walletId) {
  await release(walletId);
  const dir = storageDirFor(walletId);

  let names = [dir, `${dir}-tree`];
  try {
    if (typeof indexedDB.databases === 'function') {
      const all = await indexedDB.databases();
      names = all
        .map((db) => db.name)
        .filter((n) => n && (n === dir || n === `${dir}-tree` || n.startsWith(`${dir}/`)));
    }
  } catch (e) { /* enumeration unsupported — fall back to the literal names */ }

  for (const dbName of names) {
    try {
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(dbName);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    } catch (e) { /* best-effort */ }
  }
  untrackDbName(dir);
}

/**
 * Delete every tracked Breez database — full-reset paths (clearAll).
 */
export async function deleteAllStorage() {
  let names = [];
  try {
    names = JSON.parse(localStorage.getItem(DB_NAMES_KEY) || '[]');
  } catch (e) { /* ignore */ }
  for (const name of names) {
    const walletId = name.replace(/^breez-/, '');
    await deleteWalletStorage(walletId);
  }
  try { localStorage.removeItem(DB_NAMES_KEY); } catch (e) { /* ignore */ }
}

// ==========================================
// Churn-surviving caches
// ==========================================

/**
 * The SDK's single-key CPFP signer for the emergency exit's fee money. The
 * secret never enters this module's state: it is handed straight to WASM.
 */
export async function createCpfpSigner(secretKeyBytes) {
  const mod = await ensureWasmInit();
  return mod.singleKeyCpfpSigner(secretKeyBytes);
}

export function rememberInvoice(paymentHash, { expiresAt, createdAt }) {
  if (!paymentHash) return;
  invoiceRecords.set(paymentHash, { expiresAt, createdAt });
  if (invoiceRecords.size > INVOICE_RECORDS_MAX) {
    const oldest = invoiceRecords.keys().next().value;
    invoiceRecords.delete(oldest);
  }
  saveInvoiceRecords();
}

export function getInvoiceRecord(paymentHash) {
  return invoiceRecords.get(paymentHash) || null;
}

export function rememberWithdrawQuote(walletId, quoteId, data) {
  withdrawQuotes.set(`${walletId}:${quoteId}`, data);
  if (withdrawQuotes.size > WITHDRAW_QUOTES_MAX) {
    const oldest = withdrawQuotes.keys().next().value;
    withdrawQuotes.delete(oldest);
  }
}

export function getWithdrawQuote(walletId, quoteId) {
  return withdrawQuotes.get(`${walletId}:${quoteId}`) || null;
}
