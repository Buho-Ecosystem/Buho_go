import { FIXED_SPARK_INVOICE as sparkInvoice } from '../../../scripts/fixtures/sparkRequests.mjs';
import { strict as assert } from 'node:assert';
import { canonicalLnurl } from '../addressUtils.js';
import {
  MAX_CLIPBOARD_LENGTH,
  classifyDestination,
  fingerprint,
  createClipboardOfferMemory,
  isSuggestibleDestination,
  normalizeDestination,
  offerLabelKey,
  offerDetail,
} from '../clipboardSuggestion.js';

const npub = 'npub1az708q3kd9zy6z6f44zav5ygvdwelkzspf6mtusttx47lft2z38sghk0w7';

// Standalone and Bitcoin QR invoices can reach the Spark wallet even if
// a different wallet is currently active. Keep the signed value verbatim.
for (const input of [sparkInvoice, 'spark:' + sparkInvoice, 'lightning:' + sparkInvoice, 'bitcoin:?spark=' + sparkInvoice]) {
  assert.equal(normalizeDestination(input, 'nwc').cleaned, sparkInvoice);
  assert.equal(classifyDestination(input, 'nwc'), 'spark_invoice');
  assert.equal(offerLabelKey(input, 'spark'), 'Copied payment request');
  assert.equal(isSuggestibleDestination(input, 'nwc', type => type === 'spark_invoice'), true);
}
assert.equal(classifyDestination('spark:alice@example.com', 'spark'), 'unknown');

