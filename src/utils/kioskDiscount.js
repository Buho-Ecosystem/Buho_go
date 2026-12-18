/**
 * What a discount is at the till: a percentage or a fixed amount.
 *
 * There are two: the shop's, on a whole sale, and a product's own. A product
 * with a running discount of its own is sold at that price and the shop's
 * discount leaves it alone: one discount a line, never two
 * (utils/kioskMerchant builds the sale that way).
 *
 * Either may add `when`:
 *
 *   absent                                    it runs until switched off
 *   { kind: 'until', until: <ms> }            it runs up to that moment
 *   { kind: 'daily', from: 'HH:MM', to: 'HH:MM' }
 *                                             it runs every day between the
 *                                             two times, on the till's clock;
 *                                             "22:00 to 02:00" runs over midnight
 *
 * Pure: no store, no Vue. The clock is always passed in. The one figure it
 * writes is the form's own draft, in the phone's decimal mark.
 */
import { formatPaymentAmountDraft } from './paymentAmountInput.js';

/**
 * A discount the merchant gives on a sale: a percentage of the bill, or a
 * fixed amount in the till's currency. Null for none, and for anything that
 * is not a discount (a rate of zero, or the whole bill and more).
 * @returns {{ kind: 'percent', percent: number }|{ kind: 'fixed', minor: number }|null}
 */
export function normalizeKioskDiscount(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.kind === 'percent') {
    // Up to one decimal ("7.5 %"), and never the whole bill.
    const percent = Math.round(Number(value.percent) * 10) / 10;
    return percent > 0 && percent < 100 ? { kind: 'percent', percent } : null;
  }
  if (value.kind === 'fixed') {
    const minor = Number(value.minor);
    return Number.isSafeInteger(minor) && minor > 0 ? { kind: 'fixed', minor } : null;
  }
  return null;
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (time) => { const [, hours, minutes] = TIME_OF_DAY.exec(time); return Number(hours) * 60 + Number(minutes); };

/** When a product's discount runs, cleaned; null for "until switched off" and for anything unreadable. */
export function normalizeDiscountWhen(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.kind === 'until') {
    const until = Number(value.until);
    return Number.isSafeInteger(until) && until > 0 ? { kind: 'until', until } : null;
  }
  if (value.kind === 'daily') {
    const { from, to } = value;
    return TIME_OF_DAY.test(from) && TIME_OF_DAY.test(to) && from !== to ? { kind: 'daily', from, to } : null;
  }
  return null;
}

