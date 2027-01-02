/** The support log as it is shared and read: periods, the file, and days on the phone's own calendar (utils/supportReport.js). */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SUPPORT_ADDRESS, buildSupportReport, entriesIn, logByDay, newReportCode, periodCounts, periodStart, platformName, supportMail, supportReportName, utcOffset } from '../supportReport.js'

const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR
// A phone's own noon: days are counted on its calendar, whatever zone the test runs in.
const NOW = new Date(2026, 10, 30, 12, 0, 0).getTime()
const entry = (at, text, level = 'info', source = 'app') => ({ at, level, source, text })

test('a period covers exactly what it says, to the millisecond', () => {
  const entries = [
    entry(NOW - 30 * DAY, 'a month ago'),
    entry(NOW - 7 * DAY - 1, 'just over a week'),
    entry(NOW - 7 * DAY, 'a week to the moment'),
    entry(NOW - DAY - 1, 'just over a day'),
    entry(NOW - DAY, 'a day to the moment'),
    entry(NOW - 1, 'a moment ago'),
    entry(NOW, 'now'),
    entry(NOW + 5000, 'from a clock set forward'),
  ]
  assert.deepEqual(entriesIn(entries, 'day', NOW).map(e => e.text), ['a day to the moment', 'a moment ago', 'now'])
  assert.deepEqual(entriesIn(entries, 'week', NOW).map(e => e.text), ['a week to the moment', 'just over a day', 'a day to the moment', 'a moment ago', 'now'])
  assert.equal(entriesIn(entries, 'all', NOW).length, 7, 'everything kept, but nothing dated after now')
  assert.deepEqual(periodCounts(entries, NOW), { day: 3, week: 5, all: 7 })
  assert.deepEqual(periodCounts([], NOW), { day: 0, week: 0, all: 0 })
  assert.equal(periodStart('day', NOW), NOW - DAY)
  assert.equal(periodStart('all', NOW), 0)
  assert.equal(periodStart('fortnight', NOW), NOW - DAY, 'an unknown period shares no more than the default')
})

test('the last 24 hours are 24 hours across a change of the clocks, not a calendar day', () => {
  // 29 March 2026, 12:00 in a zone that moved its clocks forward that night: still 24 elapsed hours.
  const noon = Date.UTC(2026, 2, 29, 10, 0, 0)
  const entries = [entry(noon - DAY - 1, 'outside'), entry(noon - DAY, 'inside'), entry(noon - 23 * HOUR, 'inside too')]
  assert.deepEqual(entriesIn(entries, 'day', noon).map(e => e.text), ['inside', 'inside too'])
})

test('the file says what it is, what it covers and when, and lists the lines in universal time', () => {
  const at = Date.UTC(2026, 10, 30, 13, 2, 11, 987)
  const text = buildSupportReport({
    entries: [entry(at, 'wallet a41f9c connected', 'info', 'spark'), entry(at + 1000, 'lnbits 0c93d1: not paid (INSUFFICIENT_BALANCE): no funds', 'error', 'send')],
    period: 'day',
    now: Date.UTC(2026, 10, 30, 14, 25, 3),
    app: { version: '1.11.0', platform: 'android', system: 'Mozilla/5.0 (Linux; Android 15)\nPixel' },
    wallets: { 'spark-wallet-1-a41f9c': { kind: 'spark', connected: true }, 'lnbits-0c93d1': { kind: 'lnbits', connected: false } },
    code: 'K7F3-92QD',
  })
  const lines = text.split('\n')
  assert.equal(lines[0], 'BuhoGO log for support')
  assert.equal(lines[1], 'Send to: contact@mybuho.de')
  assert.equal(lines[2], 'Log code: K7F3-92QD')
  assert.match(lines[3], /^Created: 2026-11-30 14:25:03Z \(phone time is UTC[+-]\d\d:\d\d\)$/)
  assert.equal(lines[4], 'Covers: the last 24 hours, 2 lines')
  assert.equal(lines[5], 'App: 1.11.0 on Android')
  assert.equal(lines[6], 'System: Mozilla/5.0 (Linux; Android 15) Pixel')
  assert.equal(lines[7], 'Wallets: spark a41f9c connected; lnbits 0c93d1 not connected')
  assert.equal(lines[10], 'Summary')
  assert.match(lines[11], /Errors  1/)
  const timeline = lines.slice(lines.findIndex(line => line.startsWith('Timeline')) + 1)
  assert.equal(timeline[0], '2026-11-30 13:02:11Z  info   spark     wallet a41f9c connected')
  assert.equal(timeline[1], '2026-11-30 13:02:12Z  error  send      lnbits 0c93d1: not paid (INSUFFICIENT_BALANCE): no funds')
  assert.equal(text.includes('spark-wallet-1'), false, 'a wallet is named by the end of its id only')
  assert.match(buildSupportReport({ entries: [entry(at, 'x')], period: 'week', now: at }), /Covers: the last 7 days, 1 line\n/)
  assert.match(buildSupportReport({ entries: [], period: 'all', now: at }), /Covers: everything kept, 0 lines\n.*\n.*\nWallets: none/)
  assert.equal(supportReportName(Date.UTC(2026, 10, 30, 14, 5)), 'buhogo-log-2026-11-30-1405.txt')
  assert.equal(supportReportName(Date.UTC(2026, 10, 30, 14, 5), 'K7F3-92QD'), 'buhogo-log-2026-11-30-1405-K7F3-92QD.txt')
  assert.match(utcOffset(NOW), /^UTC[+-]\d\d:\d\d$/)
})

