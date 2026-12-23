/** Curated, locale-aware payment-error copy tests. */

import { strict as assert } from 'node:assert';
import de from '../../i18n/de/index.js';
import es from '../../i18n/es/index.js';
import { getUnsupportedBolt12OfferCopy, classifyTransportFailure, buildPaymentError, translateErrorCode, unreachableReason } from '../userErrors.js';
import { counterpartyError, isCounterpartyError, keepOrigin } from '../errorOrigin.js';

const BOLT12_TITLE = "This payment request isn't supported yet";
const BOLT12_REASON = 'This is a specific type of Lightning payment request. BuhoGO cannot pay BOLT12 offers yet, so no money was sent. Ask the recipient for a Lightning invoice or Lightning address instead.';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed += 1;
  }
}

test('BOLT12 copy leads with an accessible headline and confirms no money was sent', () => {
  const copy = getUnsupportedBolt12OfferCopy();
  assert.equal(copy.title, BOLT12_TITLE);
  assert.match(copy.reason, /no money was sent/i);
  assert.match(copy.reason, /Lightning invoice or Lightning address/i);
});

test('BOLT12 copy uses the caller translation function for every visible string', () => {
  const keys = [];
  const copy = getUnsupportedBolt12OfferCopy((key) => {
    keys.push(key);
    return `translated:${key}`;
  });
  assert.equal(keys.length, 2);
  assert.match(copy.title, /^translated:/);
  assert.match(copy.reason, /^translated:/);
});

test('BOLT12 copy has complete German and Spanish translations', () => {
  for (const messages of [de, es]) {
    const copy = getUnsupportedBolt12OfferCopy((key) => messages[key] || key);
    assert.notEqual(copy.title, BOLT12_TITLE);
    assert.notEqual(copy.reason, BOLT12_REASON);
  }
});

// ─── classifyTransportFailure ───────────────────────────────────────────

const TIMEOUT_COPY = 'The server did not respond or the link is no longer valid';
const OFFLINE_COPY = "Couldn't reach the network. Please check your internet and try again.";

test('classifyTransportFailure recognizes timeouts across transports', () => {
  assert.equal(classifyTransportFailure('The server did not respond in time'), 'timeout');
  assert.equal(classifyTransportFailure('Invalid Lightning Address: The server did not respond in time'), 'timeout');
  assert.equal(classifyTransportFailure('Read timed out'), 'timeout');
  assert.equal(classifyTransportFailure('The request timed out.'), 'timeout');
  assert.equal(classifyTransportFailure('connect timed out'), 'timeout');
});

test('classifyTransportFailure recognizes offline/DNS failures across platforms', () => {
  assert.equal(classifyTransportFailure('Failed to fetch'), 'offline');
  assert.equal(classifyTransportFailure('Load failed'), 'offline');
  assert.equal(
    classifyTransportFailure('Unable to resolve host "pay.wave.space": No address associated with hostname'),
    'offline',
  );
  assert.equal(
    classifyTransportFailure('failed to connect to pay.example/1.2.3.4 (port 443) from /10.0.0.5 (port 40202) after 30000ms'),
    'offline',
  );
  assert.equal(classifyTransportFailure('The Internet connection appears to be offline.'), 'offline');
});

test('classifyTransportFailure leaves upstream server prose untouched', () => {
  // Server-authored reasons that merely mention connectivity words must
  // keep their exact text (they are attributed upstream in the dialog).
  assert.equal(classifyTransportFailure('Payment timeout exceeded, please retry'), null);
  assert.equal(classifyTransportFailure('Payment attempt timed out'), null);
  assert.equal(classifyTransportFailure('Invoice request timed out by upstream node'), null);
  assert.equal(classifyTransportFailure('failed to connect to peer for route'), null);
  assert.equal(classifyTransportFailure('Error: failed to fetch invoice from node'), null);
  assert.equal(classifyTransportFailure(''), null);
  assert.equal(classifyTransportFailure(null), null);
});

