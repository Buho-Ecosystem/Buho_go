import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import * as Pinia from 'pinia';
import * as addresses from '../../utils/addressUtils.js';
import * as requests from '../../utils/lud23.js';
import * as spark from '../../utils/sparkPayment.js';
import * as bip21 from '../../utils/bip21.js';
import * as contactAddress from '../../utils/contactAddress.js';
import * as contactDisplay from '../../utils/contactDisplay.js';
import * as paymentDestination from '../../utils/paymentDestination.js';
import * as lnurlMetadata from '../../utils/lnurlMetadata.js';
import * as walletCapabilities from '../../utils/walletCapabilities.js';
import * as contactErrors from '../../utils/contactErrors.js';
import { SILENT_ADDRESS } from '../../../scripts/fixtures/silentPayments.mjs';

class MemoryStorage {
  data = new Map();
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
globalThis.localStorage = new MemoryStorage();
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ USD: 85000 }) });
const { useAddressBookStore } = await import('../../stores/addressBook.js');
const { useTransactionMetadataStore } = await import('../../stores/transactionMetadata.js');
const dmRoutes = await import('../../services/dm/routes.js');
const { fiatRatesService } = await import('../../utils/fiatRates.js');
fiatRatesService.stopAutoUpdate();
after(() => { globalThis.fetch = originalFetch; });

function component(file, dependencies = {}) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const { code } = transformSync(source, { format: 'cjs', supported: { 'dynamic-import': false } });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => ({ pinia: Pinia, ...dependencies })[name] || {}, module, module.exports);
  return module.exports.default;
}
const details = component('../TransactionDetails.vue', {
  '../composables/usePayContact.js': { usePayContact: vm => vm.dispatcher },
  '../utils/addressUtils.js': addresses,
  '../utils/contactDisplay.js': contactDisplay,
  '../utils/paymentDestination.js': paymentDestination,
  '../utils/lnurlMetadata.js': lnurlMetadata,
  '../utils/walletCapabilities.js': walletCapabilities,
});
const book = component('../AddressBook.vue', { '../stores/transactionMetadata': { useTransactionMetadataStore }, '../services/dm/routes.js': dmRoutes });
const modal = component('../../components/AddressBook/AddressBookModal.vue', {
  '../../stores/addressBook': { useAddressBookStore }, '../../utils/addressUtils.js': addresses,
  '../../utils/lud23.js': requests, '../../utils/sparkPayment.js': spark,
  '../../utils/bip21.js': bip21, '../../utils/contactAddress.js': contactAddress,
  '../../utils/contactErrors.js': contactErrors,
});
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function harness() {
  globalThis.localStorage = new MemoryStorage();
  Pinia.setActivePinia(Pinia.createPinia());
  const contacts = useAddressBookStore(), metadata = useTransactionMetadataStore();
  const notices = [], events = [];
  const vm = { ...modal.data(), ...modal.methods, entry: null, initialAddress: '',
    $emit: (...args) => events.push(args), $t: key => key, $q: { notify: notice => notices.push(notice) } };
  for (const [name, getter] of Object.entries(modal.computed)) {
    Object.defineProperty(vm, name, typeof getter === 'function' ? { get: getter.bind(vm) }
      : { get: getter.get.bind(vm), set: getter.set?.bind(vm) });
  }
  return { contacts, metadata, vm, notices, events };
}

test('the receipt opens the existing Address Book form, pinned to the transaction wallet', () => {
  let destination;
  const vm = { transaction: { id: 'shared-hash', type: 'outgoing' }, $route: { query: { wallet: 'original' } },
    metadataWalletId: 'other-active-wallet', getCounterpartyAddress: () => 'lee@example.com', showContactPicker: true,
    $router: { push: value => { destination = value; } } };
  details.methods.createContact.call(vm);
  assert.deepEqual(destination, { path: '/address-book', query: {
    action: 'create-contact', transaction: 'shared-hash', wallet: 'original', address: 'lee@example.com',
  } });
  assert.equal(vm.showContactPicker, false);
  vm.transaction.type = 'incoming';
  vm.getCounterpartyAddress = () => 'my-own-address@example.com';
  details.methods.createContact.call(vm);
  assert.equal(destination.query.address, undefined, 'a receive must never prefill our own address as the sender');
});

test('prefill remains add mode and rejects invoices and invalid addresses', () => {
  const { vm } = harness();
  for (const value of ['', 'not-an-address', 'lnbc1invoice', 'lightning:lnbc1invoice']) {
    vm.initialAddress = value; vm.initializeForm();
    assert.equal(vm.formData.address, '');
  }
  vm.initialAddress = ' lee@example.com '; vm.initializeForm();
  assert.equal(vm.formData.address, 'lee@example.com'); assert.equal(vm.isEditing, false);
  vm.entry = { id: 'existing', name: 'Existing', address: 'existing@example.com' };
  vm.initializeForm();
  assert.equal(vm.formData.address, 'existing@example.com', 'edit mode keeps the existing entry');
});

