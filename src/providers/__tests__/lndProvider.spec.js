import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LndWalletProvider } from '../LndWalletProvider.js';
import {
  bytesHex,
  fromBase64,
  hashHex,
  hexBytes,
  safeAmount,
  toBase64,
  uint64,
} from '../../utils/lndCodec.js';
import { lndFeeLimit } from '../../utils/payingWallets.js';
import { nodeHistory } from '../../utils/lndHistory.js';
import { nodeAuthority } from '../../utils/lndConnect.js';
import { lndAccess, readMacaroon } from '../../utils/lndMacaroon.js';

test('payment hashes round trip through hex, standard base64 and the URL-safe alphabet', () => {
  const hash = 'fbfe'.repeat(16);
  for (const url of [true, false]) {
    const encoded = toBase64(hexBytes(hash), url);
    assert.equal(hashHex(encoded), hash);
    assert.equal(bytesHex(fromBase64(encoded)), hash);
  }
  for (const invalid of ['ab', '%%%', '/===']) assert.throws(() => hashHex(invalid));
});
test('64-bit wire integers retain precision and unrepresentable wallet figures are rejected', () => {
  assert.equal(uint64('18446744073709551615'), 18446744073709551615n);
  for (const v of ['18446744073709551616', '-1', '1.1', 2 ** 53]) assert.throws(() => uint64(v));
  assert.throws(() => safeAmount('9007199254740993'));
});
test('fee policy holds the three-unit minimum and rounds the percentage up', () => {
  assert.deepEqual([1, 100, 300, 301, 1001].map(lndFeeLimit), [3, 3, 3, 4, 11]);
});
test('a pasted endpoint is a host and numeric port and accepts local networks and IPv6', () => {
  assert.equal(nodeAuthority('::1', 8080), 'https://[::1]:8080');
  assert.equal(nodeAuthority('node.home', 443), 'https://node.home');
  for (const host of ['foo.onion', 'user@host', 'https://node', 'node:444/abc'])
    assert.throws(() => nodeAuthority(host, 8080));
});
test('permissions distinguish reading balances, reading receipts and receiving', () => {
  assert.equal(lndAccess(['info:read']).see, false);
  assert.equal(lndAccess(['invoices:read']).receive, false);
  assert.equal(lndAccess(['invoices:read', 'invoices:write']).receive, true);
  assert.equal(lndAccess(['offchain:write']).send, false, 'a key that cannot check its payments never pays');
  assert.equal(lndAccess(['offchain:read', 'offchain:write']).send, true);
  assert.equal(lndAccess(['offchain:write']).manage, false);
  assert.equal(lndAccess(['peers:write']).manage, true);
  for (const value of ['00', '!!!!', '020500', 'ee'.repeat(70)])
    assert.throws(() => readMacaroon(value), /NODE_INVALID_MACAROON/);
});
test('a disconnected provider sends no credentials during certificate or node readiness checks', async () => {
  const calls = [];
  const trust = { mode: 'pin', sha256: 'aa'.repeat(32) };
  const p = new LndWalletProvider(
    'a',
    { host: 'localhost', port: 8080, permissions: ['info:read'], trust },
    {
      credentials: async () => ({ trust, macaroon: '0102' }),
      request: async (opt) => {
        calls.push(opt);
        return { status: 200, body: '{"state":"LOCKED"}' };
      },
    },
  );
  await assert.rejects(p.connect(), /NODE_NOT_READY/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['grpc-metadata-macaroon'], undefined);
  assert.equal(p.isConnected, false);
});
test('an unreadable invoice stays unknown to strict callers', async () => {
  const p = new LndWalletProvider('a', {
    host: 'localhost',
    port: 8080,
    permissions: [],
    trust: { mode: 'system' },
  });
  await assert.rejects(p.lookupInvoice('11'.repeat(32), { strict: true }), /NODE_RECONNECT/);
});
test('a payment opens on a node that knows no such invoice, or never created one', async () => {
  const paymentHash = 'ab'.repeat(32);
  for (const message of ['unable to locate invoice', 'there are no existing invoices']) {
    const provider = new LndWalletProvider('node', { host: '127.0.0.1', port: 8080, permissions: ['invoices:read', 'offchain:read'] }, {
      credentials: async () => ({ macaroon: 'aa', trust: { mode: 'system' } }),
      request: async ({ url }) => {
        const path = new URL(url).pathname;
        if (path === '/v1/state') return { status: 200, body: '{"state":"SERVER_ACTIVE"}' };
        if (path.startsWith('/v1/invoice/')) return { status: 404, body: JSON.stringify({ code: 5, message }) };
        if (path.startsWith('/v2/router/track/')) return { status: 404, body: JSON.stringify({ error: { code: 5, message: "payment isn't initiated" } }) };
        return { status: 200, body: '{}' };
      },
    });
    await provider.connect();
    assert.deepEqual(await provider.lookupInvoice(paymentHash, { strict: true }), { paid: false }, message);
    assert.equal(await provider.getPayment(paymentHash), null, message);
  }
});