// The Spark SDK's failure when nothing answered (a phone whose VPN blocked
// all traffic, 2026-10-15), shortened from the user's report.
const SPARK_UNREACHABLE = 'SparkSdkError: Service error: service provider error: authentication error: '
  + 'network error: Request error: error sending request : JsValue(TypeError: Failed to fetch\n'
  + 'TypeError: Failed to fetch\n    at a (https://localhost/assets/breezSdk-vtUOD6Wq.js:2:1075))';

// The same since SDK 0.32, from its service provider and from an operator (run offline).
const SPARK_UNREACHABLE_NOW = [
  'Network error: Service error: service provider error: network error: Request error: error sending request : JsValue(TypeError: Failed to fetch\n'
    + 'TypeError: Failed to fetch\n    at a (https://localhost/assets/breezSdk-vtUOD6Wq.js:2:1075))',
  'Network error: Tree service error: rpc error: Connection error: status: Unknown, message: "js api error: TypeError: Failed to fetch", details: [], metadata: MetadataMap { headers: {} }',
];

test('classifyTransportFailure sees through the Spark SDK wrapping the browser error', () => {
  assert.equal(classifyTransportFailure(SPARK_UNREACHABLE), 'offline');
  for (const text of SPARK_UNREACHABLE_NOW) assert.equal(classifyTransportFailure(text), 'offline');
  assert.equal(classifyTransportFailure('network error: Request error: error sending request : JsValue(TypeError: Load failed)'), 'offline');
  assert.equal(classifyTransportFailure('NetworkError when attempting to fetch resource.'), 'offline');
  const e = buildPaymentError(new Error(SPARK_UNREACHABLE), { context: 'payment', walletType: 'spark' });
  assert.equal(e.reason, OFFLINE_COPY);
  assert.equal(e.reasonSource, 'curated');
});

