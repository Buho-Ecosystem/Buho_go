/** The support log: kept across restarts, bounded by rotation, never in the way (services/supportLog.js). */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHANNEL_SEGMENTS, createSupportLog, FLUSH_MS, MAX_AGE_MS, SDK_FLUSH_MS, SEGMENT_BYTES, SUPPORT_LOG_PREFIX } from '../supportLog.js'

function memory({ quota = Infinity } = {}) {
  const data = new Map()
  const size = () => [...data.values()].reduce((sum, value) => sum + value.length, 0)
  return {
    data,
    writes: 0,
    getItem: name => (data.has(name) ? data.get(name) : null),
    setItem(name, value) {
      if (size() - (data.get(name)?.length || 0) + value.length > quota) throw new Error('QuotaExceededError')
      this.writes += 1
      data.set(name, value)
    },
    removeItem: name => { data.delete(name) },
    size,
  }
}
function clock(start = 1_800_000_000_000) {
  const state = { now: start, timers: [] }
  return {
    state,
    now: () => state.now,
    setTimer: (fn, ms) => { const timer = { fn, at: state.now + ms }; state.timers.push(timer); return timer },
    clearTimer: timer => { state.timers = state.timers.filter(other => other !== timer) },
    advance(ms) { state.now += ms; for (const timer of state.timers.filter(t => t.at <= state.now)) { state.timers = state.timers.filter(t => t !== timer); timer.fn() } },
  }
}
const open = (storage, time) => createSupportLog({ storage, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer })

test('a forced restart loses nothing that was written: errors at once, the rest within moments', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  log.record('spark', 'info', 'wallet a41f9c connected')
  assert.equal(storage.writes, 0, 'an ordinary line waits')
  // The app is killed before the wait is over: that one line is all that can be lost.
  assert.deepEqual(open(storage, time).read(), [])

  log.record('send', 'error', 'lnbits 0c93d1: refused (INSUFFICIENT_BALANCE)')
  assert.ok(storage.writes > 0, 'an error is written at once, and takes what waited with it')
  const afterCrash = open(storage, time).read()
  assert.deepEqual(afterCrash.map(entry => [entry.source, entry.level, entry.text]), [
    ['spark', 'info', 'wallet a41f9c connected'],
    ['send', 'error', 'lnbits 0c93d1: refused (INSUFFICIENT_BALANCE)'],
  ])

  log.record('nwc', 'info', 'wallet 77b2e0 connected')
  time.advance(FLUSH_MS)
  assert.equal(open(storage, time).read().length, 3, 'written after the wait')
  log.record('app', 'info', 'going to the background')
  log.flush()
  assert.equal(open(storage, time).read().length, 4, 'and when the app says so')
})

test('the log never grows past its budget: the oldest segment goes, the newest lines stay', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  const line = number => `line ${String(number).padStart(6, '0')} ${'x'.repeat(180)}`
  for (let number = 0; number < 6000; number += 1) { log.record('spark', 'info', line(number)); time.advance(200) }
  log.flush()
  const budget = CHANNEL_SEGMENTS.app * SEGMENT_BYTES
  const kept = [...storage.data.entries()].filter(([name]) => name.startsWith(`${SUPPORT_LOG_PREFIX}:app:`))
  assert.ok(kept.length <= CHANNEL_SEGMENTS.app, `${kept.length} segments`)
  assert.ok(kept.reduce((sum, [, value]) => sum + value.length, 0) <= budget)
  for (const [, value] of kept) assert.ok(value.length <= SEGMENT_BYTES)
  const entries = open(storage, time).read()
  assert.equal(entries.at(-1).text, line(5999), 'the newest line is there')
  assert.ok(entries.length > 300 && entries.length < 6000)
  // Whole and in order: no line cut in half, none out of place.
  entries.forEach((entry, index) => { if (index) assert.equal(Number(entry.text.slice(5, 11)), Number(entries[index - 1].text.slice(5, 11)) + 1) })
})