test('history consumes each source with its own cursor across interleaved pages', async () => {
  const fake = (n, inc) =>
    inc
      ? {
          add_index: String(n),
          r_hash: n.toString(16).padStart(64, '0'),
          state: 'ACCEPTED',
          value: '5',
          expiry: '600',
          creation_date: String(2 * n),
        }
      : {
          payment_index: String(n),
          payment_hash: n.toString(16).padStart(64, '0'),
          status: 'IN_FLIGHT',
          value_sat: '7',
          fee_sat: '0',
          creation_time_ns: String(BigInt(2 * n - 1) * 1000000000n),
        };
  const paths = [];
  async function rpc(path) {
    paths.push(path);
    const url = new URL(path, 'https://node');
    const inc = url.pathname.endsWith('invoices');
    const cursor = Number(url.searchParams.get('index_offset')) || 6;
    const indexes = [1, 2, 3, 4, 5].filter((x) => x < cursor).slice(-2);
    return { [inc ? 'invoices' : 'payments']: indexes.map((n) => fake(n, inc)) };
  }
  const rows = [];
  for await (const r of nodeHistory(rpc, { history: true, lookup: true }, 2)) rows.push(r);
  assert.deepEqual(
    rows.map((r) => r.timestamp),
    [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  );
  assert.equal(new Set(rows.map((r) => r.id)).size, 10);
  assert.equal(paths.filter((p) => p.includes('index_offset=2')).length, 2);
});

test('pay and recover only on verified hash, amount and proof; an ambiguous response never triggers another send', async () => {
  const { invoiceFor } = await import('../../utils/__tests__/lnurlPayFixtures.js');
  const preimage = '42'.repeat(32);
  const paymentHash = bytesHex(new Uint8Array(await crypto.subtle.digest('SHA-256', hexBytes(preimage))));
  const invoice = invoiceFor(0, { paymentHash });
  const settled = {
    payment_hash: paymentHash, payment_preimage: preimage, status: 'SUCCEEDED',
    value_msat: '100000', fee_msat: '1100',
  };
  const duplicate = { status: 409, body: JSON.stringify({ message: 'already paid' }) };
  const stream = (row) => ({ status: 200, body: JSON.stringify({ result: row }) + '\n' });
  const trust = { mode: 'system' };
  const config = { host: 'node.home', port: 8080, permissions: ['offchain:read', 'offchain:write'], trust };
  const posts = [];
  let replies = [];
  const provider = new LndWalletProvider('test', config, {
    credentials: async () => ({ macaroon: 'aaaa', trust }),
    request: async (req) => {
      if (req.url.endsWith('/v1/state')) return { status: 200, body: '{"state":"SERVER_ACTIVE"}' };
      if (req.url.endsWith('/balance/channels')) return { status: 200, body: '{}' };
      if (req.url.endsWith('/v1/channels/pending')) return { status: 200, body: '{}' };
      if (req.url.includes('/v1/channels?')) return { status: 200, body: JSON.stringify({channels:[{
        active:true, local_balance:'500', remote_balance:'500', local_chan_reserve_sat:'0', remote_chan_reserve_sat:'0'
      }]}) };
      if (req.method === 'POST') posts.push(JSON.parse(req.body));
      const response = replies.shift();
      if (response instanceof Error) throw response;
      assert.ok(response);
      return response;
    },
  });
  await provider.connect();
  const pay = (feeLimitSats) => provider.payInvoice({ invoice, amountSats: 100, feeLimitSats });
  await assert.rejects(provider.payInvoice({
    invoice: invoiceFor(21, { paymentHash }), amountSats: 20, feeLimitSats: 3,
  }), {code: 'NODE_INVALID_AMOUNT', neverSent: true});
  await assert.rejects(pay(), {code: 'NODE_INVALID_AMOUNT', neverSent: true}, 'never without a fee limit');
  assert.equal(posts.length, 0);
  config.expiresAt = Date.now() - 1;
  await assert.rejects(pay(3), {code: 'NODE_KEY_EXPIRED', rejectedBeforeDispatch: true});
  assert.equal(posts.length, 0);
  delete config.expiresAt;
  replies = [duplicate, stream(settled)];
  assert.deepEqual(await pay(3), { status: 'completed', id: 'out-' + paymentHash, amount: 100, paymentHash, preimage, fee: 2 });
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0], { payment_request: invoice, amt: '100', fee_limit_sat: '3', timeout_seconds: 60, max_parts: 16, no_inflight_updates: true });
  for (const responses of [
    [duplicate, stream({ ...settled, value_msat: '99000' })],
    [stream({ ...settled, payment_preimage: 'dd'.repeat(32) })],
    [duplicate, new Error('dropped')],
    [new Error('client timed out')],
    [Object.assign(new Error('transport ended'), { code: 'NODE_NETWORK_ERROR' })],
  ]) {
    replies = responses;
    const before = posts.length;
    await assert.rejects(pay(3), { code: 'PAYMENT_UNCONFIRMED', paymentHash });
    assert.equal(posts.length, before + 1);
  }
  // The native layer reports a refused certificate only before anything was sent.
  replies = [Object.assign(new Error('certificate refused'), { code: 'NODE_TLS_ERROR' })];
  await assert.rejects(pay(3), { code: 'NODE_TLS_ERROR', rejectedBeforeDispatch: true });
  replies = [stream({ payment_hash: paymentHash, status: 'FAILED', failure_reason: 'FAILURE_REASON_NO_ROUTE' })];
  await assert.rejects(pay(3), { code: 'PAYMENT_FAILED', paymentHash });
  replies = [stream({ payment_hash: paymentHash, status: 'INITIATED' }), stream(settled),
    { status: 404, body: JSON.stringify({ error: { code: 5, message: "payment isn't initiated" } }) },
    { status: 404, body: '{}' }];
  assert.equal((await provider.outgoingPayment(paymentHash)).status, 'pending');
  assert.equal((await provider.outgoingPayment(paymentHash)).status, 'completed');
  assert.equal((await provider.outgoingPayment(paymentHash)).status, 'never_sent');
  await assert.rejects(provider.outgoingPayment(paymentHash), /NODE_RPC_ERROR/);
});