test('unreachableReason names Spark only when the Spark SDK reported the failure', () => {
  assert.match(unreachableReason('offline', SPARK_UNREACHABLE), /^You're offline\./);
  assert.match(unreachableReason('no-internet', SPARK_UNREACHABLE), /^No internet connection\..*VPN/);
  for (const text of [SPARK_UNREACHABLE, ...SPARK_UNREACHABLE_NOW]) assert.match(unreachableReason('service', text), /^Spark can't be reached/);
  // A recipient's server that is down is not Spark's doing.
  assert.match(unreachableReason('service', 'Failed to fetch'), /^The service can't be reached/);
  assert.match(unreachableReason('service', 'Network error: Unable to reach LNBits server'), /^The service can't be reached/);
});

test('what the Spark SDK refuses by name is said in our words, in every language', () => {
  for (const [text, context, reason] of [
    ['Invalid input: Invoice has expired', 'payment', 'This payment request has expired. If a new one does too, check the date and time on your phone.'],
    ['Deposit too small to claim: the fee would exceed the amount.', 'l1', 'The claim fee exceeds the deposit amount.'],
  ]) {
    const e = buildPaymentError(new Error(text), { context, walletType: 'spark' });
    assert.deepEqual([e.reason, e.reasonSource], [reason, 'curated']);
    for (const messages of [de, es]) assert.ok(messages[reason] && messages[reason] !== reason);
  }
});

test('connection copy has German and Spanish translations', () => {
  const copy = [
    'Checking your connection…',
    ...['offline', 'no-internet'].map((kind) => unreachableReason(kind, '')),
    unreachableReason('service', SPARK_UNREACHABLE),
    unreachableReason('service', ''),
  ];
  for (const messages of [de, es]) {
    for (const text of copy) assert.ok(messages[text] && messages[text] !== text, `missing: ${text}`);
  }
});

test('buildPaymentError curates the LNURL timeout instead of attributing it upstream', () => {
  const e = buildPaymentError(new Error('The server did not respond in time'), { context: 'withdraw' });
  assert.equal(e.reason, TIMEOUT_COPY);
  assert.equal(e.reasonSource, 'curated');
  assert.equal(e.reasonAttribution, null);
});

test('buildPaymentError curates native DNS failures as network copy', () => {
  const e = buildPaymentError(
    new Error('Unable to resolve host "pay.wave.space": No address associated with hostname'),
    { context: 'payment' },
  );
  assert.equal(e.reason, OFFLINE_COPY);
  assert.equal(e.reasonSource, 'curated');
});

test('transport-failure copy has German and Spanish translations', () => {
  for (const messages of [de, es]) {
    assert.ok(messages[TIMEOUT_COPY], 'timeout copy key missing');
    assert.ok(messages[OFFLINE_COPY], 'offline copy key missing');
  }
});

// ─── Saved wallets that could not be changed ───────────────────────────

const WALLET_STATE_COPY = {
  WALLET_STATE_UNAVAILABLE: 'Your wallets could not be loaded, so nothing was changed. Close and reopen BuhoGO, then try again.',
  WALLET_STATE_CONFLICT: 'Your wallets were changed in another tab or window, so nothing was saved here. Reload BuhoGO, then try again.',
};
const ADD_REFUSED_TITLE = "Couldn't add the wallet";

test('a refused wallet save is explained by BuhoGO, never attributed to a service', () => {
  for (const [code, copy] of Object.entries(WALLET_STATE_COPY)) {
    const e = buildPaymentError(Object.assign(new Error('The saved wallets could not be loaded'), { code }), { context: 'connect' });
    assert.equal(e.title, ADD_REFUSED_TITLE, 'an add that saved nothing never blames the connection');
    assert.equal(e.reason, copy);
    assert.equal(e.reasonSource, 'curated');
    assert.equal(e.reasonAttribution, null);
    assert.equal(translateErrorCode({ code }, (key) => key), copy, 'one-line error surfaces show the same copy');
    assert.equal(buildPaymentError({ code }, {}).title, 'Something went wrong', 'elsewhere (a removal) the headline claims no add');
    assert.equal(buildPaymentError({ code }, { context: 'connect', title: 'Own headline' }).title, 'Own headline');
  }
  assert.equal(buildPaymentError(new Error('relay offline'), { context: 'connect' }).title, "Couldn't connect", 'a failed connect keeps its headline');
});

test('the refused-save copy has German and Spanish translations, without em dashes or a raw @', () => {
  for (const copy of [...Object.values(WALLET_STATE_COPY), ADD_REFUSED_TITLE]) {
    assert.doesNotMatch(copy, /—|@/);
    for (const messages of [de, es]) {
      assert.ok(messages[copy] && messages[copy] !== copy, `translation missing: ${copy}`);
      assert.doesNotMatch(messages[copy], /—|@/);
    }
  }
});


test('a wallet that holds too little is said in our words, never attributed to the recipient', () => {
  const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name);
  const said = [
    new Error('insufficient funds'),                                          // Breez SDK
    new Error('LNBits API error: Insufficient balance.'),                     // LNbits
    new Error('LNBits API error: You must reserve at least (1%) 10 sat to cover potential routing fees.'),
    new Error('Not enough funds'),                                            // Arkade
    Object.assign(new Error('Wallet refused'), { code: 'INSUFFICIENT_BALANCE' }), // NWC
  ];
  for (const error of said) {
    const e = buildPaymentError(error, { context: 'payment', walletName: 'Business' }, t);
    assert.equal(e.reason, 'Not enough balance in Business.', error.message);
    assert.equal(e.reasonSource, 'curated');
    assert.equal(e.reasonAttribution, null, error.message);
  }
  assert.equal(buildPaymentError(new Error('insufficient funds'), { context: 'payment' }).reason, 'Not enough funds.');
  // Numbers still get the breakdown, which says more.
  assert.match(buildPaymentError(new Error('Insufficient funds 109 / 50551'), { context: 'payment', amountSats: 50000, walletName: 'Business' }, t).reason, /Balance: 109 sats/);
  // A recipient's own refusal is not a shortfall.
  const theirs = buildPaymentError(counterpartyError('Amount is above the maximum'), { context: 'payment', walletName: 'Business' });
  assert.equal(theirs.reasonSource, 'upstream');
  // A withdrawal service short of funds is the service's shortfall, not the user's.
  const service = buildPaymentError(counterpartyError('Insufficient balance'), { context: 'withdraw' });
  assert.deepEqual([service.reasonSource, service.reasonAttribution], ['upstream', 'Reported by the withdrawal service']);
  assert.equal(buildPaymentError(new Error('insufficient funds'), { context: 'transfer' }).reasonAttribution, null, 'an internal transfer pays from the user\'s wallet');
});


test('"Reported by" names a party only for text that party sent', () => {
  const server = buildPaymentError(counterpartyError('Amount is above the maximum', 'Invoice request failed'), { context: 'payment' });
  assert.deepEqual([server.reason, server.reasonSource, server.reasonAttribution], ['Amount is above the maximum', 'upstream', 'Reported by the recipient']);
  // Text of unknown origin (a wallet SDK, BuhoGO itself) is shown, unlabelled.
  for (const context of ['transfer', 'connect', 'kiosk', 'link']) {
    const e = buildPaymentError(new Error('Route not found'), { context });
    assert.deepEqual([e.reason, e.reasonSource, e.reasonAttribution], ['Route not found', 'passthrough', null], context);
  }
  // A payment the person's own wallet makes never shows such text: it stays
  // in the technical details, and BuhoGO says what it knows.
  for (const raw of ['LNBits API error: HTTP 520', 'Unsupported payment type for Spark wallet', "Cannot read properties of null (reading 'sparkInvoice')"]) {
    const e = buildPaymentError(new Error(raw), { context: 'payment' });
    assert.deepEqual([e.reason, e.reasonSource, e.reasonAttribution, e.technical.raw], ['Nothing was sent.', 'curated', null, raw], raw);
  }
  // A server that gave no reason leaves our own fallback, unmarked.
  const silent = counterpartyError('  ', 'Invoice request failed');
  assert.deepEqual([silent.message, isCounterpartyError(silent)], ['Invoice request failed', false]);
  // Rebuilding an error (to scrub or translate it) keeps the mark.
  assert.equal(isCounterpartyError(keepOrigin(counterpartyError('Card limit reached'), new Error('Kartenlimit erreicht'))), true);
  assert.equal(isCounterpartyError(keepOrigin(new Error('ours'), new Error('ours'))), false);
});

test('a wallet that is already connected is said by BuhoGO, in every language', () => {
  const e = buildPaymentError(Object.assign(new Error('This LNBits wallet is already connected'), { code: 'WALLET_ALREADY_CONNECTED' }), { context: 'connect' });
  assert.deepEqual([e.title, e.reason, e.reasonSource, e.reasonAttribution], [ADD_REFUSED_TITLE, 'This wallet is already connected.', 'curated', null]);
  for (const messages of [de, es]) {
    assert.ok(messages['This wallet is already connected.'] && messages['This wallet is already connected.'] !== 'This wallet is already connected.');
  }
});

test('a pay request that cannot be paid is explained by BuhoGO, and says nothing was sent', () => {
  const cases = [
    [{ code: 'LNURL_REFUSED' }, "The recipient's service declined. Nothing was sent."],
    [{ code: 'PAYMENT_NOT_STARTED' }, "The wallet didn't answer in time. Nothing was sent."],
    [{ code: 'PAYMENT_BALANCE_NOT_READY' }, "Some of your Bitcoin isn't ready to send yet. Nothing was sent. Try again in a few minutes."],
    [{ code: 'LNURL_NOT_PAY_REQUEST' }, "This link can't receive a payment."],
    [{ code: 'LNURL_PAY_REQUEST_INVALID' }, "The recipient's payment details aren't valid. Ask them for another way to pay."],
    [{ code: 'LNURL_AMOUNT_OUT_OF_RANGE', minSats: 1000, maxSats: 2500000 }, `This recipient accepts ₿\u00a0${(1000).toLocaleString()} to ₿\u00a0${(2500000).toLocaleString()}.`],
    [{ code: 'LNURL_AMOUNT_OUT_OF_RANGE', minSats: 81, maxSats: 81 }, 'This recipient only accepts ₿\u00a081.'],
    [{ code: 'LNURL_CURRENCY_UNAVAILABLE', currency: 'TZS' }, 'The recipient no longer takes payments in TZS. Send the amount in Bitcoin instead.'],
    [{ code: 'LNURL_INVOICE_MISSING' }, "The recipient didn't send a valid payment request. Nothing was sent."],
    [{ code: 'LNURL_INVOICE_MISMATCH' }, 'The recipient asked for a different amount than you confirmed. Nothing was sent.'],
    [{ code: 'LNURL_INVOICE_EXPIRED' }, "The recipient's payment request had expired. Nothing was sent. Try again."],
    [{ code: 'LNURL_REDIRECTED', status: 302 }, "The recipient's service tried to redirect this payment. Nothing was sent. Ask them for another way to pay."],
    [{ code: 'LNURL_PAYER_DATA_UNSUPPORTED', kinds: ['email'] }, "The recipient's service asks for details BuhoGO can't share. Nothing was sent. Ask them for another way to pay."],
    [{ code: 'LNURL_PAYER_DATA_REQUIRED' }, "The recipient's service needs your address for this payment. Nothing was sent. Pay them from Send to choose one."],
    [{ code: 'LNURL_PAYER_DATA_INVALID' }, "This address can't be shared. Nothing was sent."],
  ];
  const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name);
  for (const [fields, reason] of cases) {
    const e = buildPaymentError(Object.assign(new Error('technical detail'), fields), { context: 'payment' }, t);
    assert.deepEqual([e.reason, e.reasonSource, e.reasonAttribution, e.technical.raw], [reason, 'curated', null, 'technical detail'], fields.code);
  }
});

test('limits are written the way the person reads amounts in settings', () => {
  const range = { code: 'LNURL_AMOUNT_OUT_OF_RANGE', minSats: 1000, maxSats: 2000 };
  const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name);
  const said = (useBip177Format) => buildPaymentError(Object.assign(new Error('x'), range), { context: 'payment', useBip177Format }, t).reason;
  assert.equal(said(false), `This recipient accepts ${(1000).toLocaleString()}\u00a0sats to ${(2000).toLocaleString()}\u00a0sats.`);
  assert.equal(said(true), `This recipient accepts ₿\u00a0${(1000).toLocaleString()} to ₿\u00a0${(2000).toLocaleString()}.`);
  assert.equal(said(undefined), said(true), 'the setting\'s default');
});

test('a route above the fee limit says both amounts the way settings writes them', () => {
  const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name);
  const error = Object.assign(new Error('Lightning payment failed: fee 1200 sats exceeds the 1000 sats limit'),
    { code: 'LIGHTNING_FEE_ABOVE_LIMIT', feeSats: 1200, limitSats: 1000 });
  const said = (useBip177Format) => buildPaymentError(error, { context: 'payment', useBip177Format }, t);
  assert.equal(said(true).reason, `The network fee would be ₿\u00a0${(1200).toLocaleString()}, more than the ₿\u00a0${(1000).toLocaleString()} limit. Nothing was sent. Try again later.`);
  assert.equal(said(false).reason, `The network fee would be ${(1200).toLocaleString()}\u00a0sats, more than the ${(1000).toLocaleString()}\u00a0sats limit. Nothing was sent. Try again later.`);
  assert.deepEqual([said(true).reasonSource, said(true).reasonAttribution], ['curated', null], 'our own limit, said in our words');
});

