import { offerKioskPayment } from '../services/kioskPaymentIntake.js';
import { offerAddressRequest } from '../services/addressRequestIntake.js';
import { offerNwcConnection, offerPairingReturn } from '../services/nwcConnectionIntake.js';
import { usePaymentFlowStore } from '../stores/paymentFlow'
import { offerOpenAction } from '../services/openActionIntake.js';
import { listenForQuickActions, reportShortcutUsed } from '../services/quickAccess.js';
import { boot } from 'quasar/wrappers'
import { Notify } from 'quasar'
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { parsePaymentDestination } from '../providers/WalletFactory'
import { classifyIdentifier } from '../utils/nostrLookup'
import { triggerWalletStoreHydration } from '../utils/walletHydration'
import { cardRouteForDeepLink, createDeepLinkDeduper } from '../utils/deepLinkRouting'
import { readPaymentLink } from '../utils/paymentLink'
import { redactPaymentInput } from '../utils/logRedaction'
import { i18n } from './i18n'

// Outside any component: the shared instance, as the stores use it.
const t = (key) => i18n.global.t(key)

/**
 * Deep link handler for the links the system hands BuhoGO (Android intent
 * filters, and the URL schemes in Info.plist).
 *
 * Only loaded in Capacitor builds (see quasar.config.js).
 * Registers BuhoGO as a handler for lightning:, bitcoin:, lnurlp://, lnurlw://
 * URI schemes so it appears in the Android app chooser alongside other Lightning wallets,
 * and for its own payment link, buhogo://pay?request=…, which a checkout uses
 * to open BuhoGO in particular (utils/paymentLink.js; it is unwrapped first
 * and its request then takes the same path as a lightning:/bitcoin: link),
 * and as an App Link handler for https://go.mybuho.de/p/… so a shared card opens
 * the card instead of the browser (and for /nwc/connected, where a Hub sends
 * the person back after approving BuhoGO). NIP-21 identities (nostr:npub… /
 * nostr:nprofile…, e.g. the card QR scanned with the system camera) open the
 * same card screen, which offers both Pay and Save (issue #301). The Quick
 * Settings tiles and the launcher shortcuts arrive as buhogo://open/… and open
 * one screen (services/openActionIntake.js, issue #444).
 *
 * The flow:
 *   1. Android receives an intent matching our URI schemes (AndroidManifest.xml)
 *   2. Capacitor's AppPlugin fires 'appUrlOpen' with the full URI
 *   3. We parse it via WalletFactory.parsePaymentDestination (same logic as QR scanner)
 *   4. We write the parsed payload to walletStore.pendingDeepLink
 *   5. Wallet.vue's watcher (immediate: true) drains it on mount and feeds
 *      onPaymentDetected(). This survives the cold-start race where the
 *      intent arrives before Wallet.vue has registered its handler. Locked
 *      kiosks instead consume withdrawals on KioskDashboard, using the same
 *      inbox without opening the owner's wallet.
 */

// Cold start can deliver one intent twice (getLaunchUrl + appUrlOpen). Drop a
// repeat only inside a short window: remembering the last URL forever meant a
// second tap on the same link, minutes later, silently did nothing.
const shouldHandle = createDeepLinkDeduper()

/**
 * Parse a deep link URI into the payment data shape expected by Wallet.vue's onPaymentDetected.
 * Returns null if the URI is not a recognized payment type.
 */
function parseDeepLinkURI(url) {
  if (!url || typeof url !== 'string') return null

  const input = url.trim()

  // NIP-21 identity links (nostr:npub… / nostr:nprofile…) never get here:
  // handleDeepLink opens the card for them first (cardRouteForDeepLink). This
  // stays as a fallback for an identifier the card route could not take, so
  // it still resolves to a payment rather than "Unsupported link format".
  const nostrKind = classifyIdentifier(input)
  if (nostrKind === 'npub' || nostrKind === 'nprofile') {
    return { data: input, type: 'nostr_identifier' }
  }

  const parsed = parsePaymentDestination(input)

  const EXPLAINED_UNPAYABLE = ['bolt12_offer', 'unsupported_silent_payment']
  if (!parsed || (!parsed.valid && !EXPLAINED_UNPAYABLE.includes(parsed.type)) || parsed.type === 'unknown') {
    return null
  }

  // Map to the { data, type } shape that Wallet.vue's onPaymentDetected expects
  // (same shape as SendModal's payment-detected emit)
  const data = parsed.data || parsed.invoice || parsed.offer || parsed.address || parsed.lnurl || input

  // Keep the BIP21 metadata: a unified QR's spark=/ark= rails and amount=
  // let onPaymentDetected route the payment over the wallet's native rail.
  // The link as it came keeps any Branta key for the merchant check.
  return { data, type: parsed.type, rawInput: input, ...(parsed.bip21 ? { bip21: parsed.bip21 } : {}) }
}

function cantOpenLink() {
  Notify.create({
    type: 'warning',
    message: t("BuhoGO can't open this link"),
    timeout: 3000
  })
}