test('manual creation uses existing persistence and emits the saved entry for scoped assignment', async () => {
  const { vm, contacts, metadata, events } = harness();
  vm.formData = { name: 'Lee', address: 'lee@example.com', notes: 'Friend' };
  await vm.saveEntry();
  const saved = events.find(([name]) => name === 'saved')[1];
  assert.equal(saved.id, contacts.entries[0].id);
  assert.equal(JSON.parse(localStorage.getItem('buhoGO_address_book'))[0].id, saved.id);
  const page = { selectedEntry: null, creatingFromRoute: true,
    $route: { query: { transaction: 'shared-hash', wallet: 'original' } }, $q: vm.$q, $t: vm.$t };
  await book.methods.handleEntrySaved.call(page, saved);
  assert.equal(metadata.getContactForTransaction('shared-hash', 'original')?.id, saved.id);
  assert.equal(metadata.getContactForTransaction('shared-hash', 'other'), null);
});

test('closing the form while metadata initializes cannot change the captured transaction or wallet', async () => {
  const { contacts, metadata } = harness();
  const entry = await contacts.addEntry({ name: 'Lee', address: 'lee@example.com' });
  const gate = deferred();
  // The load lands late but does land: the store saves nothing before it.
  const load = metadata.initialize;
  metadata.initialize = async () => { await gate.promise; return load(); };
  const page = { creatingFromRoute: true, $route: { query: { transaction: 'first', wallet: 'A' } } };
  const pending = book.methods.handleEntrySaved.call(page, entry);
  page.$route.query = { transaction: 'second', wallet: 'B' };
  gate.resolve(); await pending;
  assert.equal(metadata.getContactForTransaction('first', 'A')?.id, entry.id);
  assert.equal(metadata.getContactForTransaction('second', 'B'), null);
});

test('cancel consumes the creation request; a later ordinary save opens the new contact and never attaches to the old receipt', async () => {
  const { contacts, metadata } = harness();
  const query = { action: 'create-contact', address: 'lee@example.com', transaction: 'tx', wallet: 'A', keep: 'yes' };
  const opened = [];
  const page = { ...book.methods, creatingFromRoute: true, $route: { query },
    $router: { replace: ({ query }) => { page.$route.query = query; page.creatingFromRoute = false; }, push: (path) => opened.push(path) } };
  book.watch.showModal.call(page, false);
  assert.deepEqual(page.$route.query, { keep: 'yes' });
  const entry = await contacts.addEntry({ name: 'Someone else', address: 'other@example.com' });
  await page.handleEntrySaved(entry);
  assert.equal(metadata.getContactForTransaction('tx', 'A'), null);
  assert.deepEqual(opened, [`/address-book/${entry.id}`]);
});

test('missing or ambiguous route identifiers never fall back to the active wallet', async () => {
  const { metadata } = harness();
  for (const query of [{ transaction: 'tx' }, { wallet: 'A' }, { transaction: ['tx', 'other'], wallet: 'A' }]) {
    await book.methods.handleEntrySaved.call({ creatingFromRoute: true, $route: { query } }, { id: 'contact' });
  }
  assert.deepEqual(metadata.metadata, {});
});

test('assignment failure preserves the saved contact and reports the specific failure', async () => {
  const { contacts, metadata, vm, notices } = harness();
  const entry = await contacts.addEntry({ name: 'Lee', address: 'lee@example.com' });
  metadata.setContactForTransaction = async () => { throw new Error('storage unavailable'); };
  await book.methods.handleEntrySaved.call({ creatingFromRoute: true, $route: { query: { transaction: 'tx', wallet: 'A' } }, $q: vm.$q, $t: vm.$t }, entry);
  assert.equal(contacts.entries.length, 1);
  assert.equal(notices[0].message, 'Failed to assign contact');
});

test('an existing search result assigns the receipt instead of starting a payment', async () => {
  const entry = { id: 'existing' }, calls = [];
  const page = { creatingFromRoute: true, handleEntrySaved: value => calls.push(['assign', value]), payContact: value => calls.push(['pay', value]) };
  book.methods.handleOpenExisting.call(page, entry);
  assert.deepEqual(calls, [['assign', entry]]);
  page.creatingFromRoute = false;
  book.methods.handleOpenExisting.call(page, entry);
  assert.deepEqual(calls[1], ['pay', entry], 'ordinary Address Book behavior stays intact');
});

for (const name of ['AddContactScan', 'AddContactSearch']) {
  test(`${name} passes the saved Nostr entry through the shared modal`, async () => {
    const child = component(`../../components/AddressBook/${name}.vue`);
    const { vm, events } = harness(), entry = { id: 'nostr-contact', address: '' };
    await child.methods.onSave.call({ resolved: { pubkey: 'key' }, profileEvent: {}, isSaving: false,
      addNostrContact: async () => entry, $q: vm.$q, $t: vm.$t,
      $emit: (name, value) => { if (name === 'saved') vm.onChildSaved(value); }, reset() {}, teardown() {} });
    assert.deepEqual(events.find(([name]) => name === 'saved'), ['saved', entry]);
  });
}