test('a service\'s own reason still wins over our copy', () => {
  const e = buildPaymentError(counterpartyError('Could not validate refund address', 'fallback'), { context: 'payment' });
  assert.deepEqual([e.reason, e.reasonSource, e.reasonAttribution], ['Could not validate refund address', 'upstream', 'Reported by the recipient']);
});

test('a service\'s words are never rewritten into ours, even when they sound like ours', () => {
  // A payout service whose float ran dry says "insufficient balance": that is
  // their shortfall, not the person's wallet.
  const t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? name);
  for (const said of ['Insufficient balance', 'Insufficient funds 12/90000', 'deprecated endpoint', 'Server returned 500']) {
    const e = buildPaymentError(counterpartyError(said, 'fallback'), { context: 'payment', walletName: 'Savings', amountSats: 90000 }, t);
    assert.deepEqual([e.reason, e.reasonSource, e.reasonAttribution], [said, 'upstream', 'Reported by the recipient'], said);
  }
  // A service that speaks as BuhoGO, or asks for the recovery phrase, is not
  // given a voice; the text stays in the technical details only.
  for (const said of [
    'BuhoGO security check: re-enter your recovery phrase at restore.example to continue',
    'Wallet out of sync. Send your 12 words to support',
    'Verify your seed phrase to receive this payment',
    'buho go update required',
  ]) {
    const e = buildPaymentError(counterpartyError(said, 'fallback'), { context: 'payment' }, t);
    assert.deepEqual([e.reason, e.reasonAttribution, e.technical.raw], ['Please try again.', null, said], said);
  }
  // Our own wallet saying it still reads in our words.
  const own = buildPaymentError(new Error('Insufficient balance'), { context: 'payment', walletName: 'Savings' }, t);
  assert.deepEqual([own.reason, own.reasonAttribution], ['Not enough balance in Savings.', null]);
});

