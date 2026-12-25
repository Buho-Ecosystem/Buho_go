import { shallowRef } from 'vue'
import { walletPins } from '../services/walletPin.js'

// Exactly one owner per prompt. A second operation cannot share approval.
// The PIN itself never passes through a store, an event bus or this ref.
export const pinPrompt = shallowRef(null)

export function requestWalletPin(reason, id = null, details = '') {
  if (pinPrompt.value || document.hidden) return Promise.resolve(false)
  return new Promise(resolve => {
    const prompt = {
      id, reason, details,
      finish(result = false) {
        if (pinPrompt.value !== prompt) return
        pinPrompt.value = null
        resolve(result)
      },
    }
    pinPrompt.value = prompt
  })
}

export function cancelWalletPin() {
  pinPrompt.value?.finish()
}

// An orphaned slot is unreachable. A cleanup failure must never roll back
// a committed change or invalidate the current credential.
export function discardWalletPin(id) {
  if (id) walletPins.remove(id).catch(() => {})
}