test('an on-chain receipt says where the money went, and saves only a lasting address', () => {
  const read = ({ transaction, payAgainTarget = null, noted = null, contact = null, business = null }) => {
    const pushed = [];
    const vm = { transaction, payAgainTarget, assignedContact: contact, merchantVerification: business, $t: key => key, metadataWalletId: 'w', $route: { query: {} }, $router: { push: to => pushed.push(to) },
      metadataStore: { getMetadataForTransaction: () => (noted ? { recipientAddress: noted } : null) },
      getCounterpartyAddress: details.methods.getCounterpartyAddress };
    vm.paidAddress = details.computed.paidAddress.call(vm);
    vm.counterpartyCheck = details.computed.counterpartyCheck.call(vm);
    vm.recipientKnownAs = details.computed.recipientKnownAs.call(vm);
    details.methods.createContact.call(vm);
    return { to: details.computed.counterpartyAddressDisplay.call(vm), check: vm.counterpartyCheck, saved: pushed[0].query.address };
  };
  const paid = { id: 'p1', type: 'outgoing', destinationAddress: SILENT_ADDRESS };
  assert.deepEqual(read({ transaction: paid, payAgainTarget: { address: SILENT_ADDRESS, addressType: 'silent_payment' } }), { to: 'Bitcoin payment', check: SILENT_ADDRESS, saved: SILENT_ADDRESS });
  assert.equal(read({ transaction: paid }).saved, undefined, 'it may have been one order\'s address');
  assert.equal(read({ transaction: { id: 'p2', type: 'outgoing' }, payAgainTarget: { address: 'lnurl1shop', addressType: 'lnurl' } }).saved, undefined, 'a pay link may be matched by time alone');
  assert.equal(read({ transaction: paid, contact: { name: 'Maria' } }).to, 'Maria');
  assert.equal(read({ transaction: paid, business: { name: 'Coffee shop' } }).to, 'Coffee shop');
  assert.equal(read({ transaction: { ...paid, type: 'incoming' } }).check, '');
});

test('receipt and Pay again disclose the exact value for their own action, never as the heading', () => {
  const historical = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const repeat = 'spark1pgssy7d7vel0nh9m4326qc54e6rskpczn07dktww9rv4nu5ptvt0s9uc489gg2';
  const vm = { $t: key => key, getCounterpartyAddress: () => historical, payAgainTarget: { address: repeat } };
  for (const name of ['paidAddress', 'recipientKnownAs', 'counterpartyCheck', 'counterpartyAddressDisplay', 'recipientPaymentsName', 'recipientAddressLine']) {
    Object.defineProperty(vm, name, { get: details.computed[name].bind(vm) });
  }
  assert.equal(vm.counterpartyAddressDisplay, 'Bitcoin payment');
  assert.equal(vm.counterpartyCheck, historical);
  assert.equal(vm.recipientPaymentsName, 'Payments to this address');
  assert.equal(vm.payAgainTarget.address, repeat);
  vm.assignedContact = { name: historical };
  assert.equal(vm.recipientPaymentsName, 'Payments to this address');
  vm.assignedContact = { name: 'Maya' };
  assert.equal(vm.recipientPaymentsName, 'Maya');
  vm.merchantVerification = { name: 'Coffee shop' };
  assert.equal(vm.recipientPaymentsName, 'Coffee shop');
  vm.payAgainTarget.address = 'lee@example.com';
  assert.equal(vm.recipientAddressLine, 'lee@example.com');
  vm.getCounterpartyAddress = () => addresses.canonicalLnurl('https://coffee.example/pay');
  assert.equal(vm.counterpartyAddressDisplay, 'coffee.example · payment link');
  assert.equal(vm.counterpartyCheck, vm.getCounterpartyAddress());
});

test('the contact picker keeps readable handles and distinguishes names that collide', () => {
  const entries = [
    { id: 'one', name: 'Maya', address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' },
    { id: 'two', name: ' maya ', address: 'maya@example.com' },
    { id: 'three', name: 'Jan', address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' },
  ];
  const vm = { $t: key => key, addressBookStore: { entries } };
  vm.duplicateIds = details.computed.duplicateIds.call(vm);
  const caption = contact => details.methods.contactAddressLine.call(vm, contact);
  assert.match(caption(entries[0]), /…306fyu/);
  assert.equal(caption(entries[1]), 'maya@example.com');
  assert.doesNotMatch(caption(entries[2]), /bc1|…/);
  assert.equal(contactDisplay.contactDisplayName({ name: entries[0].address }, vm.$t), 'Contact');
});

test('Pay again never turns the avatar address fallback into a recipient name', () => {
  const target = { address: 'spark1testdestination', addressType: 'spark' };
  let payment;
  const vm = {
    metadataWalletId: 'original', heroAvatar: { name: target.address }, payAgainTarget: target,
    dispatcher: { payAgain: (destination, options) => { payment = { destination, options }; } },
  };
  details.methods.payAgain.call(vm);
  assert.deepEqual(payment, { destination: target, options: { name: '', walletId: 'original' } });
  vm.heroAvatar = null;
  vm.assignedContact = { name: 'Lee' };
  details.methods.payAgain.call(vm);
  assert.equal(payment.options.name, 'Lee');
});
