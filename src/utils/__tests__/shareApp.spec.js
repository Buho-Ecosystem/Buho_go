/**
 * "Share BuhoGO": the code that joins Direct Wi-Fi, the page a friend gets
 * there, and what the download page shows per phone.
 *
 * Run: node --test src/utils/__tests__/shareApp.spec.js
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GET_APP_LINK, GET_APP_PATH, visitorDevice } from '../getApp.js';
import { buildNearbyPage, PAGE_FILES, wifiCode } from '../nearbyPage.js';

const file = (path) => new URL(`../../../${path}`, import.meta.url);

test('the Wi-Fi code keeps names and passwords with special characters intact', () => {
  assert.equal(wifiCode({ ssid: 'AndroidShare_1', password: 'abc123', security: 'WPA' }), 'WIFI:T:WPA;S:AndroidShare_1;P:abc123;;');
  assert.equal(wifiCode({ ssid: 'a;b', password: 'c:d\\e,"f"', security: 'SAE' }), 'WIFI:T:SAE;S:a\\;b;P:c\\:d\\\\e\\,\\"f\\";;');
  assert.equal(wifiCode({ ssid: 'open', password: null, security: 'nopass' }), 'WIFI:T:nopass;S:open;;');
});

test("the friend's page needs nothing but the sender's phone", () => {
  const { page } = buildNearbyPage((key) => `<${key}> & "more"`, 'de');
  assert.ok(!page.includes('<Get BuhoGO>'), 'texts are escaped');
  assert.match(page, /href="\{app\}"/);
  assert.doesNotMatch(page, /https?:/, 'there is no internet to load anything from');
  for (const [, path] of page.matchAll(/(?:src|srcset)="([^"]+)"|url\(([^)]+)\)/g)) if (path) assert.ok(PAGE_FILES[path], path);
  for (const path of Object.values(PAGE_FILES)) assert.ok(existsSync(file(`public${path}`)), path);
});

test('a visitor sees what works on their phone', () => {
  assert.equal(visitorDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9)' }), 'android');
  assert.equal(visitorDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)' }), 'ios');
  assert.equal(visitorDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }), 'ios', 'an iPad says it is a Mac');
  assert.equal(visitorDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 }), 'desktop');
});

test('the address in the QR code reaches its page', () => {
  assert.equal(GET_APP_LINK, 'https://go.mybuho.de/get', 'people have this code in pictures and on paper');
  assert.ok(readFileSync(file('index.html'), 'utf8').includes(`p === '${GET_APP_PATH}'`), 'index.html hands the address to the router');
});
