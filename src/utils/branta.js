/** Public, read-only merchant checks. No destination/proof is logged or exported. */
import { BrantaService, DestinationType } from '@branta-ops/branta'

export const BRANTA_STATUS = Object.freeze({
  CHECKING: 'checking', VERIFIED: 'verified', TAMPERED: 'tampered', NONE: 'none',
})
export const BRANTA_HOLD_MS = 2000
export const BRANTA_LOOKUP_TIMEOUT_MS = 10000
export const BRANTA_MAX_AGE_MS = 60000
export const BRANTA_ORIGINS = Object.freeze({
  Production: 'https://guardrail.branta.pro',
  Staging: 'https://staging.guardrail.branta.pro',
})
export function resolveBrantaEnvironment(env = {}) {
  const configured = String(env.VITE_BRANTA_ENVIRONMENT ?? '').trim().toLowerCase()
  return configured === 'staging' ? 'Staging' : 'Production'
}
export const BRANTA_ENVIRONMENT = resolveBrantaEnvironment({
  VITE_BRANTA_ENVIRONMENT: import.meta.env?.VITE_BRANTA_ENVIRONMENT,
})
const PROOF = new Set(['branta_id', 'branta_secret'])
const cleanText = value => typeof value === 'string'
  ? value.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 400) : ''

function uriParams(raw) {
  if (typeof raw !== 'string' || !/^(bitcoin|lightning|ark):/i.test(raw)) return null
  const question = raw.indexOf('?')
  return question < 0 ? new URLSearchParams() : new URLSearchParams(raw.slice(question + 1))
}
export function hasBrantaParams(raw) {
  const params = uriParams(raw)
  if (!params) return false
  const keys = new Set([...params.keys()].map(key => key.toLowerCase()))
  return [...PROOF].every(key => keys.has(key))
}
/** Keep encoded proof keys and case-sensitive proof values intact for the SDK. */
export function invalidBrantaInput(raw) {
  if (typeof raw !== 'string' || raw.length > 16384 || /[\u0000-\u001f\u007f]/.test(raw)) return true
  const params = uriParams(raw)
  if (!params || ![...params.keys()].some(key => PROOF.has(key.toLowerCase()))) return false
  const seen = new Set()
  for (const key of params.keys()) {
    const lower = key.toLowerCase()
    const single = PROOF.has(lower) || ['amount', 'lightning', 'spark', 'ark', 'address'].includes(lower)
    if (seen.has(lower) && single) return true
    seen.add(lower)
  }
  return false
}
export function brantaLookupText(payment) {
  if (!payment) return null
  const raw = typeof payment.rawInput === 'string' ? payment.rawInput.trim() : ''
  if (hasBrantaParams(raw)) return raw
  // Only the signed request is verifiable. Its reusable receiver address
  // is kept separately for contact matching, never for a Branta lookup.
  if (payment.sparkInvoice) return payment.sparkInvoice
  const invoice = String(payment.invoice || (payment.type === 'lightning_invoice' ? payment.data : '') || '')
    .replace(/^lightning:/i, '').trim()
  if (/^ln(bc|tb|bcrt)/i.test(invoice)) return invoice
  const ark = String(payment.arkadeAddress || (payment.type === 'arkade_address' ? payment.data : '') || '').trim()
  return /^t?ark1/i.test(ark) ? ark : null
}

