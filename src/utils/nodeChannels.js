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
