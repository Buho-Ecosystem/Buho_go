/**
 * What a friend's phone meets on "Direct Wi-Fi": the code that joins the
 * Wi-Fi, and the page that hands over the app. The page is served from the
 * sender's phone with no internet behind it, so it carries everything it
 * needs and links nowhere.
 */
import { GET_APP_LABEL } from './getApp.js';

/** The page's own files: path on the page, and where the app keeps it. */
export const PAGE_FILES = Object.freeze({
  '/mark-light.webp': '/share/mark-light.webp',
  '/mark-dark.webp': '/share/mark-dark.webp',
  '/manrope.woff2': '/fonts/Manrope-latin.woff2',
});

/** The QR code every phone camera reads as "join this Wi-Fi". */
export function wifiCode({ ssid, password, security }) {
  const plain = (text) => String(text ?? '').replace(/([\\;,:"])/g, '\\$1');
  if (security === 'nopass' || !password) return `WIFI:T:nopass;S:${plain(ssid)};;`;
  return `WIFI:T:${security};S:${plain(ssid)};P:${plain(password)};;`;
}

const html = (text) => String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * @param {(key: string, values?: object) => string} t  the sender's language; friends usually share it
 * @param {string} lang
 * @returns {{ page: string, files: Record<string, string> }} `{app}` in the page is the download, filled in by the phone
 */
export function buildNearbyPage(t, lang) {
  const say = (key, values) => html(t(key, values));
  const page = `<!doctype html>
<html lang="${html(lang)}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${say('Get BuhoGO')}</title>
<style>
@font-face{font-family:Manrope;font-weight:200 800;src:url(/manrope.woff2)}
:root{--page:#FAF7EF;--text:#1A1A1C;--soft:#5F5B52;--accent:#046B53;--ring:rgba(5,149,115,.1);--button:#1A1A1C;--label:#FAF7EF}
@media(prefers-color-scheme:dark){:root{--page:#171717;--text:#fff;--soft:#B0B0B0;--accent:#15DE72;--ring:rgba(21,222,114,.14);--button:#15DE72;--label:#04140B}}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;padding:7vh 28px 32px;background:var(--page);color:var(--text);font:400 17px/1.45 Manrope,sans-serif;text-align:center}
main{max-width:380px;margin:auto}
img{display:block;width:190px;height:190px;margin:0 auto 10px}
h1{font-size:31px;font-weight:800;line-height:1.2;letter-spacing:-.02em}
.lead{margin-top:8px;color:var(--soft)}
a{display:flex;align-items:center;justify-content:center;min-height:54px;margin-top:28px;border-radius:14px;background:var(--button);color:var(--label);font-weight:700;text-decoration:none}
ol{display:grid;gap:14px;margin-top:28px;padding:0;list-style:none;counter-reset:step;text-align:left;font-size:16px}
li{display:flex;gap:13px;counter-increment:step}
li::before{content:counter(step);flex:none;display:grid;place-items:center;width:27px;height:27px;border-radius:50%;background:var(--ring);color:var(--accent);font-weight:800;font-size:14px}
[hidden]{display:none}
</style>
<main>
<picture><source srcset="/mark-dark.webp" media="(prefers-color-scheme:dark)"><img src="/mark-light.webp" alt=""></picture>
<h1>${say('Get BuhoGO')}</h1>
<div id="android">
<p class="lead">${say("Straight from your friend's phone.")}</p>
<a id="get" href="{app}" download>${say('Download BuhoGO')}</a>
<ol><li>${say("Open the file when it's downloaded.")}</li><li>${say('Tap Install. Android asks once if that is okay.')}</li></ol>
</div>
<p id="iphone" class="lead" hidden>${say('This download is for Android. On an iPhone, go back online and open {link}.', { link: GET_APP_LABEL })}</p>
</main>
<script>
if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
  document.getElementById('android').hidden = true;
  document.getElementById('iphone').hidden = false;
} else {
  setTimeout(function () { document.getElementById('get').click(); }, 600);
}
</script>
</html>`;
  return { page, files: PAGE_FILES };
}
