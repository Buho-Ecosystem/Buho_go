import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSaleSnapshot, kioskDiscountSats, kioskReceiptFigures, normalizeKioskDiscount, emptyKioskMerchant, exportKioskBundle, formatKioskMoney, kioskCountLabel, kioskReceiptText, kioskSalesCsv, normalizeKioskDraft, normalizeKioskOrder, priceBasket, readKioskBundle } from '../kioskMerchant.js';
import { formatFiatAmount, formatNumber } from '../amountFormatting.js';

const sats = value => ({ id: `sats-${value}`, name: 'Amount', unit: 'sats', unitSats: value, qty: 1 });
const fiat = (id, priceMinor) => ({ id, name: 'Coffee', unit: 'fiat', priceMinor, currency: 'USD', qty: 1 });
const order = extra => ({ ...buildSaleSnapshot({ items: [sats(101)], currency: 'USD', rate: 100_000, walletId: 'wallet' }), id: 'sale', createdAt: 1, status: 'preparing', attempts: [], ...extra });

test('explicit tiny sats remain exact through pricing and backup', () => {
  for (const value of [1, 8, 10, 101]) {
    const priced = buildSaleSnapshot({ items: [sats(value)], currency: 'USD', walletId: 'wallet' });
    assert.equal(priced.totalSats, value);
    assert.equal(priced.totalMinor, null);
    const data = emptyKioskMerchant();
    data.orders.push(normalizeKioskOrder({ ...priced, id: `sale-${value}`, createdAt: 1, status: 'preparing', attempts: [] }));
    assert.equal(readKioskBundle(exportKioskBundle(data)).orders[0].totalSats, value);
  }
});

test('fiat subtotal is quoted once and immutable lines receive the remainder', () => {
  const priced = priceBasket([fiat('one', 1), fiat('two', 1), sats(8)], { currency: 'USD', rate: 60_000 });
  assert.equal(priced.baseSats, Math.floor(.02 / 60_000 * 100_000_000) + 8);
  assert.equal(priced.items.reduce((sum, item) => sum + item.lineSats, 0), priced.baseSats);
  assert.deepEqual(priced.items.map(item => item.lineSats), [17, 16, 8]);
  assert.equal(priced.subtotalMinor, 2);
});

test('invalid quotes and contradictory imported totals fail closed', () => {
  assert.throws(() => priceBasket([fiat('one', 100)], { rate: 0 }), { code: 'KIOSK_RATE_UNAVAILABLE' });
  assert.throws(() => normalizeKioskOrder(order({ baseSats: 102, totalSats: 102 })), { code: 'KIOSK_INVALID_DATA' });
  assert.throws(() => normalizeKioskOrder(order({ items: [sats(101)] })), { code: 'KIOSK_INVALID_DATA' });
  assert.throws(() => normalizeKioskOrder(order({ rate: Infinity })), { code: 'KIOSK_INVALID_DATA' });
  assert.throws(() => normalizeKioskOrder(order({ subtotalMinor: null, totalMinor: 0 })), { code: 'KIOSK_INVALID_DATA' });
  assert.throws(() => normalizeKioskDraft({ amountRaw: '2', amountUnit: 'fiat', currency: 'EUR' }, 'USD'), { code: 'KIOSK_INVALID_DATA' });
});

