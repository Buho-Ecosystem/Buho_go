/**
 * The app's Spark coordinator hands its record to the support log
 * (boot/support-log.js). Without it, a report about a wallet that does not
 * connect says nothing about the connection. The wallet store cannot load in
 * plain Node, so a scripted one stands in for it.
 */
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, test } from 'node:test';

const hooks = `
export const resolve = (specifier, context, next) => specifier.endsWith('/stores/wallet.js')
  ? { url: 'virtual:wallet-store', shortCircuit: true } : next(specifier, context);
export const load = (url, context, next) => url === 'virtual:wallet-store'
  ? { format: 'module', source: 'export const useWalletStore = () => globalThis.__walletStore;', shortCircuit: true } : next(url, context);
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
globalThis.window = new EventTarget();
globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
globalThis.__walletStore = {
  sparkWallets: [{ id: 'spark-1-a41f9c' }],
  connectSparkWallet: async () => { throw new Error('Spark did not answer'); },
};

const { setSparkEventSink, sparkLifecycle } = await import('../sparkLifecycleApp.js');
const failedRun = async () => {
  sparkLifecycle().start();
  while (!sparkLifecycle().diagnostics().some((entry) => entry.event === 'failed')) await new Promise((resolve) => setTimeout(resolve, 5));
};
afterEach(() => { sparkLifecycle().stop(); sparkLifecycle().forget('spark-1-a41f9c'); });

test('a wallet that does not connect leaves its tries in the support log', { timeout: 5000 }, async () => {
  const kept = [];
  setSparkEventSink((entry) => kept.push(`${entry.w} ${entry.event}`.trim()));
  await failedRun();
  assert.deepEqual(kept.slice(0, 3), ['start', 'a41f9c run', 'a41f9c failed']);
});

test('a log that cannot be written never stops the connection', { timeout: 5000 }, async () => {
  setSparkEventSink(() => { throw new Error('storage full'); });
  await failedRun();
  assert.equal(sparkLifecycle().status('spark-1-a41f9c').failures, 1);
});
