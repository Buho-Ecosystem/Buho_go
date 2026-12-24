import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { payWithNwc, provesPayment } from '../nwcPayment.js';
import { NWC_ERROR } from '../../utils/nwcErrors.js';

const PREIMAGE = '11'.repeat(32);
const HASH = createHash('sha256').update(Buffer.from(PREIMAGE, 'hex')).digest('hex');
const decodeInvoice = () => ({ paymentHash: HASH, amountSats: 5000 });
const fast = { decodeInvoice, sleep: async () => {}, lookupDelays: [1, 1, 1] };
const sdk = (message, code) => Object.assign(new Error(message), { code });

/** A stub NWC provider: scripted pay answers and lookup records. */
function wallet({ pay, lookups = [] } = {}) {
  const calls = { pay: 0, lookup: 0 };
  return {
    calls,
    sendPayment: async () => { calls.pay += 1; return pay(); },
    client: {
      lookupInvoice: async () => {
        const next = lookups[calls.lookup++] ?? lookups[lookups.length - 1];
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

test('a preimage that hashes to the invoice is proof', async () => {
  assert.equal(await provesPayment(PREIMAGE, HASH), true);
  assert.equal(await provesPayment('22'.repeat(32), HASH), false);
  assert.equal(await provesPayment('', HASH), false);
  const w = wallet({ pay: () => ({ preimage: PREIMAGE }) });
  assert.deepEqual(await payWithNwc(w, 'lnbc1', fast), { preimage: PREIMAGE, paymentHash: HASH });
  assert.equal(w.calls.lookup, 0);
});

test('an answer without proof is looked up, never paid again', async () => {
  const w = wallet({ pay: () => ({ preimage: '' }), lookups: [sdk('not yet', 'NOT_FOUND'), { state: 'settled', preimage: PREIMAGE }] });
  assert.deepEqual(await payWithNwc(w, 'lnbc1', fast), { preimage: PREIMAGE, paymentHash: HASH });
  assert.equal(w.calls.pay, 1);
});

test('no reply is unknown: looked up until the wallet says', async () => {
  const w = wallet({ pay: () => { throw sdk('reply timeout: event x', 'INTERNAL'); }, lookups: [{ state: 'pending' }, { state: 'settled', settled_at: 1 }] });
  const result = await payWithNwc(w, 'lnbc1', fast);
  assert.equal(result.preimage, '', 'the wallet record confirms even without a preimage');
  assert.equal(w.calls.pay, 1);
});

test('a lookup that says failed is a failure', async () => {
  const w = wallet({ pay: () => { throw sdk('boom', 'INTERNAL'); }, lookups: [{ state: 'failed' }] });
  await assert.rejects(payWithNwc(w, 'lnbc1', fast), (e) => e.code === 'PAYMENT_FAILED');
});

test('still unknown after every lookup: the person checks before paying again', async () => {
  const w = wallet({ pay: () => { throw sdk('reply timeout: x', 'INTERNAL'); }, lookups: [{ state: 'pending' }] });
  await assert.rejects(payWithNwc(w, 'lnbc1', fast), (e) => e.code === NWC_ERROR.UNCONFIRMED && e.paymentHash === HASH);
  assert.equal(w.calls.pay, 1, 'never sent twice');
  assert.equal(w.calls.lookup, 3);
});

test('a wallet that cannot look up stops early, still unconfirmed, whichever code it answers', async () => {
  for (const code of ['NOT_IMPLEMENTED', 'RESTRICTED']) {
    const w = wallet({ pay: () => { throw sdk('reply timeout: x', 'INTERNAL'); }, lookups: [sdk('no', code)] });
    await assert.rejects(payWithNwc(w, 'lnbc1', fast), (e) => e.code === NWC_ERROR.UNCONFIRMED);
    assert.equal(w.calls.lookup, 1, code);
  }
});

test('a clear refusal passes straight through, without lookups', async () => {
  const w = wallet({ pay: () => { throw sdk('limit', 'QUOTA_EXCEEDED'); } });
  await assert.rejects(payWithNwc(w, 'lnbc1', fast), (e) => e.code === 'QUOTA_EXCEEDED');
  assert.equal(w.calls.lookup, 0);
});

test('a payment tells what it learned about the limit: spent, or refused over one', async () => {
  const told = [];
  const listen = { onSpent: (info) => told.push(['spent', info]), onLimitRefused: (info) => told.push(['refused', info]) };
  await payWithNwc(wallet({ pay: () => ({ preimage: PREIMAGE }) }), 'lnbc1', { ...fast, ...listen });
  const late = wallet({ pay: () => { throw sdk('reply timeout: x', 'INTERNAL'); }, lookups: [{ state: 'settled', preimage: PREIMAGE }] });
  await payWithNwc(late, 'lnbc1', { ...fast, ...listen });
  // A limit the wallet keeps to itself, per payment (as the wallet words it).
  const capped = wallet({ pay: () => { throw sdk('exceeds per-payment limit of 299 sats', 'QUOTA_EXCEEDED'); } });
  await assert.rejects(payWithNwc(capped, 'lnbc1', { ...fast, ...listen }), (e) => e.code === 'QUOTA_EXCEEDED');
  const unconfirmed = wallet({ pay: () => { throw sdk('reply timeout: x', 'INTERNAL'); }, lookups: [{ state: 'pending' }] });
  await assert.rejects(payWithNwc(unconfirmed, 'lnbc1', { ...fast, ...listen }));
  assert.deepEqual(told, [['spent', { amountSats: 5000 }], ['spent', { amountSats: 5000 }], ['refused', { amountSats: 5000 }]], 'nothing for an unknown outcome');
});

test('an invoice without an amount, refused over a limit, teaches nothing about the limit', async () => {
  const told = [];
  const capped = wallet({ pay: () => { throw sdk('limit', 'QUOTA_EXCEEDED'); } });
  const options = { ...fast, decodeInvoice: () => ({ paymentHash: HASH, amountSats: 0 }), onLimitRefused: (info) => told.push(info) };
  await assert.rejects(payWithNwc(capped, 'lnbc1', options), (e) => e.code === 'QUOTA_EXCEEDED');
  assert.deepEqual(told, [], 'never "Under 0"');
});

test('a listener that throws never changes how a payment ended', async () => {
  const boom = () => { throw new Error('listener'); };
  const result = await payWithNwc(wallet({ pay: () => ({ preimage: PREIMAGE }) }), 'lnbc1', { ...fast, onSpent: boom });
  assert.equal(result.preimage, PREIMAGE);
});

test('a payment above the shared spending limit stops before it is sent', async () => {
  const w = wallet({ pay: () => ({ preimage: PREIMAGE }) });
  await assert.rejects(
    payWithNwc(w, 'lnbc1', { ...fast, limit: { remainingSats: 2400, renewsAt: 1 } }),
    (e) => e.code === NWC_ERROR.LIMIT_TOO_LOW && e.remainingSats === 2400,
  );
  assert.equal(w.calls.pay, 0);
  assert.deepEqual(await payWithNwc(w, 'lnbc1', { ...fast, limit: { remainingSats: 9000 } }), { preimage: PREIMAGE, paymentHash: HASH });
});

test('a limit raised in the wallet since it was last read lets the payment through', async () => {
  // The cached figure says 2,400 sats left; the wallet now says otherwise.
  const msat = (sats) => sats * 1000;
  const cached = { remainingSats: 2400, renewsAt: null };
  const raised = wallet({ pay: () => ({ preimage: PREIMAGE }) });
  raised.client.getBudget = async () => ({ total_budget: msat(20000), used_budget: msat(1000) });
  assert.deepEqual(await payWithNwc(raised, 'lnbc1', { ...fast, limit: cached }), { preimage: PREIMAGE, paymentHash: HASH });
  assert.equal(raised.calls.pay, 1);

  const still = wallet({ pay: () => ({ preimage: PREIMAGE }) });
  still.client.getBudget = async () => ({ total_budget: msat(3000), used_budget: msat(1000) });
  await assert.rejects(payWithNwc(still, 'lnbc1', { ...fast, limit: cached }), (e) => e.code === NWC_ERROR.LIMIT_TOO_LOW && e.remainingSats === 2000);
  assert.equal(still.calls.pay, 0, 'the current figure is the one shown');

  const silent = wallet({ pay: () => ({ preimage: PREIMAGE }) });
  silent.client.getBudget = async () => { throw sdk('reply timeout', 'INTERNAL'); };
  await assert.rejects(payWithNwc(silent, 'lnbc1', { ...fast, limit: cached }), (e) => e.code === NWC_ERROR.LIMIT_TOO_LOW && e.remainingSats === 2400);
});

test('beforeSend can stop dispatch after a budget refresh without starting outcome lookup', async () => {
  const w = wallet({ pay: () => ({ preimage: PREIMAGE }) });
  let allowed = true;
  const events = [];
  w.client.getBudget = async () => {
    events.push('budget');
    allowed = false;
    return { total_budget: 10_000_000, used_budget: 0 };
  };
  const refusal = sdk('grant changed', 'INTERNAL');
  await assert.rejects(payWithNwc(w, 'lnbc1', {
    ...fast,
    limit: { remainingSats: 0 },
    onInvoice() { events.push('invoice'); },
    beforeSend() {
      events.push('handoff');
      if (!allowed) throw refusal;
    },
  }), error => error === refusal);
  assert.deepEqual(events, ['budget', 'invoice', 'handoff']);
  assert.deepEqual(w.calls, { pay: 0, lookup: 0 });
});

test('a lookup the wallet never answers is given up after the wait, then the next one is tried', async () => {
  let calls = 0;
  const w = {
    sendPayment: async () => { throw sdk('reply timeout: event a', 'INTERNAL'); },
    client: {
      lookupInvoice: () => {
        calls += 1;
        // First lookup: silent forever. Second: the wallet's record says settled.
        return calls === 1 ? new Promise(() => {}) : Promise.resolve({ state: 'settled', preimage: PREIMAGE });
      },
    },
  };
  const started = Date.now();
  assert.deepEqual(await payWithNwc(w, 'lnbc1', { ...fast, lookupWait: 20 }), { preimage: PREIMAGE, paymentHash: HASH });
  assert.equal(calls, 2);
  assert.ok(Date.now() - started < 1000, 'not held by the silent lookup');
});
