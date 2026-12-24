# Quick access

## iPhone

Open **Settings → Preferences → Quick access** in BuhoGO for setup instructions.
The guide follows the app language. Choose phrases in the language you use
with Siri. iOS controls the placement, ordering and tint of system actions.

![Illustration of the app icon menu, three branded controls and five Siri examples](images/quick-access/19-iphone-quick-access.png)

| iPhone support | Where to start | What you can do |
|---|---|---|
| iOS 15.5+ | Touch and hold the app icon after opening BuhoGO once | Scan QR, Receive, Send and, when eligible, the last saved person paid |
| iOS 16+ | Siri, Spotlight or Shortcuts | Scan QR, Send, Receive or Contacts |
| iOS 16+ | Shortcuts → create a shortcut using a BuhoGO action → Details → Add to Home Screen | Put any of the four actions on the Home Screen, including Contacts |
| iOS 17+ with an Action button | Settings → Action Button → Shortcut | Assign a BuhoGO shortcut |
| iOS 18+ | Control Center → Add a Control, or Lock Screen → Customize → Lock Screen | Choose Scan QR, Send or Receive. Supported Action buttons can also use a control |

**Speaking to Siri.** “Open BuhoGO” uses the system's app launch command.
For a specific screen, try “Scan a QR code with BuhoGO”, “Open Send in
BuhoGO”, “Open Receive in BuhoGO” or “Open contacts in BuhoGO”. The four
[App Shortcuts](https://developer.apple.com/videos/play/wwdc2022/10169/)
each have two phrases in English, German and Spanish. The app supplies no
recipients, amounts or balances to Siri. Every payment still needs review
and confirmation in BuhoGO.

**Privacy.** The icon menu can show a first name with App lock off.
Turning App lock on removes the person. The menu excludes labels that look
like payment destinations, Nostr keys or URLs. The app sends only short labels, action
names and a contact key for the person, with no pictures or full address book.
Kiosk mode and removing the last wallet clear the menu. User-added controls
and Shortcuts may stay visible, but their wallet actions are blocked.

### Integration and signing

- The app uses one [Capacitor scene](https://capacitorjs.com/docs/v8/updating/8-5)
  and the existing storyboard. `SceneDelegate` forwards URLs and activities
  and accepts both launch and resume quick actions. `QuickAccessInbox`
  keeps the latest tap and timestamp in memory until the app is active and
  the web listener drains it. All paths use the same guarded screen routing.
- `WalletShortcuts.swift` and `QuickAccessGuide.swift` live in the app.
  `OpenWalletControl.swift` belongs to both targets. The app handles the
  open intent and the [WidgetKit extension](https://developer.apple.com/documentation/widgetkit/creating-controls-to-perform-actions-across-the-system)
  supplies three stateless buttons. The extension cannot read the wallet.
  There is no shared App Group, SiriKit extension or additional Siri entitlement.
- Sign `de.mybuho.buhogo` and `de.mybuho.buhogo.controls` with the same team,
  keep marketing and build versions aligned and verify that the app embeds
  `WalletControls.appex`. The app supports iOS 15.5 and the extension requires
  iOS 18. Home Screen placement uses Shortcuts. A separate Home Screen
  widget would duplicate these actions without adding useful information.

### Release checks

Run `npm test` and `npm run build -- --mode spa`. On macOS with Xcode 26,
run the following against the app's compiled intent metadata.

```sh
node scripts/check-ios-quick-access.mjs /path/to/App.app/Metadata.appintents
```

The check validates the four foreground actions, authentication policy,
control destinations and localized guide examples against Apple's extracted
metadata. It also runs Apple's shortcut strings processor for each language.

**Signed iPhone test plan** (pending for #601)

1. Build the workspace, archive and install. Test the minimum OS and a
   current iPhone with an Action button. Check the version boundaries in
   the table. On older versions, unsupported setup options should be absent.
2. Launch from each surface after quitting, while backgrounded and while
   running. Check each screen opens once. Verify regular URL launches,
   universal links where configured and camera permission denial.
3. Lock the phone and invoke Siri and a control. Cancel device unlock, then
   repeat and unlock. Repeat with App lock. Confirm no wallet information
   appears while locked. With two taps during unlock only the newest valid
   request should open. Let a request expire and confirm it is discarded.
4. Use a test contact. Toggle App lock, change or remove the contact and
   try an imported address as its name. Verify the icon menu updates.
   Test kiosk mode and no wallet, including previously added controls.
5. With a Send or Receive draft, chat draft, confirmation sheet or payment
   in progress, invoke a different action. Confirm the original work stays
   intact and no payment is submitted. Cancel out of each flow.
6. In English, German and Spanish, try the guide's phrases with matching
   Siri settings. Verify discovery, the Home Screen Contacts shortcut,
   controls, and Action button. Check light and dark appearance, large
   Dynamic Type, VoiceOver labels and focus. Capture actual device screens
   using test data for the release review.

## Android

On Android, open **Settings → Preferences → Quick access** to choose where
to add a shortcut. Android asks for confirmation and reports which actions
are already present.

| Location | Available actions |
|---|---|
| Quick Settings | Scan QR, Send, Receive |
| Home screen | Scan QR, Send, Receive, Contacts |
| Touch and hold the BuhoGO icon | Scan QR, Receive, Send, then the last eligible person paid when App lock is off |

Quick Settings shows the action first and BuhoGO as the subtitle where
Android has room. The system tints the tile icons. Send and Receive use
opposing arrows in the BuhoGO mark, and Scan QR frames the full mark.
Launcher shortcuts use distinct backgrounds and support themed icons.

### One way in

Every tile and shortcut starts `MainActivity` with one link:

```
buhogo://open/<kind>[?contact=<address-book id>]&src=<tile|shortcut>
```

| Kind | Opens |
|---|---|
| `send` | The Send sheet, as Home's Send button |
| `receive` | Receive, as Home's Receive button |
| `scan` | The Send sheet with the camera already open |
| `contacts` | The address book with no recipient selected |
| `pay` | Paying one saved contact, as their row in the address book. `contact` is a key from `shortcutKeysOf` (`utils/quickAccessPlan.js`) |
| `quick-access` | Settings with the Quick access sheet (long-pressing a tile) |

`OpenActionIntents.java` builds it and `src/utils/openActions.js` reads it;
the two must stay in step. `src/boot/deep-links.js` hands it to
`services/openActionIntake.js`, after the kiosk intake. The intake waits for
the saved wallets (a cold start) and the app lock, so the page the person is
on is only left for an action that will open. It then hands the action to
`Wallet.vue` through `walletStore.pendingOpenAction` (never saved), which
opens the screen (`openWhenUnlocked`, then `runOpenAction`). Like a tap on
Home, it never waits for the wallets to connect: the sheets show their own
loading. Pay goes through the payment hand-over, as a tap in Payees does: the
confirm sheet opens at once and says "Getting ready to pay…" until the saved
wallets are read and the recipient is resolved.

Only the last tap counts: an action still waiting (behind the lock, say) is
dropped when a newer one comes in (`isOpenActionCurrent`).

A link only opens a screen. It carries no amount and no destination other
than a saved contact's id, and it never pays: the person still sees the
screen and confirms. Anything else in it is ignored; an unreadable one is
dropped quietly.

### Rules

- No wallet, or kiosk mode on: the tiles are greyed out, the long-press menu
  is empty, and every pinned shortcut is switched off with the reason the
  launcher shows when it is tapped. A locked kiosk consumes every link before
  it gets here.
- The app lock always comes first, and is the last thing awaited before the
  screen opens, so it cannot come back in between. An action that waited
  behind it for more than two minutes is dropped instead of opening a screen
  out of the blue.
- The scanner closes when the app lock engages (`ScannerOverlay.vue`): while
  the camera runs every other surface is hidden, the lock screen included.
- An action never replaces a payment in progress, a destination still being
  looked up, the request flow, or a sheet with something typed in it
  (`openActionWouldInterrupt`); Send and Receive keep their drafts. Any other
  open dialog keeps the screen too (`busyWithDraft` in `boot/deep-links.js`).
  The menu, the wallet switcher and the Quick access sheet hold nothing to
  lose: they are marked `data-replaceable` and give way, as does the Redeem
  scanner. A new sheet gives way only with that mark.
- With the app lock on, the last person paid stays out of the long-press
  menu: it shows outside the lock. A contact the person pinned stays.
- A pinned contact that was removed is switched off with "This contact was
  removed", never deleted: the person put it there, and Android leaves
  removing a pinned icon to the person. It keeps its name and picture.
- A contact's shortcut carries its most lasting key: a hash of its Nostr key
  or of its id in the shared contact list, else its local id. When the
  address book is rebuilt (another identity's list, a restore), contacts come
  back under new local ids, and a pinned shortcut still finds them. No
  publish runs during the rebuild itself.
- Tiles are action tiles, never switches, and never show a balance or a
  name: they are visible on the lock screen. A locked phone asks to unlock
  first.

### Who keeps it current

`composables/useQuickAccessSync.js`, from `App.vue` (the kiosk boot path
never mounts the wallet page). It waits for the saved wallets, then
publishes whenever the wallet, kiosk mode, the app lock, the contacts or the
language change, and on every return to the app. Publishes run one at a
time; one that takes longer than 30 s is given up so the next is never held
behind it. On the native side the menu and the switched-off shortcuts land
first; pinned contacts' pictures are fetched last. `utils/quickAccessPlan.js`
decides what to publish; `services/quickAccess.js` carries it to
`QuickAccessPlugin.java`.

The tiles read their state from `SharedPreferences` (`BuhoGoQuickAccess`,
`QuickAccessState.java`), so they work while the app is not running. Until
the app has written it, they are greyed out. It is left out of Android's
backup (`res/xml/backup_rules.xml`, `data_extraction_rules.xml`): which tiles
were added belongs to this phone.

### Native pieces

| File | Role |
|---|---|
| `QuickAccessPlugin.java` | Publishes shortcuts, offers pins and tiles, reports use for ranking |
| `SendTileService.java`, `ReceiveTileService.java`, `ScanTileService.java` | The tiles (`ActionTileService.java`) |
| `QuickAccessSettingsActivity.java` | Long-press on a tile: opens Quick access in Settings |
| `ShortcutIcons.java` | Bundled icons, and a contact's picture: https only, 2 MB, one 8 s deadline, failures not retried for 10 min |
| `res/drawable*/ic_shortcut_*`, `ic_tile_*` | Adaptive icons with a monochrome layer, pre-8 fallbacks |

Shortcuts are dynamic, not declared in the manifest: manifest shortcuts
restart the app's task, dynamic ones reach the running app in `onNewIntent`
and keep its state.

An activity that Android recreates (the font size changed, the app reopened
from Recents after it was stopped) is handed its last intent again;
`MainActivity` drops an open link from it, so a tile's screen does not open
a second time.

### Notes

- The launcher marks a pinned shortcut with the app icon, so the app icon
  is part of this: its mark (`drawable/ic_launcher_mark.xml`) sits inside
  the 66dp circle every launcher shape keeps, and is also the monochrome
  layer for themed icons. The legacy PNGs (Android 7) are rendered from the
  same paths.
- Add a tile (Android 13 and newer) uses the system's own dialog. Android
  may stop showing it after it was declined a few times, so the sheet always
  says how to add a tile by hand.
- Checks: `src/utils/__tests__/openActions.spec.js`,
  `src/utils/__tests__/quickAccessPlan.spec.js`, and the open-link case in
  `src/boot/__tests__/deepLinkCards.spec.js`. On a device,
  `adb shell dumpsys shortcut` lists what was published and pinned.