// Wrappers come off before classification, for every wallet type.
assert.equal(classifyDestination('lightning:alice@example.com', 'spark'), 'lightning_address');
assert.equal(classifyDestination('  alice@example.com  ', null), 'lightning_address');
assert.equal(classifyDestination('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'spark'), 'bitcoin_address');
assert.equal(classifyDestination('just some words', 'spark'), 'unknown');
assert.equal(classifyDestination('', 'spark'), 'unknown');
assert.deepEqual(normalizeDestination('lnurl:alice@example.com', 'nwc'), { cleaned: 'alice@example.com', bip21: null });

// Payable rails are offered, identities are always offered, noise never is.
assert.equal(isSuggestibleDestination('alice@example.com', 'spark'), true);
assert.equal(isSuggestibleDestination('alice@example.com', 'nwc'), true);
assert.equal(isSuggestibleDestination(npub, 'spark'), true);
assert.equal(isSuggestibleDestination(`nostr:${npub}`, 'lnbits'), true);
assert.equal(isSuggestibleDestination('just some words', 'spark'), false);
assert.equal(isSuggestibleDestination('', 'spark'), false);
assert.equal(isSuggestibleDestination('a'.repeat(MAX_CLIPBOARD_LENGTH + 1), 'spark'), false);

// The strip names the thing in the app's own words, never the rail.
assert.equal(offerLabelKey('alice@example.com', 'spark'), 'Copied address');
assert.equal(offerLabelKey('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'spark'), 'Copied payment address');
assert.equal(offerLabelKey('LNURL1DP68GURN8GHJ7MRWW4EXCTNXD9SHG6NPVCHXXMMD9AKXUATJDSKHQCTED', 'spark'), 'Payment link');
assert.equal(offerLabelKey(`nostr:${npub}`, 'spark'), 'Copied Nostr profile');
assert.equal(offerLabelKey('+254712345678', 'spark'), 'Copied phone number');
// A copied `tel:` link is the phone number it calls: offered as one when a
// payout service takes it, not offered at all when none does.
assert.equal(offerLabelKey('tel:+254712345678', 'spark'), 'Copied phone number');
assert.equal(isSuggestibleDestination('tel:+254712345678', 'spark'), true);
assert.equal(isSuggestibleDestination('tel:+12125551212', 'spark'), false);
assert.equal(isSuggestibleDestination('tel:+254712345678;ext=1', 'spark'), false);
assert.equal(isSuggestibleDestination('tel:0712345678', 'spark'), false, 'a local link that does not say its country');

// The host is decoded from the payment, never from a wrapping site's URL.
const payLink = canonicalLnurl('https://shop.example/pay?private=123');
for (const value of [payLink, 'lightning:' + payLink.toUpperCase(), 'https://other.example/?lightning=' + payLink, 'lnurlp://shop.example/pay']) {
  assert.equal(offerLabelKey(value, 'spark'), 'Copied link');
  assert.equal(offerDetail(value, 'spark'), 'shop.example');
}
for (const invalid of ['lnurl1bad', 'lnurlp://abc@shop.example/pay']) {
  assert.equal(offerLabelKey(invalid, 'spark'), 'Payment link');
  assert.equal(offerDetail(invalid, 'spark'), '');
}
assert.equal(offerDetail('lightning:alice@example.com', 'spark'), 'alice@example.com');
for (const value of ['spark1pgssy7', 'ark1qq4hfs', 'bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.1']) {
  assert.equal(offerLabelKey(value, 'spark'), 'Copied payment address');
  assert.equal(offerDetail(value, 'spark'), '');
}

// Only fingerprints reach storage; session memory survives storage failure.
const store = new Map();
const storage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
};
const memory = createClipboardOfferMemory(storage);
assert.equal(memory.hasBeenOffered('alice@example.com'), false);
memory.rememberOffered('alice@example.com');
assert.equal(memory.hasBeenOffered('alice@example.com'), true);
assert.equal(createClipboardOfferMemory(storage).hasBeenOffered('alice@example.com'), true);
assert.equal(memory.hasBeenOffered('bob@example.com'), false);
assert.ok(![...store.values()].some((value) => value.includes('example.com')));
assert.match(fingerprint('alice@example.com'), /^[0-9a-f]{8}$/);

// Observing a different clipboard is separate from displaying a payable offer.
for (const changed of ['ordinary copied text', '', 'bob@example.com']) {
  memory.rememberOffered('alice@example.com');
  memory.observe(changed);
  assert.equal(memory.hasBeenOffered('alice@example.com'), false);
  assert.equal(createClipboardOfferMemory(storage).hasBeenOffered('alice@example.com'), false);
}
memory.rememberOffered('alice@example.com');
memory.observe('  alice@example.com  ');
memory.observe(null); // Denied / failed reads are not clipboard changes.
assert.equal(memory.hasBeenOffered('alice@example.com'), true);

for (const unavailable of [null, {
  getItem() { throw new Error('unavailable'); },
  setItem() { throw new Error('unavailable'); },
}]) {
  const fallback = createClipboardOfferMemory(unavailable);
  fallback.rememberOffered('alice@example.com');
  assert.equal(fallback.hasBeenOffered('alice@example.com'), true);
  fallback.observe('ordinary copied text');
  assert.equal(fallback.hasBeenOffered('alice@example.com'), false);
}

// A failed write must not allow an older on-disk value to overwrite memory.
const failingWrites = createClipboardOfferMemory({
  getItem: storage.getItem,
  setItem() { throw new Error('quota'); },
});
failingWrites.observe('different text');
assert.equal(failingWrites.hasBeenOffered('alice@example.com'), false);
failingWrites.rememberOffered('bob@example.com');
assert.equal(failingWrites.hasBeenOffered('bob@example.com'), true);

// "Pay with": a destination the active wallet cannot pay is still suggested
// when another of the user's wallets can (the confirm sheet picks it).
assert.equal(isSuggestibleDestination('alice@example.com', 'arkade'), false);
assert.equal(isSuggestibleDestination('alice@example.com', 'arkade', (type) => type === 'lightning_address'), true);
assert.equal(isSuggestibleDestination('alice@example.com', 'spark', () => false), false);

console.log('clipboardSuggestion: all assertions passed');
