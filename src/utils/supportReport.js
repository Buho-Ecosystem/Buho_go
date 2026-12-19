/**
 * The support log as a person shares it and reads it: which lines a period
 * covers, the text file that leaves the phone, and the log grouped by day
 * for the screen.
 *
 * Every line here was cleaned when it was kept (services/supportLog.js), so
 * nothing is added that the log did not already hold, apart from the header:
 * the app's version, the system it runs on, and each wallet by kind and the
 * end of its id.
 *
 * Pure: the clock, the locale and the words are passed in.
 */

/** Where a shared log is meant to go. A share sheet cannot fill in a recipient, so the address is named wherever the person looks. */
export const SUPPORT_ADDRESS = 'contact@mybuho.de';

/** Letters and digits that cannot be mistaken for one another when read out or typed. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/**
 * A code for one shared file, "K7F3-92QD": support and the person can name
 * the same file by it. Made anew for every share and kept nowhere, so it
 * says nothing about the phone or the person.
 * @param {(bytes: Uint8Array) => Uint8Array} [fill] the source of randomness
 */
export function newReportCode(fill = (bytes) => globalThis.crypto.getRandomValues(bytes)) {
  const bytes = fill(new Uint8Array(8));
  const letters = Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

const PLATFORM_NAMES = { android: 'Android', ios: 'iPhone', web: 'Web' };
/** The platform as a person would name it. */
export const platformName = (platform) => PLATFORM_NAMES[platform] || 'Unknown';

/**
 * The subject and the text a mail app is handed with the file.
 * @param {{ code: string, version?: string, platform?: string, t: (key: string) => string }} mail `t` gives the words in the app's language
 */
export function supportMail({ code, version = '', platform = '', t }) {
  return {
    subject: ['BuhoGO log for support', version, platformName(platform), code].filter(Boolean).join(' · '),
    text: [
      `${t('To')}: ${SUPPORT_ADDRESS}`,
      '',
      t('What happened, and roughly when?'),
      t('(Please write a sentence or two here.)'),
      '',
      t('The attached log holds no recovery phrase, keys, addresses or names.'),
      t('BuhoGO support never asks for your recovery phrase.'),
    ].join('\n'),
  };
}

const HOUR = 60 * 60 * 1000;
/** How far back each choice reaches; 0 is everything the log holds. */
export const LOG_PERIODS = Object.freeze({ day: 24 * HOUR, week: 7 * 24 * HOUR, all: 0 });
export const DEFAULT_LOG_PERIOD = 'day';

/** The first moment a period covers. An unknown period covers the default. */
export function periodStart(period, now) {
  const reach = Object.hasOwn(LOG_PERIODS, period) ? LOG_PERIODS[period] : LOG_PERIODS[DEFAULT_LOG_PERIOD];
  return reach ? now - reach : 0;
}

/** The lines a period covers, oldest first, as they were given. */
export function entriesIn(entries, period, now) {
  const since = periodStart(period, now);
  return entries.filter((entry) => entry.at >= since && entry.at <= now);
}

/** How many lines each period covers: `{ day, week, all }`. */
export function periodCounts(entries, now) {
  const counts = {};
  for (const period of Object.keys(LOG_PERIODS)) counts[period] = entriesIn(entries, period, now).length;
  return counts;
}

const pad = (value) => String(value).padStart(2, '0');
/** A moment in universal time, to the second: the same on every phone, so support can line two logs up. */
const universal = (ms) => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z');
/** The phone's own offset from universal time at a moment, as "UTC+01:00". */
export function utcOffset(ms) {
  const minutes = -new Date(ms).getTimezoneOffset();
  const sign = minutes < 0 ? '-' : '+';
  return `UTC${sign}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;
}

const PERIOD_NAMES = { day: 'the last 24 hours', week: 'the last 7 days', all: 'everything kept' };

/**
 * The text file.
 * @param {object} report
 * @param {{ at: number, level: string, source: string, text: string }[]} report.entries the lines to share, oldest first
 * @param {'day'|'week'|'all'} report.period
 * @param {number} report.now
 * @param {{ version?: string, platform?: string, system?: string }} [report.app]
 * @param {Record<string, { kind: string, connected: boolean }>} [report.wallets] utils/supportLogEvents `connectionSnapshot`
 * @param {string} [report.code] this file's code (`newReportCode`)
 */
export function buildSupportReport({ entries, period, now, app = {}, wallets = {}, code = '' }) {
  const walletLines = Object.entries(wallets).map(([id, wallet]) => `${wallet.kind} ${String(id).replace(/[^A-Za-z0-9]/g, '').slice(-6)} ${wallet.connected ? 'connected' : 'not connected'}`);
  const header = [
    'BuhoGO log for support',
    `Send to: ${SUPPORT_ADDRESS}`,
    ...(code ? [`Log code: ${code}`] : []),
    `Created: ${universal(now)} (phone time is ${utcOffset(now)})`,
    `Covers: ${PERIOD_NAMES[period] || PERIOD_NAMES[DEFAULT_LOG_PERIOD]}, ${entries.length} ${entries.length === 1 ? 'line' : 'lines'}`,
    `App: ${app.version || 'unknown version'} on ${platformName(app.platform)}`,
    `System: ${String(app.system || 'unknown').replace(/[\r\n]+/g, ' ').slice(0, 200)}`,
    `Wallets: ${walletLines.length ? walletLines.join('; ') : 'none'}`,
    'Times below are universal time (UTC).',
    '',
  ];
  const describe = entry => {
    const span = entry.count > 1
      ? ' [first ' + universal(entry.first) + ', duration ' + Math.round((entry.at - entry.first) / 1000) + 's]'
      : '';
    return `${universal(entry.at)}  ${entry.level.padEnd(5)}  ${entry.source.padEnd(8)}  ${entry.text}${span}`;
  };
  const totals = { critical: 0, error: 0, warn: 0 };
  let limited = 0;
  let latestPayment;
  let latestProblem;
  for (const entry of entries) {
    if (entry.source === 'send' || entry.source === 'receive') latestPayment = entry;
    if (entry.text.startsWith('Further events suppressed')) limited += entry.count || 1;
    if (Object.hasOwn(totals, entry.level)) {
      totals[entry.level] += entry.count || 1;
      latestProblem = entry;
    }
  }
  const summary = [
    'Summary',
    `Critical  ${totals.critical}   Errors  ${totals.error}   Warnings  ${totals.warn}   Rate-limited events  ${limited}`,
    ...(latestPayment ? ['Last payment event  ' + describe(latestPayment)] : []),
    ...(latestProblem ? ['Last problem  ' + describe(latestProblem)] : []),
    '',
    'Timeline (UTC) · repeated events appear at their last occurrence',
  ];
  return [...header, ...summary, ...entries.map(describe), ''].join('\n');
}

/** The file's name: sorts by day, says what it is in a crowded folder, and carries its code. */
export function supportReportName(now, code = '') {
  const date = new Date(now);
  return `buhogo-log-${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${code ? `-${code}` : ''}.txt`;
}

/** A day on the phone's own calendar, as a number that sorts. */
const dayOf = (ms) => { const date = new Date(ms); return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate(); };

/**
 * The log for the screen: newest day first, and within a day newest line
 * first, each with the time as the phone's own clock shows it.
 * @param {{ at: number, level: string, source: string, text: string }[]} entries oldest first
 * @param {{ now: number, locale: string, today: string, yesterday: string }} with_
 * @returns {{ key: number, label: string, lines: { at: number, time: string, level: string, source: string, text: string }[] }[]}
 */
export function logByDay(entries, { now, locale, today, yesterday }) {
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const calendar = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const thisDay = dayOf(now);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  const dayBefore = dayOf(before.getTime());
  const days = new Map();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    const key = dayOf(entry.at);
    if (!days.has(key)) days.set(key, { key, label: key === thisDay ? today : key === dayBefore ? yesterday : calendar.format(entry.at), lines: [] });
    days.get(key).lines.push({ ...entry, time: clock.format(entry.at) });
  }
  return [...days.values()];
}
