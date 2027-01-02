/**
 * The transaction report, from "the user tapped Create" to a file in their
 * hands.
 *
 * The pieces are kept apart on purpose — `collect` knows nothing about
 * formats, `rows` knows nothing about wallets, `pdf` takes bytes and returns
 * bytes — and this is the only module that knows they belong together.
 *
 * Building the report happens once and produces `rows`; the format is chosen
 * afterwards. That ordering matters: gathering the history and looking up
 * historical rates is by far the slowest part, and a user who wants both a
 * PDF for their accountant and a CSV for their spreadsheet should not wait
 * through it twice.
 */

import { collectTransactions, filterForReport } from './collect.js';
import { txTimeMs } from './time.js';
import { createRateLookup, rateFromSnapshot, supportsCurrency } from './rates.js';
import { toReportRow, toCsv, toXml, summarise } from './rows.js';
import { MIME } from '../fileExport.js';

/** Where the report fonts and mark live. Shipped with the app rather than
 *  fetched from a CDN: a tax record is the last thing that should depend on
 *  a font server being reachable. */
const ASSETS = {
  regular: '/fonts/Manrope-Report-Regular.ttf',
  semibold: '/fonts/Manrope-Report-SemiBold.ttf',
  logo: '/buho-mark-512.png',
};

let assetCache = null;