test('on screen the log goes by the phone\'s own days, newest first', () => {
  const lateYesterday = new Date(2026, 10, 29, 23, 59, 59).getTime()
  const earlyToday = new Date(2026, 10, 30, 0, 0, 0).getTime()
  const entries = [
    entry(new Date(2026, 10, 27, 9, 0, 0).getTime(), 'three days ago'),
    entry(lateYesterday, 'last second of yesterday'),
    entry(earlyToday, 'first second of today'),
    entry(NOW - HOUR, 'an hour ago', 'error'),
  ]
  const days = logByDay(entries, { now: NOW, locale: 'en-GB', today: 'Today', yesterday: 'Yesterday' })
  assert.deepEqual(days.map(day => day.label), ['Today', 'Yesterday', 'Fri 27 Nov'].map((label, index) => (index < 2 ? label : days[2].label)))
  assert.match(days[2].label, /27/)
  assert.deepEqual(days[0].lines.map(line => line.text), ['an hour ago', 'first second of today'], 'midnight belongs to the day it starts')
  assert.deepEqual(days[1].lines.map(line => line.text), ['last second of yesterday'])
  assert.equal(days[0].lines[0].time, '11:00:00')
  assert.equal(days[0].lines[0].level, 'error')
  // The first of a month: yesterday is the last day of the month before.
  const first = new Date(2026, 11, 1, 8, 0, 0).getTime()
  assert.deepEqual(logByDay([entry(new Date(2026, 10, 30, 22, 0, 0).getTime(), 'x')], { now: first, locale: 'en-GB', today: 'Today', yesterday: 'Yesterday' }).map(day => day.label), ['Yesterday'])
  assert.deepEqual(logByDay([], { now: NOW, locale: 'en-GB', today: 'Today', yesterday: 'Yesterday' }), [])
})

test('each shared file gets a code of its own, and the mail names it', () => {
  // Easy to read out and type: no 0 and O, no 1, I and L.
  const codes = new Set()
  for (let count = 0; count < 500; count += 1) {
    const code = newReportCode()
    assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/)
    codes.add(code)
  }
  assert.equal(codes.size, 500, 'made anew every time')
  assert.equal(newReportCode(bytes => bytes.fill(0)), 'AAAA-AAAA')

  const words = { To: 'An', 'What happened, and roughly when?': 'Was ist passiert, und ungefähr wann?' }
  const mail = supportMail({ code: 'K7F3-92QD', version: '1.11.0', platform: 'android', t: key => words[key] || key })
  assert.equal(mail.subject, 'BuhoGO log for support · 1.11.0 · Android · K7F3-92QD')
  assert.deepEqual(mail.text.split('\n'), [
    `An: ${SUPPORT_ADDRESS}`,
    '',
    'Was ist passiert, und ungefähr wann?',
    '(Please write a sentence or two here.)',
    '',
    'The attached log holds no recovery phrase, keys, addresses or names.',
    'BuhoGO support never asks for your recovery phrase.',
  ])
  assert.equal(supportMail({ code: 'K7F3-92QD', platform: 'ios', t: key => key }).subject, 'BuhoGO log for support · iPhone · K7F3-92QD')
  assert.equal(platformName('web'), 'Web')
  assert.equal(platformName('toaster'), 'Unknown')
  assert.equal(SUPPORT_ADDRESS, 'contact@mybuho.de')
})

test('a report leads with the latest payment event, counts and duration before the chronological detail', () => {
  const first = Date.UTC(2026, 11, 12, 14)
  const entries = [
    { at: first, level: 'warn', source: 'send', text: 'payment #f7a2c9 · not confirmed' },
    { at: first + 7000, first, count: 40, level: 'error', source: 'network', text: 'offline (40 times)' },
    { at: first + 9000, level: 'info', source: 'send', text: 'payment #f7a2c9 · confirmed' },
  ]
  const report = buildSupportReport({ entries, period: 'day', now: first + 10000 })
  assert.match(report, /Last payment event .*#f7a2c9 · confirmed/)
  assert.match(report, /Errors  40/)
  assert.match(report, /first 2026-12-12 14:00:00Z, duration 7s/)
  assert.ok(report.indexOf('Summary') < report.indexOf('Timeline'))
})