/** HTTPS, exact configured Branta origin, credentials forbidden. Fragments stay device-local. */
export function safeBrantaUrl(value, environment = BRANTA_ENVIRONMENT, { record = false } = {}) {
  if (typeof value !== 'string' || value.length > 8192) return ''
  try {
    const url = new URL(value)
    if (url.origin !== BRANTA_ORIGINS[environment] || url.username || url.password) return ''
    if (record && !/^\/v\d+\/verify\/[^/]+\/?$/.test(url.pathname)) return ''
    return url.href
  } catch { return '' }
}
export function brantaAvatar(verification) {
  const environment = verification?.environment || 'Production'
  const light = safeBrantaUrl(verification?.logoLightUrl, environment)
  const dark = safeBrantaUrl(verification?.logoUrl, environment)
  return light ? { url: light, background: '' } : dark ? { url: dark, background: '#1A1A1C' } : null
}
export function sameBrantaDestination(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  // Bech32 and BOLT11 may be case folded; base58 and proof-bearing requests may not.
  const foldable = /^(?:bc1|tb1|bcrt1|lnbc|lntb|lnbcrt|t?ark1|spark(?:t|s|rt|l)?1)/i.test(a)
  return foldable ? a.toLowerCase() === b.toLowerCase() : a === b
}
const BRANTA_TYPES = new Map([
  ['bitcoin', DestinationType.BitcoinAddress],
  ['lightning', DestinationType.Bolt11],
  ['arkade', DestinationType.ArkAddress],
  ['sparkInvoice', DestinationType.SparkInvoice],
])
export function matchesBrantaDestination(destination, target) {
  if (!target || destination?.isEncrypted !== false) return false
  if (!sameBrantaDestination(destination.value, target.value)) return false
  // The destination types Branta records. Any other rail is never a match.
  const type = BRANTA_TYPES.get(target.kind)
  return !!type && destination.type === type
}
function recordExpiry(payment) {
  // Missing TTL and explicit zero mean no expiry. The SDK coerces raw API
  // values with Number(), so a provided NaN/negative value is not absence.
  if (payment.ttl === undefined || payment.ttl === 0) return null
  if (typeof payment.ttl !== 'number' || !Number.isFinite(payment.ttl) || payment.ttl < 0) return undefined
  const date = payment.createdDate
  const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/
  const parts = typeof date === 'string' && ISO.exec(date)
  if (!parts) return undefined
  const [year, month, day, hour, minute, second, zoneHour, zoneMinute] = parts.slice(1).map(value => Number(value ?? 0))
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return undefined
  if (hour > 23 || minute > 59 || second > 59 || zoneHour > 23 || zoneMinute > 59) return undefined
  const createdAt = Date.parse(date)
  const expiry = createdAt + payment.ttl * 1000
  const valid = Number.isFinite(createdAt) && Number.isSafeInteger(expiry) && Math.abs(expiry) <= 8640000000000000
  return valid ? expiry : undefined
}

/** Identity is owned by the payment containing the exact decrypted matched destination. */
export function normalizeBrantaResult(result, target, options = {}) {
  const { environment = BRANTA_ENVIRONMENT, now = Date.now(), checkedAt = now } = options
  if (result?.status !== 'match') return null
  const list = value => Array.isArray(value) ? value : []
  const matched = list(result.matchedDestinations).filter(destination => matchesBrantaDestination(destination, target))
  if (!matched.length) return null
  const bound = destination => destination.isEncrypted === false
    && matched.some(match => destination.type === match.type && sameBrantaDestination(destination.value, match.value))
  const owners = list(result.payments).filter(payment => list(payment?.destinations).some(bound))
  const candidates = owners.map(payment => {
    const brand = payment.brand || payment.childPlatform
    const child = cleanText(brand?.name)
    const name = child || cleanText(payment.platform)
    const logo = child ? brand
      : { logoUrl: payment.platformLogoUrl, logoLightUrl: payment.platformLogoLightUrl }
    const expiresAt = recordExpiry(payment)
    if (expiresAt === undefined) return null
    return {
      name,
      logoUrl: safeBrantaUrl(logo?.logoUrl, environment),
      logoLightUrl: safeBrantaUrl(logo?.logoLightUrl, environment),
      description: cleanText(payment.description),
      expiresAt,
    }
  })
  if (candidates.some(candidate => candidate === null)) return null
  const current = candidate => candidate.expiresAt === null || candidate.expiresAt > now
  const live = candidates.filter(candidate => candidate.name && current(candidate))
  if (!live.length || new Set(live.map(candidate => JSON.stringify(candidate))).size !== 1) return null
  return Object.freeze({
    ...live[0], checkedAt, environment,
    verifyUrl: safeBrantaUrl(result.verifyUrl, environment, { record: true }),
    destination: Object.freeze({ kind: target.kind, value: target.value }),
  })
}
/** Which business a check names, at which destination: two checks with one key show the same thing. */
export function brantaIdentityKey(verification) {
  if (!verification) return ''
  const { name, logoUrl, logoLightUrl, destination } = verification
  return JSON.stringify([name, logoUrl, logoLightUrl, destination?.kind, destination?.value])
}
/**
 * What a paid transaction keeps of its check: who the business is, when it
 * was checked and where the record is. The destination and expiry stay with
 * the live check; nothing on a receipt reads them.
 */
