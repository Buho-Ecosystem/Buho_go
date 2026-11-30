/**
 * Finds out quietly how payments ended whose answer never came: one that was
 * cut off by the app going to the background, being closed, or the phone
 * ending it mid-send (stores/openSends, services/trackedSend).
 *
 * Runs a little after launch, and each time the app comes back to the
 * front. A payment that is found is read into its wallet's balance and
 * history, where Home's latest payment shows it. Nothing is sent, and
 * nothing is said: there is no message to dismiss.
 */
import { boot } from 'quasar/wrappers';
import { useWalletStore } from '../stores/wallet';
import { useOpenSendsStore } from '../stores/openSends';
import { onAppVisibility } from '../utils/appVisibility.js';

/** After launch the wallets connect first; asking earlier only finds them unreachable. */
const FIRST_PASS_DELAY_MS = 10000;
/** How often an open payment is asked about while the app stays in front. */
const RECHECK_MS = 60000;
/** Coming to the front fires more than one event: one pass at a time, not more often than this. */
const MIN_GAP_MS = 15000;

export default boot(() => {
  if (typeof window === 'undefined' || window.__AUDIT__) return;
  let running = false;
  let lastPass = 0;

  const pass = async () => {
    if (running || Date.now() - lastPass < MIN_GAP_MS) return;
    // Nothing open is the usual case: no wallet is touched for it.
    if (!useOpenSendsStore().live.length) return;
    running = true;
    lastPass = Date.now();
    try {
      await useWalletStore().settleOpenSends();
    } catch (error) {
      console.warn('[open-sends] pass failed:', error?.name || 'Error');
    } finally {
      running = false;
    }
  };

  setTimeout(pass, FIRST_PASS_DELAY_MS);
  onAppVisibility((visible) => { if (visible) pass(); });
  // With the app left open after a payment without an answer: asked again
  // now and then. A pass with nothing open returns at once.
  setInterval(pass, RECHECK_MS);
});
