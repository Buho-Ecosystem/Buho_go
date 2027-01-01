# Share BuhoGO

How one person hands BuhoGO to the next (issue #499). Menu, **Share BuhoGO**.

[← All feature records](README.md)

## What people see

| Situation | What it offers |
|---|---|
| Any phone, with internet | A QR code to `go.mybuho.de/get`. The page shows Google Play, Zapstore and GitHub on Android, and the web app on an iPhone. **Share link** sends the same address. |
| Android to Android, nearby, no internet | **Send BuhoGO nearby**: the installed app goes straight to the other phone. |

An iPhone can neither send nor take an app this way, so it only gets the QR code and the link.

## Sending nearby

The sheet offers the best way this phone has as its button and the others below it. A way that did not work moves to the end. The order is in `services/nearbyShare.js`.

| Way | Offered when | What the friend needs | Do we know it arrived? |
|---|---|---|---|
| Quick Share | Google's services or Samsung's Quick Share are on the phone | An Android phone with Quick Share | No, so the sheet asks |
| LocalSend | LocalSend is installed | LocalSend too, on the same Wi-Fi | No, so the sheet asks |
| Direct Wi-Fi | Android 8 or later | A camera and a browser | Yes, with real progress |

**Direct Wi-Fi is the way for GrapheneOS** and every other phone without Google's services. The phone opens a Wi-Fi of its own with Android's `startLocalOnlyHotspot`, and a small web server on it (`ShareAppServer`) hands over the app. The friend scans two codes: one joins the Wi-Fi, the other opens the page.

**Bluetooth is not offered.** Android refuses app files sent by Bluetooth: they are not on its list of accepted types (`ACCEPTABLE_SHARE_INBOUND_TYPES`), on GrapheneOS as well.

## Rules that keep it right

- **Never claim what we do not know.** Progress and "arrived" are only shown for Direct Wi-Fi. A download has arrived when the friend's phone has closed it after the last byte, not when we have written it.
- **The app must be one file.** Google Play would otherwise install it in pieces that do not install elsewhere. `bundle { … enableSplit = false }` in `build.gradle` keeps it whole, and `getWays` offers nothing when it finds pieces. Release builds leave out the two Intel variants so that the one file stays small.
- **Updates follow the certificate.** A copy from a friend was installed by no store. Android updates an app only with the same certificate, so `selectAndroidChannel` sends every copy we did not sign ourselves to Google Play.
- **The address in the QR code is permanent.** People keep it in pictures and on paper. `index.html` hands `/get` to the router.
- **The Wi-Fi ends with the sheet.** It also ends as soon as the app has arrived, so that the friend's phone goes back to its own network. While it is open, a tap beside the sheet does not close it.
- **The server answers three things:** the page, the page's own files and the app. It listens only on the address of that Wi-Fi, and Android picks a new password every time.

## Good to know

- With mobile data on, the friend's phone keeps using it until they tap Android's notice about the missing internet and choose **Yes**. That is why it is the second step beside the first code.
- Android 13 and later ask for **Nearby devices**, older versions for location, which must also be switched on. BuhoGO asks only when Direct Wi-Fi is used.
- A VPN that blocks everything outside it also blocks Direct Wi-Fi, on either phone. The help says so.
- The friend has to allow installing from that source once. Samsung's Auto Blocker can forbid it.

## Where it is

| Part | File |
|---|---|
| Sheet and its steps | `src/components/share/ShareAppSheet.vue` |
| QR code in the logo, moving logo, icons | `ShareCode.vue`, `ShareMotion.vue`, `ShareWayIcon.vue` beside it |
| Ways of sending | `src/services/nearbyShare.js` |
| Page behind the QR code | `src/pages/GetAppPage.vue`, `src/utils/getApp.js` |
| Page on Direct Wi-Fi, Wi-Fi code | `src/utils/nearbyPage.js` |
| Android | `ShareAppPlugin.java`, `ShareAppServer.java` |
| Pictures | `public/share/` |

## Checks

- `src/utils/__tests__/shareApp.spec.js`, and `ShareAppServerTest` with real connections.
- `scripts/check-share-app.mjs`: every step in the browser, light and dark, in all languages.
- By hand before a release, with two Android phones: each way once, including one phone without Google's services.