export function brantaReceiptOf(verification) {
  if (!verification) return null
  const { name, logoUrl, logoLightUrl, description, checkedAt, environment, verifyUrl } = verification
  return Object.freeze({ name, logoUrl, logoLightUrl, description, checkedAt, environment, verifyUrl })
}

// SDK 4.8 reads the on-chain proof in a combined QR but ignores the
// spark= parameter. Verify the untouched QR first, then the selected
// invoice itself. The same destination ID must occur in both records.
// Never promote a sibling Bitcoin match or send a reusable Spark address.
async function verifyRequest(client, value, sparkInvoice, signal) {
  const proof = await client.verify(value, undefined, signal)
  if (!sparkInvoice || value === sparkInvoice || proof?.status !== 'match' || signal?.aborted) return proof
  const target = { kind: 'sparkInvoice', value: sparkInvoice }
  if (proof.matchedDestinations?.some(d => matchesBrantaDestination(d, target))) return proof
  const ids = new Set()
  for (const payment of proof.payments || []) {
    if (!payment.destinations?.some(d => d.isEncrypted === false)) continue
    for (const d of payment.destinations) {
      if (d.type === DestinationType.SparkInvoice && d.id) ids.add(d.id)
    }
  }
  if (!ids.size) return { status: 'unknown' }
  const result = await client.verify(sparkInvoice, undefined, signal)
  if (result?.status !== 'match') return result
  const matches = result.matchedDestinations?.filter(d => matchesBrantaDestination(d, target)) || []
  return matches.length && matches.every(d => ids.has(d.id)) ? result : { status: 'unknown' }
}

const services = new Map()
const cache = new Map()
/** SDK 4.8 returns match/unknown/tampered/incomplete (a verify that times out after 30 s is incomplete); transport errors are ordinary unavailable checks. */
export async function checkWithBranta({
  qrText, sparkInvoice = null, signal, service: injected, environment = BRANTA_ENVIRONMENT, now = Date.now, fresh = false,
} = {}) {
  const value = typeof qrText === 'string' ? qrText.trim() : ''
  if (!value) return { status: 'unknown' }
  if (invalidBrantaInput(value)) return { status: 'tampered' }
  if (signal?.aborted) return { status: 'unknown' }
  const key = JSON.stringify([environment, value, sparkInvoice])
  const cached = cache.get(key)
  if (!fresh && cached && now() - cached.at < BRANTA_MAX_AGE_MS) return cached.result
  try {
    if (!injected && !services.has(environment)) services.set(environment, new BrantaService({ environment }))
    const client = injected || services.get(environment)
    const result = await verifyRequest(client, value, sparkInvoice, signal)
    if (signal?.aborted) return { status: 'unknown' }
    if (!['match', 'unknown', 'tampered', 'incomplete'].includes(result?.status)) return { status: 'unknown' }
    if (result.status === 'match' || result.status === 'unknown') {
      if (cache.size >= 100) cache.delete(cache.keys().next().value)
      const checkedAt = now()
      const checked = { ...result, checkedAt }
      cache.set(key, { result: checked, at: checkedAt })
      return checked
    }
    return result
  } catch { return { status: 'unknown' } }
}
export function clearBrantaCache() { cache.clear(); services.clear() }
