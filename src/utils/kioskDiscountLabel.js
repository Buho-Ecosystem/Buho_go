/**
 * How a product's discount is written, for the catalog and the till's
 * product list: one place, so both say the same.
 */
import { normalizeScheduledDiscount, discountOffPrice, discountRunsAt } from './kioskDiscount.js';
import { formatPercent } from './amountFormatting.js';

/**
 * @param {{ priceMinor: number, currency: string, discount?: object }} product
 * @param {object} with_
 * @param {number|Date} with_.now the till's clock
 * @param {(minor: number, currency: string) => string} with_.money
 * @param {(key: string, values?: object) => string} with_.t
 * @param {string} with_.locale the app's language, for the date
 * @returns {null | { running: boolean, rate: string, full: string, price: string, when: string }}
 *   `rate` "20 %" or "0,50 €" (as the phone writes them); `full` the price without it; `price` the price
 *   with it; `when` "" for a discount that runs until switched off.
 */
export function productDiscountLabel(product, { now, money, t, locale }) {
  const discount = normalizeScheduledDiscount(product?.discount);
  if (!discount) return null;
  const when = discount.when;
  return {
    running: discountRunsAt(when, now),
    rate: discount.kind === 'percent' ? formatPercent(discount.percent) : money(discount.minor, product.currency),
    full: money(product.priceMinor, product.currency),
    price: money(product.priceMinor - discountOffPrice(discount, product.priceMinor), product.currency),
    when: !when ? ''
      : when.kind === 'until' ? t('until {time}', { time: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(when.until) })
        : t('{from} to {to}, every day', { from: when.from, to: when.to }),
  };
}
