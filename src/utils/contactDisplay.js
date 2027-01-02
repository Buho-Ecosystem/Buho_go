import { isRawPaymentIdentifier } from './paymentDestination.js'

/** Older or imported contacts may have the payment code as their name. */
export function contactDisplayName(entry, t) {
  const name = entry?.name?.trim()
  return name && !isRawPaymentIdentifier(name) ? name : t('Contact')
}

/** Compare the visible names, never the addresses. Actions still use contact IDs. */
export function duplicateContactIds(entries, t) {
  const first = new Map()
  const duplicates = new Set()
  for (const entry of entries) {
    const key = contactDisplayName(entry, t).normalize().toLowerCase()
    if (first.has(key)) {
      duplicates.add(first.get(key))
      duplicates.add(entry.id)
    } else {
      first.set(key, entry.id)
    }
  }
  return duplicates
}
