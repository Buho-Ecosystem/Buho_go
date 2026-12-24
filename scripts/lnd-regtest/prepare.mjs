import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const file = fileURLToPath(new URL('./compose.yaml', import.meta.url));
export function compose(...args) {
  return execFileSync('docker', ['compose', '-f', file, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
export const nodes = [
  { name: 'lnd20', port: 18180 },
  { name: 'lnd21', port: 18181 },
];
export const cli = (node, ...args) =>
  JSON.parse(compose('exec', '-T', node, 'lncli', '--network=regtest', ...args) || '{}');
const bitcoin = (...args) =>
  compose(
    'exec',
    '-T',
    'bitcoin',
    'bitcoin-cli',
    '-regtest',
    '-rpcuser=regtest',
    '-rpcpassword=regtest-local',
    ...args,
  );
export async function until(description, check) {
  for (let i = 0; i < 90; i++) {
    try {
      if (await check()) return;
    } catch {
      /* Wait for the local service to start. */
    }
    await delay(1000);
  }
  throw new Error('Timed out waiting for ' + description);
}

export function mineRegtestBlocks(count, address) {
  return bitcoin('generatetoaddress', String(count), address);
}

export async function prepare() {
  compose('up', '-d');
  for (const { name } of nodes) await until(name + ' RPC', () => cli(name, 'getinfo').identity_pubkey);
  const addresses = nodes.map(({ name }) => cli(name, 'newaddress', 'p2wkh').address);
  const mine = (count, address = addresses[0]) => mineRegtestBlocks(count, address);
  if (Number(bitcoin('getblockcount')) < 202) {
    for (const address of addresses) mine(101, address);
    mine(2);
  }
  for (const { name } of nodes) await until(name + ' chain sync', () => cli(name, 'getinfo').synced_to_chain);
  const keys = nodes.map(({ name }) => cli(name, 'getinfo').identity_pubkey);
  if (!cli(nodes[0].name, 'listpeers').peers.some((p) => p.pub_key === keys[1])) {
    cli(nodes[0].name, 'connect', keys[1] + '@' + nodes[1].name + ':9735');
  }
  for (const [i, { name }] of nodes.entries()) {
    const ready = cli(name, 'listchannels').channels.some(
      (c) => c.initiator && c.remote_pubkey === keys[1 - i],
    );
    const pending = cli(name, 'pendingchannels').pending_open_channels.some(
      (c) => c.channel.remote_node_pub === keys[1 - i],
    );
    if (!ready && !pending) {
      await until(
        name + ' spendable funds',
        () => Number(cli(name, 'walletbalance').confirmed_balance) >= 1100000,
      );
      cli(name, 'openchannel', '--node_key=' + keys[1 - i], '--local_amt=1000000');
    }
    if (!ready) {
      mine(6);
      await until(name + ' active channel', () =>
        cli(name, 'listchannels').channels.some((c) => c.initiator && c.active),
      );
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await prepare();
  for (const { name } of nodes) console.log(name, cli(name, 'getinfo').version, 'ready');
}