test('CSV keeps original units, sums once and escapes merchant formula text', () => {
  const sale = order({ items: undefined });
  const snapshot = buildSaleSnapshot({ items: [{ ...fiat('one', 100), name: '=SUM(1,2)', qty: 2 }, sats(101)], currency: 'USD', rate: 100_000, walletId: 'wallet', tipSats: 5, roundUpSats: 2 });
  Object.assign(sale, snapshot, { label: '@unsafe', duplicatePayment: true });
  const csv = kioskSalesCsv([sale]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=SUM(1,2)"'));
  assert.ok(csv.includes('"\'@unsafe"'));
  assert.equal(csv.split(`"${snapshot.totalSats}"`).length - 1, 1);
  assert.ok(csv.includes('"fiat","100",""'));
  assert.ok(csv.includes('"sats","","101"'));
});

test('shared integer fiat conversion avoids a one-sat underquote at decimal boundaries', () => {
  assert.equal(priceBasket([fiat('one', 21)], { currency: 'USD', rate: 100_000 }).baseSats, 210);
});

test('duplicate basket identities and altered quoted line prices are rejected', () => {
  assert.throws(() => normalizeKioskDraft({ items: [sats(8), sats(8)] }, 'USD'), { code: 'KIOSK_INVALID_DATA' });
  const sale = order(); sale.items[0].unitSats = 100;
  assert.throws(() => normalizeKioskOrder(sale), { code: 'KIOSK_INVALID_DATA' });
});

test('catalog hundredths remain visible for currencies whose locale usually hides decimals', () => {
  // Written by the app's one formatter (amountFormatting.spec.js proves the regions): always two decimals at the till.
  assert.equal(formatKioskMoney(125, 'JPY'), formatFiatAmount(1.25, 'JPY', { digits: 2 }));
  assert.equal(formatKioskMoney(125, 'USD'), formatFiatAmount(1.25, 'USD'));
});

test('a shared receipt is plain text with the sold lines, extras, total and the Bitcoin received', () => {
  const sale = { ...buildSaleSnapshot({ items: [{ ...fiat('coffee', 250), qty: 2 }], currency: 'USD', rate: 100_000, walletId: 'wallet', tipSats: 500 }), paidAt: 2 };
  const t = (key) => key;
  const money = (minor, currency) => formatKioskMoney(minor, currency);
  const bitcoin = (value) => `₿ ${value}`;
  assert.equal(kioskReceiptText(sale, { t, money, bitcoin, date: '16 Nov 2026, 17:07' }), [
    'Receipt', '16 Nov 2026, 17:07', '',
    `2 × Coffee  ${money(sale.items[0].lineMinor, 'USD')}`, '',
    `Items  ${money(sale.subtotalMinor, 'USD')}`,
    `Tip  ${money(sale.tipMinor, 'USD')}`, '',
    `Total  ${money(sale.totalMinor, 'USD')}`,
    `Paid in Bitcoin  ₿ ${sale.totalSats}`,
  ].join('\n'));
  assert.equal(kioskCountLabel(t, 1, '1 paid sale', '{n} paid sales'), '1 paid sale');
  assert.equal(kioskCountLabel((key, values) => key.replace('{n}', values.n), 10000, '1 paid sale', '{n} paid sales'), `${formatNumber(10000)} paid sales`);
});

test('a discount comes off the bill first, is kept apart in the sale, and a tip is added to what is left', () => {
  // A bill of 20.00 at 100,000 per bitcoin is 20,000 sats.
  const bill = { items: [fiat('one', 2000)], currency: 'USD', rate: 100_000, walletId: 'wallet' };
  const plain = buildSaleSnapshot(bill);
  assert.deepEqual([plain.baseSats, plain.discountSats, plain.discount, plain.totalSats, plain.totalMinor], [20_000, 0, null, 20_000, 2000], 'no discount: nothing changes');

  const five = buildSaleSnapshot({ ...bill, discount: { kind: 'percent', percent: 5 } });
  assert.deepEqual([five.discountSats, five.discountMinor, five.totalSats, five.totalMinor, five.subtotalMinor], [1000, 100, 19_000, 1900, 2000]);
  assert.deepEqual(five.discount, { kind: 'percent', percent: 5 });
  // With a tip of 1,900 sats (10 % of the discounted bill) on top.
  const tipped = buildSaleSnapshot({ ...bill, discount: { kind: 'percent', percent: 5 }, tipSats: 1900, tipPercent: 10 });
  assert.deepEqual([tipped.totalSats, tipped.totalMinor], [20_900, 2090]);

  const fixed = buildSaleSnapshot({ ...bill, discount: { kind: 'fixed', minor: 250 } });
  assert.deepEqual([fixed.discountSats, fixed.discountMinor, fixed.totalSats, fixed.totalMinor], [2500, 250, 17_500, 1750]);

  // The saved sale reads back as it was, and one whose figures were changed does not.
  const saved = { ...tipped, id: 'sale', createdAt: 1, status: 'preparing', attempts: [] };
  const read = normalizeKioskOrder(saved);
  assert.deepEqual([read.discountSats, read.discountMinor, read.discount, read.totalSats], [1000, 100, { kind: 'percent', percent: 5 }, 20_900]);
  assert.throws(() => normalizeKioskOrder({ ...saved, discountSats: 2000 }), /total does not match/);
  assert.throws(() => normalizeKioskOrder({ ...saved, discountMinor: 5 }), /frozen quote/);
  // A sale saved before discounts existed still reads.
  const { discount, discountSats, discountMinor, ...before } = { ...plain, id: 'old', createdAt: 1, status: 'preparing', attempts: [] };
  assert.equal(normalizeKioskOrder(before).discountSats, 0);

  // The receipt names it apart from the total, and the export carries it.
  const figures = kioskReceiptFigures(read, { money: (minor) => `€${(minor / 100).toFixed(2)}`, bitcoin: (value) => `₿${value}` });
  assert.deepEqual([figures.subtotal, figures.discount, figures.discountPercent, figures.tip, figures.total], ['€20.00', '€1.00', 5, '€1.90', '€20.90']);
  const text = kioskReceiptText(read, { t: (key) => key, money: (minor) => `€${(minor / 100).toFixed(2)}`, bitcoin: (value) => `₿${value}` });
  assert.match(text, /Items {2}€20\.00\nDiscount {2}-€1\.00\nTip {2}€1\.90/);
  assert.match(kioskSalesCsv([read]).split('\r\n')[1], /"100","1000",""$/);
  assert.match(kioskSalesCsv([normalizeKioskOrder(before)]).split('\r\n')[1], /"","",""$/);
});

test('a product\'s own discount lowers its line, and the shop\'s discount leaves that line alone', () => {
  const shop = { kind: 'percent', percent: 10 };
  const croissant = { ...fiat('croissant', 300), qty: 2, discount: { kind: 'percent', percent: 20 } };
  const coffee = fiat('coffee', 1000);
  const sale = buildSaleSnapshot({ items: [croissant, coffee], currency: 'USD', rate: 100_000, walletId: 'wallet', discount: shop });
  // Croissants: 2 × (3.00 less 20 %) = 4.80. Coffee: 10.00, and only it takes the shop's 10 %.
  assert.deepEqual(sale.items.map((item) => item.lineMinor), [480, 1000]);
  assert.deepEqual([sale.subtotalMinor, sale.discountMinor, sale.totalMinor], [1480, 100, 1380]);
  assert.deepEqual([sale.baseSats, sale.discountSats, sale.totalSats], [14_800, 1000, 13_800]);
  assert.equal(sale.items[0].priceMinor, 300, 'the line keeps the full price beside its discount');
  // Every line with its own discount: the shop's has nothing to take from, and names none.
  const marked = buildSaleSnapshot({ items: [croissant], currency: 'USD', rate: 100_000, walletId: 'wallet', discount: shop });
  assert.deepEqual([marked.discountSats, marked.discount, marked.totalMinor], [0, null, 480]);
  // A fixed shop discount is capped by the lines it may touch, not by the whole bill.
  const capped = buildSaleSnapshot({ items: [croissant, fiat('gum', 50)], currency: 'USD', rate: 100_000, walletId: 'wallet', discount: { kind: 'fixed', minor: 500 } });
  assert.deepEqual([capped.discountSats, capped.totalSats], [499, 4800 + 1]);
  // Stored and read back unchanged; the receipt and the export name the full price and what came off.
  const read = normalizeKioskOrder({ ...sale, id: 'sale', createdAt: 1, status: 'preparing', attempts: [] });
  assert.deepEqual(read.items[0].discount, { kind: 'percent', percent: 20 });
  const figures = kioskReceiptFigures(read, { money: (minor) => `€${(minor / 100).toFixed(2)}`, bitcoin: (value) => `₿${value}` });
  assert.deepEqual(figures.items, [{ unit: '€2.40', full: '€3.00', line: '€4.80' }, { unit: '€10.00', full: null, line: '€10.00' }]);
  const rows = kioskSalesCsv([read]).split('\r\n');
  assert.match(rows[1], /"60"$/);
  assert.match(rows[2], /""$/);
});

test('what counts as a discount, and how much it takes', () => {
  assert.deepEqual(normalizeKioskDiscount({ kind: 'percent', percent: '7.55' }), { kind: 'percent', percent: 7.6 }, 'one decimal');
  for (const none of [null, {}, { kind: 'percent', percent: 0 }, { kind: 'percent', percent: 100 }, { kind: 'percent', percent: -5 }, { kind: 'fixed', minor: 0 }, { kind: 'fixed', minor: 1.5 }, { kind: 'other', percent: 5 }]) {
    assert.equal(normalizeKioskDiscount(none), null, JSON.stringify(none));
  }
  assert.equal(kioskDiscountSats({ kind: 'percent', percent: 5 }, { baseSats: 20_000 }), 1000);
  assert.equal(kioskDiscountSats({ kind: 'percent', percent: 5 }, { baseSats: 7 }), 0, 'rounds to nothing on a tiny bill');
  // A fixed amount needs a price, and never takes the whole bill.
  assert.equal(kioskDiscountSats({ kind: 'fixed', minor: 250 }, { baseSats: 20_000, rate: 100_000 }), 2500);
  assert.equal(kioskDiscountSats({ kind: 'fixed', minor: 250 }, { baseSats: 20_000, rate: 0 }), 0);
  assert.equal(kioskDiscountSats({ kind: 'fixed', minor: 5000 }, { baseSats: 20_000, rate: 100_000 }), 19_999, 'at least one sat is left to charge');
  assert.equal(kioskDiscountSats({ kind: 'percent', percent: 50 }, { baseSats: 1 }), 0);
});
