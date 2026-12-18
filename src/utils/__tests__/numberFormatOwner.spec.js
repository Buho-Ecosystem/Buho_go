import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// Every figure on a screen is written by utils/amountFormatting.js, as the
// phone's region writes numbers. This holds the source to it: no other file
// formats a number itself, so a new screen cannot bring back a second way.

const SRC = fileURLToPath(new URL('../../', import.meta.url))

// Fixed on purpose: files for accountants and machines, a currency-code check,
// and chat text that other apps read.
const FIXED = [
  'services/taxReport/',
  'utils/supportReport.js',
  'services/dm/protocol.js',
]
// Dates are not numbers: they keep their own formatting.
const DATE = /\b(?:date|d|txDate)\b\.toLocaleString\(|new Date\(.*\)\.toLocaleString\(/

function sources(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) { if (entry.name !== '__tests__') sources(path, found) }
    else if (/\.(?:js|vue)$/.test(entry.name)) found.push(path)
  }
  return found
}

test('no file but the owner formats a number for the screen', () => {
  const strays = []
  for (const path of sources(SRC)) {
    const file = relative(SRC, path).replaceAll('\\', '/')
    if (file === 'utils/amountFormatting.js' || FIXED.some(fixed => file.startsWith(fixed))) continue
    readFileSync(path, 'utf8').split('\n').forEach((line, index) => {
      // Asking whether a currency code exists formats nothing.
      if (file === 'utils/kioskMerchant.js' && line.includes('Choose a valid price currency.')) return
      const formats = /Intl\.NumberFormat/.test(line) || (/\.toLocaleString\(/.test(line) && !DATE.test(line))
      if (formats) strays.push(`${file}:${index + 1}`)
    })
  }
  assert.deepEqual(strays, [], 'write these through utils/amountFormatting.js (formatFiatAmount, formatNumber, formatPercent)')
})
