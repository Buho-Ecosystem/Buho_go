import { lndFeeLimit } from './payingWallets.js';
import { useAllKeepingAllowance } from './useAll.js';
import { safeAmount } from './lndCodec.js';

export function canReadNodeChannels(data) {
  return Array.isArray(data?.permissions) && data.permissions.includes('offchain:read') && !data.caveats?.account;
}

export function channelAmounts(channel) {
  const local = safeAmount(channel.local_balance), remote = safeAmount(channel.remote_balance);
  const localReserve = safeAmount(channel.local_constraints?.chan_reserve_sat ?? channel.local_chan_reserve_sat);
  const remoteReserve = safeAmount(channel.remote_constraints?.chan_reserve_sat ?? channel.remote_chan_reserve_sat);
  const held = Math.min(local, localReserve);
  return { send: local - held, receive: Math.max(0, remote - remoteReserve), held };
}

function pendingEntries(pending) {
  const entries = [];
  for (const [field, state] of [
    ['pending_open_channels', 'Opening'], ['waiting_close_channels', 'Closing'],
    ['pending_force_closing_channels', 'Closing'],
  ]) {
    const rows = pending[field] === undefined ? [] : pending[field];
    if (!Array.isArray(rows)) throw new Error('NODE_INVALID_CHANNELS');
    for (const entry of rows) {
      if (!/^[a-f\d]{64}:\d+$/i.test(entry?.channel?.channel_point || '')) throw new Error('NODE_INVALID_CHANNELS');
      entries.push({entry, field, state});
    }
  }
  return entries;
}

export function channelSummary(channels, pending = {}) {
  if (!Array.isArray(channels)) throw new Error('NODE_INVALID_CHANNELS');
  const total = { send: 0, receive: 0, offline: 0, held: 0 };
  const transitioning = new Set(pendingEntries(pending).map(({entry}) => entry.channel.channel_point));
  for (const channel of channels) {
    if (transitioning.has(channel.channel_point)) continue;
    const { send, receive, held } = channelAmounts(channel);
    if (channel.active === true) {
      total.send = safeAmount(total.send + send);
      total.receive = safeAmount(total.receive + receive);
    } else total.offline = safeAmount(total.offline + send);
    total.held = safeAmount(total.held + held);
  }
  return total;
}

export const maxNodePayment = capacity => useAllKeepingAllowance(capacity, lndFeeLimit);

// Pending and open lists can overlap while a channel changes state. Its funding
// outpoint, unlike the peer's name or public key, identifies a single channel.
export function nodeChannelList(channels, pending) {
  const summary = channelSummary(channels, pending);
  const rows = new Map();
  function add(channel, state, details = {}) {
    const point = channel?.channel_point;
    if (typeof point !== 'string' || !/^[a-f\d]{64}:\d+$/i.test(point)) throw new Error('NODE_INVALID_CHANNELS');
    const peer = channel.remote_pubkey || channel.remote_node_pub;
    if (typeof peer !== 'string' || !/^(02|03)[a-f\d]{64}$/i.test(peer)) throw new Error('NODE_INVALID_CHANNELS');
    const alias = typeof channel.peer_alias === 'string'
      ? Array.from(channel.peer_alias.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()).slice(0, 80).join('') : '';
    const name = alias || rows.get(point)?.name || peer.slice(0, 10) + '…' + peer.slice(-6);
    rows.set(point, {
      point, peer, name, state, capacity: safeAmount(channel.capacity),
      ...channelAmounts(channel), local:safeAmount(channel.local_balance), remote:safeAmount(channel.remote_balance),
      advertised: typeof channel.private === 'boolean' ? !channel.private : rows.get(point)?.advertised ?? null,
      opener: channel.initiator === true || channel.initiator === 'INITIATOR_LOCAL' ? 'You'
        : channel.initiator === false || channel.initiator === 'INITIATOR_REMOTE' ? 'Other node' : rows.get(point)?.opener ?? null,
      ...details,
    });
  }
  for (const channel of channels) add(channel, channel.active === true ? 'Online' : 'Offline');
  for (const {entry, field, state} of pendingEntries(pending)) {
    add(entry.channel, state, {
      closingTx: /^[a-f\d]{64}$/i.test(entry.closing_txid || '') ? entry.closing_txid : null,
      locked: entry.limbo_balance == null ? null : safeAmount(entry.limbo_balance),
      forceClosing: field === 'pending_force_closing_channels',
    });
  }
  return {summary, rows: [...rows.values()]};
}
