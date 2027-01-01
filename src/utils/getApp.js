/**
 * Where a friend gets BuhoGO: the short link behind the QR code in
 * components/share/ShareAppSheet.vue, and what its page (pages/GetAppPage.vue) offers per phone.
 */
import { DEFAULT_UPDATE_URLS } from '../services/appUpdate.js';
import { PUBLIC_WEB_ORIGIN } from './profileLink.js';
import { APP_PACKAGE, isAndroidBrowser } from './publicCard.js';

/** Also matched by the index.html shim, which hands it to the hash router. */
export const GET_APP_PATH = '/get';

/** Printed in every QR code people share, so it must keep working. */
export const GET_APP_LINK = `${PUBLIC_WEB_ORIGIN}${GET_APP_PATH}`;

/** The link as a person reads or types it. */
export const GET_APP_LABEL = GET_APP_LINK.replace('https://', '');

/** Opens the installed app; a phone without it goes to Google Play instead. */
export const OPEN_APP_INTENT = `intent://open#Intent;scheme=buhogo;package=${APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(DEFAULT_UPDATE_URLS.play)};end`;

/**
 * Which of the three versions of the page a visitor needs.
 *
 * @param {{ userAgent?: string, maxTouchPoints?: number }} device  `navigator`
 * @returns {'android' | 'ios' | 'desktop'}
 */
export function visitorDevice({ userAgent = '', maxTouchPoints = 0 } = {}) {
  if (isAndroidBrowser(userAgent)) return 'android';
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return 'ios';
  // An iPad introduces itself as a Mac; only the iPad has a touchscreen.
  return /\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1 ? 'ios' : 'desktop';
}
