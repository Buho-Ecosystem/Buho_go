/** What the support log says about connections, payments and the Spark SDK, for every kind of wallet (utils/supportLogEvents.js). */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connectionChanges, connectionSnapshot, sdkLine, sendOutcome, sparkEvent } from '../supportLogEvents.js'

const store = (states) => ({
  wallets: [{ id: 'spark-1-a41f9c', type: 'spark' }, { id: 'lnbits-0c93d1', type: 'lnbits' }, { id: 'nwc-77b2e0', type: 'nwc' }, { id: 'arkade-e5510b', type: 'arkade' }].filter(w => w.id in states),
  connectionStates: states,
})
const texts = lines => lines.map(line => `${line.source} ${line.level} ${line.text}`)

test('every kind of wallet leaves the same lines for the same things', () => {
  const none = connectionSnapshot(store({}))
  const up = connectionSnapshot(store({ 'spark-1-a41f9c': { connected: true }, 'lnbits-0c93d1': { connected: true }, 'nwc-77b2e0': { connected: true }, 'arkade-e5510b': { connected: true } }))
  assert.deepEqual(texts(connectionChanges(none, up)), [
    'spark info wallet a41f9c connected', 'lnbits info wallet 0c93d1 connected', 'nwc info wallet 77b2e0 connected', 'arkade info wallet e5510b connected',
  ])
  assert.deepEqual(connectionChanges(up, up), [], 'nothing changed, nothing said')
  const trouble = connectionSnapshot(store({
    'spark-1-a41f9c': { connected: true },
    'lnbits-0c93d1': { connected: false, error: 'Request failed with status code 401' },
    'nwc-77b2e0': { connected: false, error: { code: 'NO_ANSWER', message: 'relay silent' } },
    'arkade-e5510b': { connected: false },
  }))
  assert.deepEqual(texts(connectionChanges(up, trouble)), [
    'lnbits warn wallet 0c93d1 not connected: Request failed with status code 401',
    'nwc warn wallet 77b2e0 not connected: NO_ANSWER',
    'arkade warn wallet e5510b lost its connection',
  ])
  assert.deepEqual(connectionChanges(trouble, trouble), [], 'the same failure is said once')
  const gone = connectionSnapshot(store({ 'spark-1-a41f9c': { connected: true } }))
  assert.deepEqual(texts(connectionChanges(trouble, gone)).sort(), ['arkade info wallet e5510b removed', 'lnbits info wallet 0c93d1 removed', 'nwc info wallet 77b2e0 removed'])
  assert.deepEqual(connectionSnapshot({}), {})
})

test('a payment leaves its result and its code, never what was paid or to whom', () => {
  const send = { walletId: 'lnbits-0c93d1', walletType: 'lnbits', target: 'lnbc2500u1secret', amountSats: 250000, context: 'send' }
  assert.deepEqual(sendOutcome(send), { source: 'send', level: 'info', text: 'lnbits 0c93d1: paid' })
  const failed = sendOutcome(send, Object.assign(new Error('Insufficient balance'), { code: 'INSUFFICIENT_BALANCE' }))
  assert.deepEqual(failed, { source: 'send', level: 'error', text: 'lnbits 0c93d1: not paid (INSUFFICIENT_BALANCE): Insufficient balance' })
  for (const leaked of ['lnbc2500', '250000']) assert.equal(JSON.stringify([sendOutcome(send), failed]).includes(leaked), false)
  assert.equal(sendOutcome({ walletId: 'spark-1-a41f9c', walletType: 'spark', context: 'auto-transfer' }).text, 'spark a41f9c: paid (auto-transfer)')
  assert.equal(sendOutcome({}, new Error('')).text, 'wallet none: not paid: no reason given')
})

test('the Spark connection\'s record and the SDK\'s lines keep their weight', () => {
  assert.deepEqual(sparkEvent({ t: 1, w: 'a41f9c', event: 'healthy' }), { source: 'spark', level: 'info', text: 'wallet a41f9c healthy' })
  assert.deepEqual(sparkEvent({ t: 1, w: 'a41f9c', event: 'sync-failed', code: 'TIMEOUT', attempt: 3, detail: { secret: 'x' } }), { source: 'spark', level: 'warn', text: 'wallet a41f9c sync-failed code=TIMEOUT attempt=3' })
  // The SDK's levels come in either case; step-by-step lines get a channel of their own; trace is not kept.
  assert.deepEqual(sdkLine({ level: 'WARN', line: 'operator timeout' }), { source: 'sdk', level: 'warn', text: 'operator timeout', channel: 'sdk' })
  assert.deepEqual(sdkLine({ level: 'error', line: 'pull failed' }), { source: 'sdk', level: 'error', text: 'pull failed', channel: 'sdk' })
  assert.deepEqual(sdkLine({ level: 'info', line: 'Database is up to date' }), { source: 'sdk', level: 'info', text: 'Database is up to date', channel: 'sdk' })
  assert.deepEqual(sdkLine({ level: 'DEBUG', line: 'step' }), { source: 'sdk', level: 'debug', text: 'step', channel: 'sdkdebug' })
  assert.equal(sdkLine({ level: 'TRACE', line: 'noise' }), null)
  assert.equal(sdkLine({ level: 'INFO', line: '' }), null)
  assert.equal(sdkLine(null), null)
})