// A shortcut may arrive on a contact payment, a form or a chat composer. An
// open dialog keeps the screen as well, except one that holds nothing to lose
// and says so (`data-replaceable`): a tap must not end there without a word.
// Wallet.vue also checks its own sheets when it consumes the queued action.
function busyWithDraft() {
  if (usePaymentFlowStore().active) return true
  if (typeof document === 'undefined') return false
  if (document.querySelector('.q-dialog[role="dialog"]:not([data-replaceable])')) return true
  return Array.from(document.querySelectorAll('textarea, input:not([type="hidden"])'))
    .some(field => field.clientHeight && !field.readOnly && field.value !== field.defaultValue)
}

function handleDeepLink(incoming, router, walletStore, receivedAt) {
  // A BuhoGO payment link carries a request; from here on it is read as if
  // that request had come as a link of its own. One BuhoGO cannot read is
  // refused rather than guessed at.
  const link = readPaymentLink(incoming)
  if (link && !link.request) {
    if (shouldHandle(incoming)) cantOpenLink()
    return
  }
  const url = link ? link.request : incoming

  if (offerAddressRequest(url)) return
  if (!url || !shouldHandle(url)) return

  // Scheme + length only: deep links carry invoices, LNURLs and one-time
  // card-authentication parameters that must never reach logcat.
  console.log('[deep-links] Received:', redactPaymentInput(url))

  // Hydrate before any state-dependent check below. The kiosk guard and
  // activeWallet guard both read store state that is null until hydration runs.
  triggerWalletStoreHydration(walletStore)

  if (offerKioskPayment(url, walletStore, router)) return

  // A Quick Settings tile or a launcher shortcut: open one screen.
  if (offerOpenAction(url, walletStore, router, { reportShortcutUsed, busy: busyWithDraft, receivedAt })) return

  // A wallet's connection link ("Connect" in Alby Hub and others) adds that
  // wallet, and so does a Hub's return after approving BuhoGO. Neither needs
  // a wallet yet, so both come before the wallet guard.
  if (offerNwcConnection(url, router)) return
  if (offerPairingReturn(url, router)) return

  // A shared card is not a payment, and neither is a Nostr identity. Both
  // open the same page the browser would have shown, natively, where paying
  // and saving the contact both work in app. Checked before the wallet guard
  // below on purpose: someone with no wallet yet can still be handed a card
  // and save the person.
  const profileRoute = cardRouteForDeepLink(url)
  if (profileRoute) {
    router.push(profileRoute).catch(() => { /* navigation rejection is non-fatal */ })
    return
  }

  const paymentData = parseDeepLinkURI(url)
  if (paymentData && offerAddressRequest(paymentData.data)) return
  if (!paymentData) {
    cantOpenLink()
    return
  }

  // An offer is recognized even though BuhoGO cannot pay it yet. Explain it
  // immediately instead of treating the Android intent as an unknown link or
  // requiring a configured wallet for a payment we will not attempt.
  if (paymentData.type === 'bolt12_offer') {
    walletStore.showUnsupportedBolt12Offer({ route: 'Android deep link' })
    return
  }
  if (paymentData.type === 'unsupported_silent_payment') {
    walletStore.showUnsupportedSilentPayment({ route: 'Android deep link' })
    return
  }

  // Guard: don't proceed if no wallet is configured
  if (!walletStore.activeWallet) {
    Notify.create({
      type: 'warning',
      message: t('Set up a wallet first'),
      caption: t('Payment links need a wallet.'),
      timeout: 5000
    })
    return
  }

  // Buffer the payload on the store. Wallet.vue's watcher consumes it
  // on mount (immediate: true) so the intent survives the race where
  // the listener has not yet registered.
  walletStore.pendingDeepLink = paymentData

  // Ensure Wallet.vue actually gets mounted to drain the buffer
  if (router.currentRoute.value?.path !== '/wallet') {
    router.push('/wallet').catch(() => { /* navigation rejection is non-fatal */ })
  }
}

/**
 * The router, with pushes held until its first navigation is done. A cold
 * start's link arrives before it, and the first navigation (to the start
 * screen) would otherwise replace the link's route.
 */
function afterFirstNavigation(router) {
  let ready = typeof router.isReady !== 'function'
  // A first navigation that fails still ends the wait; links then navigate as before.
  const started = ready ? Promise.resolve() : router.isReady().catch(() => {}).finally(() => { ready = true })
  return {
    get currentRoute() { return router.currentRoute },
    push: (to) => (ready ? router.push(to) : started.then(() => router.push(to))),
  }
}

export default boot(async ({ router: appRouter }) => {
  if (!Capacitor.isNativePlatform()) return
  const router = afterFirstNavigation(appRouter)

  const { useWalletStore } = await import('../stores/wallet')
  const walletStore = useWalletStore()

  listenForQuickActions((url, receivedAt) => handleDeepLink(url, router, walletStore, receivedAt))
    .catch(() => console.warn('[quick-access] Could not start the shortcut listener'))

  // Listen for deep links while app is running (warm start)
  App.addListener('appUrlOpen', ({ url }) => {
    handleDeepLink(url, router, walletStore)
  })

  // Handle cold start — app was launched via a deep link
  App.getLaunchUrl().then((result) => {
    if (result?.url) {
      handleDeepLink(result.url, router, walletStore)
    }
  })
})
