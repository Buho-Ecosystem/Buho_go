import assert from 'node:assert/strict'
import test from 'node:test'
import { protectionLabel } from '../biometricCopy.js'
import en from '../../i18n/en-US/index.js'
import de from '../../i18n/de/index.js'
import es from '../../i18n/es/index.js'

test('each combination of protection switches has a distinct localized summary', () => {
  for (const messages of [en, de, es]) {
    const labels = new Set()
    for (const opening of [false, true]) {
      for (const sending of [false, true]) {
        const label = messages[protectionLabel({ opening, sending })]
        assert.ok(label)
        labels.add(label)
      }
    }
    assert.equal(labels.size, 4)
  }
})
