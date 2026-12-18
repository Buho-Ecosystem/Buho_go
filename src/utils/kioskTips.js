/**
 * The till's tip screen, as rules: what is offered on a bill, what each
 * choice adds, and how a customer's own total is keyed and read.
 *
 * Everything counts in the bill's own smallest unit: cents when the bill is
 * in the till's currency, sats when it was keyed in Bitcoin. The bill here is
 * what is left after a discount (utils/kioskMerchant), so every choice counts
 * from the discounted bill. A percentage, a round-up target and an own total
 * replace each other: one tip, never two.
 *
 * Pure: no store, no Vue, no formatting.
 */
import { roundUpTargets } from './roundUp.js';

/** What a till offers when the merchant named no percentages of their own. */
export const DEFAULT_TIP_PERCENTS = Object.freeze([5, 10, 15, 20]);

/** The whole unit in the bill's smallest unit: 100 cents, or 1000 sats standing in for it. */
export const wholeUnit = (fiat) => (fiat ? 100 : 1000);

/** The merchant's percentages, cleaned: positive, at most 100, no repeats, in their order; the defaults when none is left. */
export function tipPercents(values) {
  const valid = [...new Set((Array.isArray(values) ? values : []).map(Number))].filter((value) => Number.isFinite(value) && value > 0 && value <= 100);
  return valid.length ? valid : [...DEFAULT_TIP_PERCENTS];
}

/** A percentage of the bill, to the nearest smallest unit. */
export function percentTip(billUnits, percent) {
  return Math.round((billUnits * percent) / 100);
}

/**
 * What the screen offers on a bill.
 * @param {object} input
 * @param {number} input.billUnits the bill after a discount, in its smallest unit
 * @param {boolean} input.fiat cents (true) or sats
 * @param {number[]} [input.percents] the merchant's percentages
 * @param {boolean} [input.roundUp] whether round-up targets are offered
 * @returns {{ percents: { percent: number, tip: number }[], targets: number[] }}
 */
export function tipOffer({ billUnits, fiat, percents, roundUp = false }) {
  if (!(billUnits > 0)) return { percents: [], targets: [] };
  return {
    percents: tipPercents(percents).map((percent) => ({ percent, tip: percentTip(billUnits, percent) })),
    targets: roundUp ? roundUpTargets(billUnits, wholeUnit(fiat)) : [],
  };
}

/**
 * What a choice adds to the bill, in the bill's smallest unit.
 * @param {{ type: 'none' }|{ type: 'percent', percent: number }|{ type: 'roundup', index: number }|{ type: 'own', total: number }} choice
 * @param {{ billUnits: number, targets?: number[] }} bill
 */
export function tipOf(choice, { billUnits, targets = [] }) {
  if (choice?.type === 'percent') return percentTip(billUnits, choice.percent);
  if (choice?.type === 'roundup') return Math.max(0, (targets[choice.index] || 0) - billUnits);
  if (choice?.type === 'own') return Math.max(0, Math.round(choice.total) - billUnits);
  return 0;
}

/** Longest own total: eight digits before the mark, so a slip cannot key a fortune. */
const OWN_TOTAL_DIGITS = 8;

/**
 * The own-total display after one key. It only ever holds digits and, for a
 * fiat bill, at most one "." with two digits after it. 'del' removes the last
 * key. A key that would not fit changes nothing.
 */
export function keyOwnTotal(entry, key, fiat) {
  entry = String(entry || '');
  if (key === 'del') return entry.slice(0, -1);
  if (key === '.') return !fiat || entry.includes('.') ? entry : `${entry || '0'}.`;
  if (!/^\d$/.test(String(key))) return entry;
  const [whole, decimals] = entry.split('.');
  if (decimals !== undefined) return decimals.length >= 2 ? entry : entry + key;
  if (whole === '0') return String(key);
  return whole.length >= OWN_TOTAL_DIGITS ? entry : entry + key;
}

/** The own-total display read strictly, in the bill's smallest unit; 0 for anything that is not an amount. */
export function readOwnTotal(entry, fiat) {
  entry = String(entry || '');
  if (!(fiat ? /^\d{1,8}(\.\d{0,2})?$/ : /^\d{1,8}$/).test(entry)) return 0;
  if (!fiat) return Number(entry);
  const [whole, decimals = ''] = entry.split('.');
  return Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
}

/**
 * How a keyed own total stands against the bill: it has to be more than the
 * bill, or it is no tip. A tip larger than the bill itself is worth one
 * question (a slipped decimal looks exactly like that), never a refusal.
 */
export function ownTotalState(total, billUnits) {
  const tip = total - billUnits;
  return { valid: tip > 0, tip: Math.max(0, tip), unusual: tip > billUnits };
}