test('a talkative SDK never pushes out the app\'s own record', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  log.record('send', 'error', 'spark a41f9c: refused (NO_ROUTE)')
  log.record('sdk', 'warn', 'operator did not answer', { channel: 'sdk' })
  for (let number = 0; number < 6000; number += 1) log.record('sdk', 'debug', `sync round ${number} ${'y'.repeat(150)}`, { channel: 'sdkdebug' })
  log.flush()
  const entries = open(storage, time).read()
  assert.equal(entries.filter(entry => entry.source === 'send').length, 1, 'the payment')
  assert.equal(entries.filter(entry => entry.level === 'warn').length, 1, 'and the SDK\'s own warning')
  const most = Object.values(CHANNEL_SEGMENTS).reduce((sum, count) => sum + count, 0) * SEGMENT_BYTES
  assert.ok(storage.size() <= most + 200, 'the whole log has a ceiling')
  // An SDK warning is not the app's emergency: it waits with the SDK's other lines, and never past SDK_FLUSH_MS.
  const calm = memory(), later = clock()
  const quiet = open(calm, later)
  quiet.record('sdk', 'warn', 'operator did not answer', { channel: 'sdk' })
  assert.equal(calm.writes, 0)
  later.advance(SDK_FLUSH_MS)
  assert.ok(calm.writes > 0)
  // The app's own line shortens the wait for all of them.
  quiet.record('sdk', 'debug', 'step', { channel: 'sdkdebug' })
  quiet.record('spark', 'info', 'wallet a41f9c healthy')
  const before = calm.writes
  later.advance(FLUSH_MS)
  assert.ok(calm.writes > before)
  assert.equal(open(calm, later).read().length, 3)
})

test('the same line straight away is counted, not stored again', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  for (let count = 0; count < 500; count += 1) log.record('nwc', 'warn', 'wallet 77b2e0: relay gave no answer (NO_ANSWER)')
  log.record('nwc', 'info', 'wallet 77b2e0 connected again')
  log.record('nwc', 'warn', 'wallet 77b2e0: relay gave no answer (NO_ANSWER)')
  assert.deepEqual(open(storage, time).read().map(entry => entry.text), [
    'wallet 77b2e0: relay gave no answer (NO_ANSWER) (500 times)',
    'wallet 77b2e0 connected again',
    'wallet 77b2e0: relay gave no answer (NO_ANSWER)',
  ])
})

test('lines are read by when they happened, across both channels, and a period cuts exactly', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  const DAY = 24 * 60 * 60 * 1000
  log.record('app', 'info', 'eight days ago'); time.advance(6 * DAY)
  log.record('sdk', 'warn', 'two days ago', { channel: 'sdk' }); time.advance(DAY)
  const dayStart = time.state.now
  log.record('app', 'info', 'exactly a day ago'); time.advance(DAY - 1)
  log.record('sdk', 'info', 'just now', { channel: 'sdk' }); time.advance(1)
  log.flush()
  const read = since => open(storage, time).read({ since }).map(entry => entry.text)
  assert.deepEqual(read(0), ['eight days ago', 'two days ago', 'exactly a day ago', 'just now'])
  assert.deepEqual(read(time.state.now - DAY), ['exactly a day ago', 'just now'], 'the last 24 hours include the line at their edge')
  assert.equal(time.state.now - DAY, dayStart)
  assert.deepEqual(read(time.state.now - DAY + 1), ['just now'])
  assert.deepEqual(read(time.state.now - 7 * DAY), ['two days ago', 'exactly a day ago', 'just now'])
  assert.deepEqual(read(time.state.now + 1), [])
})

