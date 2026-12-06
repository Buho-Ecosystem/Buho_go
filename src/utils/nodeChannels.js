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

export function channelSummary(channels) {
  if (!Array.isArray(channels)) throw new Error('NODE_INVALID_CHANNELS');
  const total = { send: 0, receive: 0, offline: 0, held: 0 };
  for (const channel of channels) {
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
