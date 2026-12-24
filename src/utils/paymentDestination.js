import {
  isArkadeAddress, isBitcoinAddress, isBolt12Offer, isLightningAddress,
  isLightningInvoice, isLnurl, isSilentPaymentAddress, isSparkAddress, lnurlDomain, stripWrapperScheme,
} from './addressUtils.js'
import { nodeRowId } from './lndHistory.js'

// Presentation only. Never resolve a recipient, match a payment or build a
// clipboard payload from a label or fragment. Older records can contain
// already-shortened addresses and provider memos such as "To bc1q…".
export function isRawPaymentIdentifier(value) {
  if (typeof value !== 'string') return false
  const text = stripWrapperScheme(value)
  if (!text || isLightningAddress(text)) return false
  return isDirectDestination(text)
    || isLnurl(text) || isLightningInvoice(text) || isBolt12Offer(text)
    || /(?:^|[\s(:])(?:bitcoin:|lightning:|lnurl:|(?:bc1|tb1|bcrt1|t?sp1|spark(?:t|s|rt|l)?1|t?ark1|lnurl1|ln(?:bc|tb|bcrt))[a-z0-9.…]{5,})/i.test(text)
    || /(?:^|[\s(:])[13mn2][1-9A-HJ-NP-Za-km-z]{5,}(?:…|\.\.\.)[1-9A-HJ-NP-Za-km-z]{4,}/.test(text)
    || /(?:^|[\s(:])[13mn2][1-9A-HJ-NP-Za-km-z]{25,34}\b/.test(text)
}

export function isDirectDestination(value) {
  return isBitcoinAddress(value) || isSilentPaymentAddress(value) || isSparkAddress(value) || isArkadeAddress(value)
}

export function compactDestination(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length > 15 ? text.slice(0, 8) + '…' + text.slice(-6) : text
}

export function paymentDestinationLabel(value, t) {
  const text = stripWrapperScheme(value)
  if (isLightningAddress(text)) return text
  if (isLnurl(text)) return lnurlDomain(text) || t('Payment link')
  if (isBitcoinAddress(text) || isSilentPaymentAddress(text) || /^(?:bc1|tb1|bcrt1|bitcoin:)/i.test(text)) return t('Bitcoin address')
  if (isSparkAddress(text) || isArkadeAddress(text)) return t('Saved Bitcoin address')
  return t('Bitcoin payment')
}

// Resolve the same fallback on Home and in History. A readable handle or
// service host identifies the destination. A message must remain quoted.
export function activityTitle({ address, message, incoming }, t) {
  const handle = stripWrapperScheme(address)
  if (!incoming && isLightningAddress(handle)) return { full: handle, kind: 'address' }
  const domain = !incoming && isLnurl(handle) && lnurlDomain(handle)
  if (domain) return { full: domain, kind: 'address' }
  if (message && !isRawPaymentIdentifier(message)) return { full: message, kind: 'message' }
  return { full: t(incoming ? 'Bitcoin received' : 'Bitcoin sent'), kind: 'generic' }
}

/** The id a wallet's own history lists a sent payment under, or null while it is not known. */
export function sentHistoryId(walletType, { id, paymentHash } = {}) {
  if (walletType === 'lnd') return paymentHash ? nodeRowId('send', paymentHash) : null
  return (walletType === 'nwc' || walletType === 'lnbits' ? paymentHash : id) || null
}

// Keep the owner captured at send time. An invoice hash can identify a
// Lightning payment on LNbits, LND and NWC, but a preimage must never enter a URL.
export function paymentFollowup({ walletId, walletType, result, invoiceHash }) {
  if (!walletId) return null
  const hash = result?.paymentHash || result?.payment_hash || invoiceHash
  const id = sentHistoryId(walletType, { id: result?.id, paymentHash: hash })
  const sensitive = typeof id === 'string' && [result?.preimage, result?.payment_preimage, result?.paymentPreimage]
    .some(secret => typeof secret === 'string' && secret.toLowerCase() === id.toLowerCase())
  const transactionId = typeof id === 'string' && id.trim() && !sensitive && !isRawPaymentIdentifier(id) ? id : null
  return { walletId, transactionId }
}

export function followupLocation({ walletId, transactionId }, pending) {
  if (!pending && transactionId) {
    return { path: '/transaction/' + encodeURIComponent(transactionId), query: { wallet: walletId, direction: 'outgoing' } }
  }
  const query = { wallet: walletId }
  if (transactionId) query.payment = transactionId
  return { path: '/transactions', query }
}
