// Device-local access control. The wallet snapshot contains only a random
// credential ID. The verifier and retry state stay together in the native
// credential store (iOS Keychain / Android Keystore-backed storage).
import { NativeBiometric } from '@capgo/capacitor-native-biometric'
import { equalBytes } from '@noble/curves/utils.js'
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js'

const waits = [10, 30, 60, 120, 300, 600, 1800]
const server = id => 'buhogo.wallet-pin.v1.' + id

async function derive(pin, id) {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw new Error('Invalid PIN format')
  const input = new TextEncoder().encode(pin)
  try {
    const key = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits({
      name: 'PBKDF2', salt: hexToBytes(id), hash: 'SHA-256', iterations: 600_000,
    }, key, 256)
    return new Uint8Array(bits)
  } finally {
    input.fill(0)
  }
}

export function walletPinVault(storage = NativeBiometric, now = Date.now) {
  const write = (id, record) => storage.setCredentials({
    server: server(id), username: 'wallet', password: JSON.stringify(record),
  })
  const remove = id => storage.deleteCredentials({ server: server(id) })
  async function read(id) {
    const { password } = await storage.getCredentials({ server: server(id) })
    const record = JSON.parse(password)
    if (!/^[a-f0-9]{64}$/.test(record.hash) || !Number.isSafeInteger(record.failures)
      || record.failures < 0 || !Number.isSafeInteger(record.retryAt) || record.retryAt < 0) {
      throw new Error('Invalid PIN record')
    }
    return record
  }

  // Write to a new slot. Keep the current credential until the wallet
  // snapshot referring to its replacement has been saved successfully.
  async function create(pin) {
    const id = bytesToHex(randomBytes(16))
    const hash = bytesToHex(await derive(pin, id))
    await write(id, { hash, failures: 0, retryAt: 0 })
    if ((await read(id)).hash !== hash) throw new Error('PIN was not saved')
    return id
  }

  let checking = false
  async function check(id, pin) {
    if (checking) throw new Error('PIN check already in progress')
    checking = true
    try {
      const current = await read(id)
      if (current.retryAt > now()) return { ok: false, retryAt: current.retryAt }
      const ok = equalBytes(await derive(pin, id), hexToBytes(current.hash))
      const failures = ok ? 0 : current.failures + 1
      const seconds = waits[Math.min(failures - 3, waits.length - 1)] || 0
      const retryAt = seconds ? now() + seconds * 1000 : 0
      if (!ok || current.failures) await write(id, { hash: current.hash, failures, retryAt })
      return { ok, retryAt }
    } finally {
      checking = false
    }
  }

  return { create, check, remove, retryAt: async id => (await read(id)).retryAt }
}

export const walletPins = walletPinVault()