test('what is older than the log keeps is dropped when the app starts', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  const filler = 'z'.repeat(300)
  for (let number = 0; number < 120; number += 1) log.record('app', 'info', `old ${number} ${filler}`)
  time.advance(MAX_AGE_MS + 1000)
  for (let number = 0; number < 3; number += 1) log.record('app', 'info', `new ${number}`)
  log.flush()
  const texts = open(storage, time).read().map(entry => entry.text)
  assert.ok(texts.includes('new 2'))
  assert.ok(texts.filter(text => text.startsWith('old')).length === 0, 'even expired lines in a mixed segment are gone')
})

test('clear empties it for good, and it goes on writing afterwards', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  for (let number = 0; number < 300; number += 1) log.record('app', 'warn', `before ${number} ${'q'.repeat(200)}`)
  log.clear()
  assert.deepEqual(log.read(), [])
  assert.deepEqual([...storage.data.keys()], [`${SUPPORT_LOG_PREFIX}:index`], 'no segment is left behind')
  log.record('app', 'warn', 'after')
  assert.deepEqual(open(storage, time).read().map(entry => entry.text), ['after'])
})

test('every line is cleaned on its way in: what is stored is already safe to share', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  const phrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
  log.record('app', 'error', `restore failed for ${phrase} at bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq`)
  const raw = [...storage.data.values()].join('\n')
  assert.equal(raw.includes('sausage'), false)
  assert.equal(raw.includes('bc1qar0'), false)
  assert.match(log.read()[0].text, /^restore failed for \[removed words\] at bc…\(42 chars\)$/)
})

test('it never throws: no storage, a full one, a broken one, damaged contents', () => {
  const time = clock()
  // No storage at all: kept in memory.
  const inMemory = open(null, time)
  inMemory.record('app', 'error', 'kept in memory')
  assert.equal(inMemory.read().length, 1)
  // A storage with little room: the oldest lines make way and the newest are written.
  const small = memory({ quota: 3 * SEGMENT_BYTES })
  const squeezed = open(small, time)
  for (let number = 0; number < 2000; number += 1) { squeezed.record('app', 'warn', `tight ${number} ${'w'.repeat(200)}`); time.advance(200) }
  assert.ok(small.size() <= 3 * SEGMENT_BYTES)
  assert.equal(open(small, time).read().at(-1).text.startsWith('tight 1999'), true)
  // A storage that refuses everything.
  const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }
  const refused = open(broken, time)
  assert.doesNotThrow(() => { refused.record('app', 'error', 'still fine'); refused.flush(); refused.clear() })
  // Damaged contents are skipped, line by line.
  const damaged = memory()
  damaged.data.set(`${SUPPORT_LOG_PREFIX}:index`, '{"app":{"first":0,"last":0},"sdk":"nonsense"}')
  damaged.data.set(`${SUPPORT_LOG_PREFIX}:app:0`, `garbage\n${(1_800_000_000_000).toString(36)}\tinfo\tspark\twallet a41f9c connected\n\t\t\t`)
  assert.deepEqual(open(damaged, time).read().map(entry => entry.text), ['wallet a41f9c connected'])
  assert.doesNotThrow(() => open({ ...memory(), getItem: () => '{not json' }, time).record('app', 'info', 'x'))
})

test('alternating errors preserve the payment, first and last times, counts and a bounded number of writes', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  const start = time.now()
  log.record('send', 'warn', 'payment not confirmed')
  for (let i = 0; i < 10_000; i++) {
    log.record('network', 'error', i % 2 ? 'offline' : 'timed out')
    time.advance(10)
  }
  log.flush()
  const entries = open(storage, time).read()
  assert.equal(entries.length, 3)
  assert.equal(entries[0].source, 'send')
  assert.equal(entries[1].first, start)
  assert.equal(entries[1].at, start + 99980)
  assert.equal(entries[1].count, 5000)
  assert.equal(entries[2].count, 5000)
  assert.ok(storage.writes < 60, storage.writes + ' writes')
})