test('active liquidity subtracts each reserve, caps it per channel and leaves room for the fee cap', async () => {
  const {channelSummary, canReadNodeChannels, maxNodePayment} = await import('../../utils/nodeChannels.js');
  const channel = (active,local,remote) => ({active,local_balance:String(local),remote_balance:String(remote),
    local_constraints:{chan_reserve_sat:'10'},remote_constraints:{chan_reserve_sat:'20'}});
  const totals = channelSummary([channel(true,115,130),channel(true,5,7),channel(false,60,62)]);
  assert.deepEqual(totals,{send:105,receive:110,offline:50,held:25});
  assert.equal(maxNodePayment(totals.send),102);
  // A closing channel can still be listed as open and active: it adds nothing to what can be sent or received.
  const point = 'ab'.repeat(32) + ':0', closing = {...channel(true,115,130), channel_point:point};
  for (const field of ['waiting_close_channels', 'pending_force_closing_channels']) {
    assert.deepEqual(channelSummary([closing], {[field]:[{channel:{channel_point:point}}]}), {send:0,receive:0,offline:0,held:0});
  }
  assert.throws(() => channelSummary([closing], {waiting_close_channels:{}}), /NODE_INVALID_CHANNELS/);
  assert.equal(canReadNodeChannels({permissions:['offchain:read'],caveats:{account:true}}),false);
  assert.equal(canReadNodeChannels({permissions:['invoices:read']}),false);
});