/** Whether a discount with this `when` runs at `now` (a Date or ms). */
export function discountRunsAt(when, now) {
  when = normalizeDiscountWhen(when);
  if (!when) return true;
  const moment = new Date(now);
  if (when.kind === 'until') return moment.getTime() < when.until;
  const minute = moment.getHours() * 60 + moment.getMinutes();
  const from = minutesOf(when.from), to = minutesOf(when.to);
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/**
 * A discount as the merchant set it, cleaned: `{ kind, percent | minor, when? }`, or null.
 * A `when` that was given but cannot be read makes the whole discount
 * unreadable: a markdown meant for an hour must never run all day.
 */
export function normalizeScheduledDiscount(value) {
  const discount = normalizeKioskDiscount(value);
  if (!discount) return null;
  if (value.when == null) return discount;
  const when = normalizeDiscountWhen(value.when);
  return when ? { ...discount, when } : null;
}

/** The discount that runs at `now`, without its `when`; null when there is none or it is not running. */
export function discountAt(scheduled, now) {
  const discount = normalizeScheduledDiscount(scheduled);
  if (!discount || !discountRunsAt(discount.when, now)) return null;
  const { when: _when, ...running } = discount;
  return running;
}

/** What a discount takes off one unit priced `priceMinor`, in the price's smallest unit. At least one is always left to pay. */
export function discountOffPrice(discount, priceMinor) {
  discount = normalizeKioskDiscount(discount);
  if (!discount || !(priceMinor > 1)) return 0;
  const wanted = discount.kind === 'percent' ? Math.round((priceMinor * discount.percent) / 100) : discount.minor;
  return Math.max(0, Math.min(wanted, priceMinor - 1));
}

/** What one unit of the product costs at `now`, in its smallest unit. */
export function productPriceAt(product, now) {
  return product.priceMinor - discountOffPrice(discountAt(product.discount, now), product.priceMinor);
}

// ── The form a merchant fills in ──

const pad = (value) => String(value).padStart(2, '0');
/** A moment as a `datetime-local` field holds it, on the till's clock. */
const localMoment = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/**
 * A discount as the form holds it: every field a string, so what
 * the merchant typed stays as typed. A saved figure is written with the
 * phone's decimal mark; the form reads either mark back.
 * `{ on, kind, value, when: 'always'|'until'|'daily', until, from, to }`
 */
export function discountDraftOf(discount) {
  discount = normalizeScheduledDiscount(discount);
  const when = discount?.when;
  return {
    on: !!discount,
    kind: discount?.kind || 'percent',
    value: !discount ? '' : formatPaymentAmountDraft(discount.kind === 'percent' ? String(discount.percent) : (discount.minor / 100).toFixed(2)),
    when: when?.kind || 'always',
    until: when?.kind === 'until' ? localMoment(when.until) : '',
    from: when?.kind === 'daily' ? when.from : '17:00',
    to: when?.kind === 'daily' ? when.to : '19:00',
  };
}

/**
 * The form read strictly. `{ discount }` (null when switched off), or
 * `{ error }` naming what is wrong: 'percent', 'amount', 'price' (a fixed
 * amount that is not below the product's price), 'until', 'past', 'times'.
 */
export function readDiscountDraft(draft, { priceMinor = 0, now = Date.now() } = {}) {
  if (!draft?.on) return { discount: null };
  const typed = String(draft.value ?? '').trim().replace(',', '.');
  let discount;
  if (draft.kind === 'fixed') {
    if (!/^\d+(\.\d{1,2})?$/.test(typed)) return { error: 'amount' };
    const [whole, decimals = ''] = typed.split('.');
    discount = normalizeKioskDiscount({ kind: 'fixed', minor: Number(whole) * 100 + Number(decimals.padEnd(2, '0')) });
    if (!discount) return { error: 'amount' };
    if (priceMinor > 0 && discount.minor >= priceMinor) return { error: 'price' };
  } else {
    discount = /^\d+(\.\d)?$/.test(typed) ? normalizeKioskDiscount({ kind: 'percent', percent: Number(typed) }) : null;
    if (!discount) return { error: 'percent' };
  }
  if (draft.when === 'until') {
    const until = new Date(draft.until).getTime();
    if (!Number.isFinite(until)) return { error: 'until' };
    if (until <= now) return { error: 'past' };
    return { discount: { ...discount, when: { kind: 'until', until } } };
  }
  if (draft.when === 'daily') {
    const when = normalizeDiscountWhen({ kind: 'daily', from: draft.from, to: draft.to });
    return when ? { discount: { ...discount, when } } : { error: 'times' };
  }
  return { discount };
}

/**
 * A basket as it is charged at `now`: every line of a product whose own
 * discount is running carries that discount; no other line carries one.
 * The basket itself never stores a discount, so a happy hour that ends
 * while the basket is open ends for that basket too.
 */
export function withProductDiscounts(items, products, now) {
  const running = new Map();
  for (const product of products || []) {
    const discount = discountAt(product.discount, now);
    if (discount) running.set(product.id, { discount, priceMinor: product.priceMinor });
  }
  return items.map((item) => {
    const { discount: _discount, ...plain } = item;
    const product = item.productId ? running.get(item.productId) : null;
    // Only a line still at the product's price: a basket saved before a price change keeps its own price.
    return product && item.unit === 'fiat' && item.priceMinor === product.priceMinor ? { ...plain, discount: product.discount } : plain;
  });
}
