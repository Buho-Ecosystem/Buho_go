import { hashHex, safeAmount, uint64, verifiedPreimage } from './lndCodec.js';

/** The id a node payment is listed under in history: one per direction, since both carry the same hash. */
export const nodeRowId = (direction, hash) => (direction === 'send' ? 'out-' : 'in-') + hash;

export function paymentAmounts(row) {
  const amountMsat = row.value_msat == null ? uint64(row.value_sat) * 1000n : uint64(row.value_msat);
  const feeMsat = row.fee_msat == null ? uint64(row.fee_sat) * 1000n : uint64(row.fee_msat);
  return { amountMsat, amount: safeAmount((amountMsat + 999n) / 1000n), fee: safeAmount((feeMsat + 999n) / 1000n) };
}

export function invoiceRow(row) {
  const hash = hashHex(row.r_hash);
  return {
    id: nodeRowId('receive', hash),
    paymentHash: hash,
    // The Receive sheet knows its invoice by the hash alone (services/paymentReceipts).
    aliases: [hash],
    type: 'receive',
    amount: safeAmount(row.state === 'SETTLED' ? row.amt_paid_sat : row.value),
    fee: 0,
    timestamp: safeAmount(row.creation_date),
    settled_at: safeAmount(row.settle_date ?? 0),
    status: row.state === 'SETTLED' ? 'completed' : row.state === 'CANCELED' ? 'failed' : 'pending',
    bolt11: row.payment_request,
    description: row.memo || '',
    expiry: safeAmount(row.expiry),
    preimage: row.state === 'SETTLED' && !row.is_amp ? verifiedPreimage(row.r_preimage, hash) : null,
  };
}

export function outgoingRow(row) {
  const hash = hashHex(row.payment_hash);
  const { amount, fee } = paymentAmounts(row);
  return {
    id: nodeRowId('send', hash),
    paymentHash: hash,
    type: 'send',
    amount,
    fee,
    timestamp: Number(uint64(row.creation_time_ns) / 1000000000n),
    status: row.status === 'SUCCEEDED' ? 'completed' : row.status === 'FAILED' ? 'failed' : 'pending',
    bolt11: row.payment_request,
    description: '',
    preimage: row.status === 'SUCCEEDED' ? verifiedPreimage(row.payment_preimage, hash) : null,
  };
}

// The reversed lists have separate indexes. LND returns each selected window oldest first.
async function* historyList(rpc, incoming, pageSize, includeOpen = false) {
  let cursor = 0n;
  const path = incoming
    ? '/v1/invoices?num_max_invoices='
    : '/v1/payments?include_incomplete=true&max_payments=';
  const field = incoming ? 'add_index' : 'payment_index';
  for (;;) {
    const reply = await rpc(path + pageSize + '&reversed=true&index_offset=' + cursor);
    const rows = incoming ? reply.invoices : reply.payments;
    if (!Array.isArray(rows)) throw new Error('NODE_INVALID_HISTORY');
    if (!rows.length) return;
    rows.sort((a, b) => (uint64(a[field]) > uint64(b[field]) ? -1 : 1));
    for (const row of rows) {
      const index = uint64(row[field]);
      if (index === 0n || (cursor !== 0n && index >= cursor)) throw new Error('NODE_INVALID_HISTORY');
      cursor = index;
      if (!incoming || includeOpen || ['SETTLED', 'ACCEPTED'].includes(row.state))
        yield incoming ? invoiceRow(row) : outgoingRow(row);
    }
    if (rows.length < pageSize) return;
  }
}

export async function* nodeHistory(rpc, access, pageSize, invoicesOnly = false) {
  const streams = [];
  if (access.lookup) streams.push(historyList(rpc, true, pageSize, invoicesOnly));
  if (!invoicesOnly && access.history) streams.push(historyList(rpc, false, pageSize));
  const heads = await Promise.all(streams.map((stream) => stream.next()));
  while (heads.some((head) => !head.done)) {
    const i =
      heads.length === 1 ||
      heads[1].done ||
      (!heads[0].done && heads[0].value.timestamp >= heads[1].value.timestamp)
        ? 0
        : 1;
    yield heads[i].value;
    heads[i] = await streams[i].next();
  }
}
