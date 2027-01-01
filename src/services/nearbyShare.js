/**
 * Giving the installed BuhoGO to a phone nearby (native side: ShareAppPlugin;
 * docs/SHARE_BUHOGO.md). Android only: an iPhone cannot send or take an app.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { wifiCode } from '../utils/nearbyPage.js';

const plugin = registerPlugin('ShareApp');

/** Every way, the easiest for both people first. */
const WAYS = ['quickShare', 'localSend', 'wifi'];

/** The ways this phone can send, in the order to offer them; none outside the Android app. */
export async function nearbyWays() {
  if (!Capacitor.isPluginAvailable('ShareApp')) return [];
  try {
    const can = await plugin.getWays();
    return WAYS.filter((way) => can[way]);
  } catch (error) {
    console.warn('[share-app] Could not ask what this phone can do:', error?.message);
    return [];
  }
}

/** Opens Quick Share or LocalSend with the app. Resolves once the person is back in BuhoGO. */
export function sendWith(way) {
  return plugin.send({ way });
}

/**
 * Opens this phone's own Wi-Fi with the download page on it.
 *
 * @param {{ page: string, files: Record<string, string> }} site  from buildNearbyPage()
 * @param {{ onProgress: (part: number, sent: number, total: number) => void, onArrived: () => void,
 *   onInterrupted: () => void, onStopped: () => void }} events
 * @returns {Promise<{ joinCode: string, name: string, password: string, pageUrl: string, stop: () => void }>}
 *   Rejects with `code` PERMISSION, LOCATION_OFF, BUSY, UNAVAILABLE, STOPPED or FAILED.
 */
export async function openDirectWifi(site, events) {
  const listeners = await Promise.all([
    plugin.addListener('progress', ({ sent, total }) => events.onProgress(total > 0 ? sent / total : 0, sent, total)),
    plugin.addListener('arrived', events.onArrived),
    plugin.addListener('interrupted', events.onInterrupted),
    plugin.addListener('wifiStopped', events.onStopped),
  ]);
  const unlisten = () => listeners.forEach((listener) => listener.remove());
  try {
    const wifi = await plugin.startWifi(site);
    return {
      joinCode: wifiCode(wifi),
      name: wifi.ssid,
      password: wifi.password,
      pageUrl: wifi.url,
      stop: () => { unlisten(); plugin.stopWifi().catch(() => { /* already closed */ }); },
    };
  } catch (error) {
    unlisten();
    throw error;
  }
}

/** Cancels a Wi-Fi that is still opening. */
export function cancelDirectWifi() {
  plugin.stopWifi().catch(() => { /* nothing was open */ });
}

export function openAppSettings() {
  return plugin.openSettings();
}
