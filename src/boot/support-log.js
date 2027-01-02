/**
 * Starts the support log (services/supportLog.js), early, so what goes
 * wrong while the app starts is already in it. Nothing on screen.
 *
 *   - the app's own warnings and errors, and errors nothing caught;
 *   - the Spark connection's own record, and what the Spark SDK writes.
 *
 * The wallets' connections and the payments' ends are added once the saved
 * wallets are loaded (boot/support-log-wallets.js).
 *
 * The log is written when the app goes to the background, so what is in it
 * is on the phone before the system may end the app.
 */
import { boot } from 'quasar/wrappers';
import { Capacitor } from '@capacitor/core';
import { logSupport, initializeSupportLog } from '../services/supportLog.js';
import { cleanLogValues } from '../utils/supportLogCleaning.js';
import { consoleSource, sdkLine, sparkEvent } from '../utils/supportLogEvents.js';
import { setSdkLogSink } from '../services/breezSdk.js';
import { setSparkEventSink } from '../services/sparkLifecycleApp.js';

const keep = (entry) => entry && logSupport(entry.source, entry.level, entry.text, { channel: entry.channel });

/** console.warn and console.error go on as before, and leave a cleaned line in the log. */
function tapConsole() {
  for (const [method, level] of [['warn', 'warn'], ['error', 'error']]) {
    const original = console[method].bind(console);
    console[method] = (...values) => {
      original(...values);
      try {
        logSupport(consoleSource(values[0]), level, cleanLogValues(values));
      } catch { /* a log line must never break its caller */ }
    };
  }
}

export default boot(async ({ router }) => {
  if (typeof window === 'undefined' || window.__AUDIT__) return;
  const log = await initializeSupportLog();
  // Only fixed action labels are recorded. Routes, queries and form fields
  // can contain payment requests or personal data.
  router.afterEach((to, from, failure) => {
    if (!failure && to.path === '/transactions' && from.path !== to.path) logSupport('action', 'info', 'History opened');
  });
  setInterval(() => log.prune(), 3600000);

  let version = '';
  try { version = process.env.APP_VERSION || ''; } catch { /* not defined outside the bundler */ }
  logSupport('app', 'info', `started${version ? ` ${version}` : ''} on ${Capacitor.getPlatform()}`);

  log.flush();
  tapConsole();
  window.addEventListener('error', (event) => logSupport('app', 'critical', cleanLogValues(['uncaught', event?.error || event?.message || 'error'])));
  window.addEventListener('unhandledrejection', (event) => logSupport('app', 'critical', cleanLogValues(['unhandled', event?.reason || 'rejection'])));

  // Written before the system may end the app.
  window.addEventListener('pagehide', () => log.flush());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') log.flush(); });

  setSdkLogSink((entry) => keep(sdkLine(entry)));
  setSparkEventSink((entry) => keep(sparkEvent(entry)));
});