test('channel details preserve the funding outpoint and keep pending funds outside payment limits', async () => {
  const {nodeChannelList} = await import('../../utils/nodeChannels.js');
  const template = {
    remote_pubkey:'02' + 'ab'.repeat(32), peer_alias:'Local peer', channel_point:'1'.repeat(64) + ':0',
    active:true, capacity:'1100', local_balance:'800', remote_balance:'300',
    local_chan_reserve_sat:'10', remote_chan_reserve_sat:'20', private:true, initiator:false,
  };
  const {remote_pubkey, active, peer_alias, ...pendingFields} = template;
  const pendingChannel = {...pendingFields, channel_point:'2'.repeat(64) + ':1', remote_node_pub:template.remote_pubkey, initiator:'INITIATOR_LOCAL'};
  const pending = {pending_open_channels:[], waiting_close_channels:[], pending_force_closing_channels:[]};
  const result = nodeChannelList([template], {...pending, pending_open_channels:[{channel:pendingChannel}]});
  assert.deepEqual(result.summary, {send:790, receive:280, offline:0, held:10});
  assert.deepEqual(result.rows.map(row => [row.state, row.opener, row.advertised]), [
    ['Online','Other node',false], ['Opening','You',false],
  ]);
  assert.ok(result.rows[1].name.endsWith(template.remote_pubkey.slice(-6)));
  const closing = nodeChannelList([template], {
    ...pending, pending_force_closing_channels:[{channel:{...pendingChannel,channel_point:template.channel_point}, limbo_balance:'17', closing_txid:'3'.repeat(64)}],
  });
  assert.equal(closing.rows.length, 1);
  assert.equal(closing.rows[0].state, 'Closing');
  assert.equal(closing.rows[0].locked, 17);
  assert.equal(closing.summary.send, 0);
  assert.throws(() => nodeChannelList([template], {waiting_close_channels:null}), /NODE_INVALID_CHANNELS/);
});

test('a scoped or unreadable wallet cannot list channels', async () => {
  for (const [permissions, caveats] of [[[],{}], [['offchain:read'], {account:true}]]) {
    const p = new LndWalletProvider('node',{host:'localhost',port:8080,permissions,caveats},
      { request: () => assert.fail('must refuse before requesting channels') });
    await assert.rejects(p.listChannels(), /NODE_INSUFFICIENT_ACCESS/);
  }
});

test('history omits an unverifiable or multi-part AMP preimage and preserves the payment row', async () => {
  const {invoiceRow, outgoingRow} = await import('../../utils/lndHistory.js');
  const hash = 'ad'.repeat(32), preimage = 'be'.repeat(32);
  const invoice = {r_hash:hash, state:'SETTLED', amt_paid_sat:'79', creation_date:'1', settle_date:'2', expiry:'60', r_preimage:preimage};
  assert.equal(invoiceRow(invoice).preimage,null);
  assert.equal(invoiceRow({...invoice,is_amp:true}).preimage,null);
  assert.equal(outgoingRow({payment_hash:hash,status:'SUCCEEDED',value_sat:'79',fee_sat:'0',creation_time_ns:'1',payment_preimage:preimage}).preimage,null);
});

test('a pinned node that presents another certificate reads as a changed certificate from the first request', async () => {
  const trust = { mode: 'pin', sha256: 'ab'.repeat(32) };
  const provider = new LndWalletProvider('pinned', { host: 'node.home', port: 8080, permissions: ['offchain:read'], trust }, {
    credentials: async () => ({ macaroon: 'aaaa', trust }),
    request: async () => { throw Object.assign(new Error('handshake'), { code: 'NODE_TLS_ERROR' }); },
  });
  await assert.rejects(provider.connect(), { code: 'NODE_CERT_CHANGED', rejectedBeforeDispatch: true });
});

test('a typed address may carry its scheme and port, plain http is refused by name', async () => {
  const { readNodeAddress } = await import('../../utils/lndConnect.js');
  assert.deepEqual(readNodeAddress('https://node.home:10009/'), { host: 'node.home', port: 10009 });
  assert.deepEqual(readNodeAddress('https://node.home:443'), { host: 'node.home', port: 443 });
  assert.deepEqual(readNodeAddress('[fe80::1]:8080'), { host: 'fe80::1', port: 8080 });
  assert.deepEqual(readNodeAddress('fe80::1'), { host: 'fe80::1', port: null });
  assert.throws(() => readNodeAddress('http://node.home:8080'), /NODE_HTTPS_ONLY/);
  assert.throws(() => readNodeAddress('https://node.home/v1'), /NODE_INVALID_CONNECTION/);
});