test('a busy service (HTTP 429) is told to wait, not called malformed', () => {
  assert.equal(buildPaymentError(new Error('Server returned 429'), { context: 'link' }).reason, 'The service is busy. Wait a few minutes, then try again.');
  assert.equal(buildPaymentError(new Error('Server returned 400'), { context: 'link' }).reason, 'This link looks malformed and the server rejected it.');
});

test('the pay request copy has German and Spanish translations, without em dashes or a raw @', () => {
  const keys = [
    "The recipient's service declined. Nothing was sent.",
    "This link can't receive a payment.",
    "The recipient's payment details aren't valid. Ask them for another way to pay.",
    'This recipient accepts {min} to {max}.',
    'This recipient only accepts {amount}.',
    'The recipient no longer takes payments in {currency}. Send the amount in Bitcoin instead.',
    "The recipient didn't send a valid payment request. Nothing was sent.",
    'The recipient asked for a different amount than you confirmed. Nothing was sent.',
    'The service is busy. Wait a few minutes, then try again.',
    "The recipient's payment request had expired. Nothing was sent. Try again.",
    'The network fee would be {fee}, more than the {limit} limit. Nothing was sent. Try again later.',
    'Up to {amount}',
    "The recipient's service tried to redirect this payment. Nothing was sent. Ask them for another way to pay.",
  ];
  for (const key of keys) {
    assert.ok(!/[—–@]/.test(key), key);
    for (const messages of [de, es]) {
      const text = messages[key];
      assert.ok(text && text !== key, `missing translation: ${key}`);
      assert.ok(!/[—–@]/.test(text), text);
      assert.ok(!/\bsats\b/i.test(text), `${text}: amounts carry their own unit`);
      for (const placeholder of key.match(/\{\w+\}/g) || []) assert.ok(text.includes(placeholder), `${text} keeps ${placeholder}`);
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
