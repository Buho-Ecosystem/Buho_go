/**
 * A node's connection code that was scanned or pasted outside its setup page,
 * in Send for example. The code carries a key that can spend, so it is handed
 * over in memory, once: never in a route, and never left in the field.
 */
import { looksLikeNodeConnection } from '../utils/lndConnect.js';

let handedOver = '';

/**
 * Take a node's connection code to its setup page.
 * @param {string} input   what was scanned or pasted
 * @param {object} router  the app's router
 * @returns {boolean} true when the input was a connection code and was taken
 */
export function offerNodeConnection(input, router) {
  if (!looksLikeNodeConnection(input)) return false;
  handedOver = String(input).trim();
  router.push('/lnd-setup').catch(() => { /* navigation rejection is non-fatal */ });
  return true;
}

/** The code handed over before the page opened, once; '' when there is none. */
export function takeNodeConnection() {
  const code = handedOver;
  handedOver = '';
  return code;
}
