/**
 * The amount keypad's rules (components/AmountKeypad.vue), kept free of Vue
 * so they can be tested on their own.
 *
 * The keypad edits a raw string in one unit at a time: whole sats, or fiat
 * with up to two decimals. The other unit is derived from the exchange rate
 * (fiat per bitcoin); without a rate there is only sats.
 */
import { fiatToSats as exactFiatToSats } from './fiatCurrencies.js';
import { keptAmount, switchAmountUnit } from './amountSwitch.js';

/** Longest raw input, so the amount stays readable on one line. */
export const KEYPAD_MAX_LENGTH = 12;

const SATS_PER_BTC = 100_000_000;

/** Fiat to whole sats, rounded down; 0 without a rate. */
export function fiatToSats(fiat, rate) {
  return exactFiatToSats(String(fiat), rate);
}

/** Sats to fiat; 0 without a rate. */
export function satsToFiat(sats, rate) {
  if (!rate || !(sats > 0)) return 0;
  return (sats / SATS_PER_BTC) * rate;
}

const unitOf = (fiat) => (fiat ? 'fiat' : 'sats');

/**
 * The sats a raw keypad value stands for. A value the keypad converted on a
 * unit switch stands for the amount typed before it (`kept`, see
 * utils/amountSwitch.js), not for its rounded conversion.
 */
export function keypadSats(value, { fiat, rate, kept = null }) {
  const typed = keptAmount(kept, { value, unit: unitOf(fiat) });
  if (typed) return typed.sats;
  return fiat ? fiatToSats(value, rate) : parseInt(value, 10) || 0;
}

/**
 * The raw value after one key:
 * - digits append, collapsing leading zeros ('0' then '5' is '5', but '0.5' stays)
 * - '000' (sats) appends three zeros
 * - '.' (fiat) adds the decimal point once
 * - 'del' removes the last character
 * Fiat keeps two decimals at most, and the value never grows past
 * KEYPAD_MAX_LENGTH.
 */
export function applyKeypadKey(value, key, { fiat }) {
  if (key === 'del') return value.slice(0, -1);
  if (key === '.') return !fiat || value.includes('.') ? value : `${value || '0'}.`;
  if (!/^(?:[0-9]|000)$/.test(String(key))) return value;
  if (value.length >= KEYPAD_MAX_LENGTH) return value;
  if (fiat && value.includes('.') && value.split('.')[1].length >= 2) return value;

  let next = value + key;
  while (next.length > 1 && next.startsWith('0') && !next.startsWith('0.')) next = next.slice(1);
  return next.slice(0, KEYPAD_MAX_LENGTH);
}

/**
 * Switch the unit typed in. The amount stays the same: the value is converted
 * (sats round down, fiat keeps two decimals), and switching back without an
 * edit restores exactly what was typed (`kept`: pass back what the last
 * switch returned). Null when a conversion is needed and there is no rate.
 *
 * @returns {{ value: string, fiat: boolean, sats: number, kept: object|null }|null}
 */
export function swapKeypadUnit(value, { fiat, rate, exactSats = null, kept = null }) {
  const unit = unitOf(fiat);
  const next = unitOf(!fiat);
  const typed = keptAmount(kept, { value, unit });
  const usableRate = Number.isFinite(Number(rate)) && Number(rate) > 0;
  // Going back to what was typed needs no rate, and neither does leaving an
  // empty fiat field for sats. A nonzero value never becomes zero simply
  // because its price is unavailable.
  if (!usableRate && typed?.unit !== next) {
    return fiat && !(Number(value) > 0) && !(exactSats > 0)
      ? { value: '', fiat: false, sats: 0, kept: null }
      : null;
  }
  const sats = typed?.sats ?? exactSats ?? keypadSats(value, { fiat, rate });
  if (!Number.isSafeInteger(sats) || sats < 0) return null;
  const written = (amount) => (next === 'sats' ? String(amount) : satsToFiat(amount, rate).toFixed(2));
  const switched = switchAmountUnit({ value, unit, sats, kept: typed }, next, written);
  return { value: switched.value, fiat: !fiat, sats, kept: switched.kept };
}

/** "1234567.5" becomes "1,234,567.5": groups the whole part, keeps the typed decimals. */
export function groupFiatInput(value, locale = 'en-US') {
  if (!value) return '0';
  const [whole, decimals] = String(value).split('.');
  const grouped = Number(whole || 0).toLocaleString(locale);
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === 'decimal')?.value || '.';
  return decimals !== undefined ? `${grouped}${separator}${decimals}` : grouped;
}