async function loadBytes(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Fetched once per session; the files never change under us. */
async function loadAssets() {
  if (assetCache) return assetCache;
  const [regular, semibold] = await Promise.all([
    loadBytes(ASSETS.regular),
    loadBytes(ASSETS.semibold),
  ]);
  // A missing mark must never stop a report being produced.
  let logo = null;
  try {
    logo = await loadBytes(ASSETS.logo);
  } catch {
    logo = null;
  }
  assetCache = { fonts: { regular, semibold }, logo };
  return assetCache;
}

/** `buhogo-report-2026-01-01_2026-08-27.pdf` */
function filenameFor(meta, extension) {
  const from = (meta.periodFromIso || '').slice(0, 10);
  const to = (meta.periodToIso || '').slice(0, 10);
  const span = from && to ? `${from}_${to}` : (meta.generatedIso || '').slice(0, 10);
  return `buhogo-report-${span || 'export'}.${extension}`;
}

/**
 * Gather everything the report needs. The slow half of the feature.
 *
 * @param {object} input
 * @param {object[]} input.wallets    the wallets the user picked
 * @param {Record<string, object>} [input.providers] already-live, by wallet id
 * @param {(wallet) => Promise<object|null>} [input.connect] opens one that is not
 * @param {(raw, ctx) => object} input.normalize
 * @param {(txId: string, walletId: string) => object|null} [input.snapshotFor]
 *   the rate the app recorded at settlement, when it has one
 * @param {(txId: string, walletId: string) => string} [input.counterpartyFor]
 * @param {(txId: string, walletId: string) => string} [input.descriptionFor]
 *   what the payment link said, for a payment whose own record does not say
 * @param {string} input.currency
 * @param {string[]} [input.rateServers] Mempool API URLs to ask for historical
 *   rates, in order; the app's own default and fallback when left out
 * @param {{ fromMs: number|null, toMs: number|null }} input.period
 * @param {string} [input.locale]
 * @param {(p: object) => void} [input.onProgress]
 * @param {AbortSignal} [input.signal]
 * @returns {Promise<{ rows, summary, walletResults, meta }>}
 */
export async function buildReport({
  wallets,
  providers,
  connect,
  normalize,
  snapshotFor,
  counterpartyFor,
  descriptionFor,
  currency,
  rateServers,
  period = { fromMs: null, toMs: null },
  locale,
  onProgress,
  signal,
} = {}) {
  const cur = String(currency || '').toUpperCase();

  onProgress?.({ phase: 'collecting', done: 0, total: 1 });
  const collected = await collectTransactions({
    wallets, providers, connect, normalize, signal,
    onProgress: (p) => onProgress?.({ phase: 'collecting', ...p }),
  });

  const kept = filterForReport(collected.rows, period);

  // Per wallet, counted AFTER the period and status filters, so the figures
  // beside each wallet add up to the figure on the report. Counting what was
  // read instead put "500 transactions" next to a wallet in a report whose
  // own header said 214.
  const keptPerWallet = new Map();
  for (const tx of kept) {
    keptPerWallet.set(tx.walletId, (keptPerWallet.get(tx.walletId) || 0) + 1);
  }
  const walletResults = (collected.walletResults || []).map((r) => ({
    ...r,
    count: r.status === 'read' ? (keptPerWallet.get(r.id) || 0) : 0,
  }));

  // Rates second, and only for what survived the filter: looking one up for a
  // transaction outside the period would be work nobody asked for.
  const lookup = createRateLookup({ currency: cur, servers: rateServers });
  const rows = [];
  let done = 0;
  for (const tx of kept) {
    if (signal?.aborted) break;
    const ms = txTimeMs(tx);
    const rate = rateFromSnapshot(snapshotFor?.(tx.id, tx.walletId), cur)
      || await lookup.at(ms);
    rows.push(toReportRow(tx, {
      walletName: tx.walletName,
      rate,
      counterparty: counterpartyFor?.(tx.id, tx.walletId) || '',
      savedDescription: descriptionFor?.(tx.id, tx.walletId) || '',
      locale,
    }));
    done += 1;
    if (done % 10 === 0) onProgress?.({ phase: 'pricing', done, total: kept.length });
  }
  onProgress?.({ phase: 'pricing', done: rows.length, total: kept.length });

  const summary = summarise(rows);
  const generated = new Date();

  return {
    rows,
    summary,
    // Deliberately beside `meta` rather than inside it: `toXml` writes one
    // element per meta entry and stringifies the value, so an array of objects
    // in there becomes the literal text "[object Object]" in the file a user
    // hands to their bookkeeping software.
    walletResults,
    meta: {
      title: 'Transaction report',
      subtitle: 'BuhoGO',
      currency: cur,
      currencySupported: supportsCurrency(cur),
      walletsLabel: collected.readWallets.join(', '),
      periodFromIso: period.fromMs ? new Date(period.fromMs).toISOString() : '',
      periodToIso: period.toMs ? new Date(period.toMs).toISOString() : '',
      generatedIso: generated.toISOString(),
      readWallets: collected.readWallets,
      failedWallets: collected.failedWallets,
      truncatedWallets: collected.truncatedWallets,
      // Stated on the document itself, not just in the UI: whoever reads the
      // file later has no other way to know the picture is partial.
      failedNote: collected.failedWallets.length
        ? `${collected.failedWallets.join(', ')} could not be read, so no transactions from ${collected.failedWallets.length > 1 ? 'them' : 'it'} appear here.`
        : '',
      truncatedNote: collected.truncatedWallets.length
        ? `${collected.truncatedWallets.join(', ')} has more history than this report covers; the oldest transactions are not included.`
        : '',
    },
  };
}

/**
 * Turn a built report into one file, ready to save or share.
 *
 * Kept apart from handing the file over, so the user can save and share the
 * same document, or do either twice, without it being rendered again.
 *
 * @param {object} report from buildReport
 * @param {'pdf'|'csv'|'xml'} format
 * @returns {Promise<{ filename: string, data: string|Uint8Array, mimeType: string, title: string }>}
 */
export async function renderReport(report, format) {
  const meta = report?.meta || {};
  const filename = filenameFor(meta, format);
  const title = `BuhoGO report ${(meta.periodFromIso || meta.generatedIso || '').slice(0, 10)}`.trim();

  if (format === 'csv') {
    return { filename, data: toCsv(report.rows), mimeType: MIME.csv, title };
  }

  if (format === 'xml') {
    return { filename, data: toXml(report.rows, meta), mimeType: MIME.xml, title };
  }

  const { renderReportPdf } = await import('./pdf.js');
  const { fonts, logo } = await loadAssets();
  const periodLabel = meta.periodFromIso
    ? `${meta.periodFromIso.slice(0, 10)} to ${(meta.periodToIso || meta.generatedIso).slice(0, 10)}`
    : 'All transactions';
  const data = await renderReportPdf(
    { ...report, meta: { ...meta, periodLabel } },
    { fonts, logo: logo || undefined },
  );
  return { filename, data, mimeType: MIME.pdf, title };
}

export { standardPeriods } from './collect.js';
export { supportsCurrency, SUPPORTED_CURRENCIES } from './rates.js';