test('different messages from a noisy component are counted without silencing other sources or severities', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  for (let i = 0; i < 10000; i++) log.record('relay', 'warn', 'attempt ' + i)
  log.record('sync', 'warn', 'sync delayed')
  log.record('relay', 'critical', 'stopped')
  log.record('action', 'info', 'History opened')
  log.flush()
  const events = open(storage, time).read()
  assert.equal(events.filter(e => e.source === 'relay' && e.level === 'warn').length, 61)
  assert.equal(events.find(e => e.text.startsWith('Further events')).count, 9940)
  assert.deepEqual(events.slice(-3).map(e => e.text), ['sync delayed', 'stopped', 'History opened'])
})

test('startup protects the previous session even after rotation, with no duplicates, and expiry includes the snapshot', () => {
  const storage = memory(), time = clock()
  const first = open(storage, time)
  first.record('app', 'critical', 'problem before restart')
  const log = open(storage, time)
  log.protectPrevious()
  assert.equal(log.read().length, 1)
  for (let i = 0; i < 1800; i++) {
    time.advance(200)
    log.record('app', 'critical', i + ' ' + 'ä'.repeat(350))
  }
  log.flush()
  const regular = [...storage.data].filter(([key]) => key.includes(':critical:')).map(([, value]) => value)
  assert.ok(regular.every(segment => Buffer.byteLength(segment) <= SEGMENT_BYTES))
  assert.ok(!regular.join('').includes('before restart'))
  assert.equal(log.read().filter(e => e.text.includes('before restart')).length, 1)
  time.advance(MAX_AGE_MS + 1)
  log.prune()
  assert.deepEqual(log.read(), [])
  assert.ok(![...storage.data.values()].join('').includes('before restart'))
})

test('every channel full and the session before kept beside it, the log stays under 10 MB', () => {
  const storage = memory(), time = clock()
  const log = open(storage, time)
  const writers = {
    app: ['app', 'info'], warn: ['app', 'warn'], error: ['app', 'error'], critical: ['app', 'critical'],
    action: ['action', 'info'], payment: ['send', 'info'], spark: ['spark', 'info', { channel: 'spark' }],
    sdk: ['sdk', 'info', { channel: 'sdk' }], sdkdebug: ['sdk', 'debug', { channel: 'sdkdebug' }],
  }
  assert.deepEqual(Object.keys(writers).sort(), Object.keys(CHANNEL_SEGMENTS).sort(), 'a new channel counts here too')
  for (const [name, [source, level, options]] of Object.entries(writers)) {
    for (let written = 0, i = 0; written < (CHANNEL_SEGMENTS[name] + 1) * SEGMENT_BYTES; written += 700, i++) {
      time.advance(200)
      log.record(source, level, i + ' ' + 'ä'.repeat(350), options)
    }
  }
  log.flush()
  open(storage, time).protectPrevious()
  const total = [...storage.data.values()].reduce((sum, value) => sum + Buffer.byteLength(value), 0)
  assert.ok(total > 9_000_000 && total <= 10_000_000, total + ' bytes')
})

test('a Spark wallet that recovers and fails again leaves both failures, not one with a count', () => {
  const log = open(memory(), clock())
  const failed = () => log.record('spark', 'warn', 'wallet a41f9c failed')
  failed()
  log.record('spark', 'info', 'wallet a41f9c ok', { channel: 'spark' })
  failed()
  assert.deepEqual(log.read().map(entry => entry.text), ['wallet a41f9c failed', 'wallet a41f9c ok', 'wallet a41f9c failed'])
})

test('an older three-channel index can acquire new categories without losing them on restart', () => {
  const storage = memory(), time = clock()
  storage.setItem(SUPPORT_LOG_PREFIX + ':index', JSON.stringify({ app: { first: 0, last: 0 } }))
  const log = open(storage, time)
  log.record('action', 'info', 'History opened')
  log.record('receive', 'info', 'Invoice created')
  log.record('send', 'warn', 'payment not confirmed')
  assert.deepEqual(open(storage, time).read().map(e => e.source), ['action', 'receive', 'send'])
})
