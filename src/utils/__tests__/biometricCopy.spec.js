import assert from 'node:assert/strict'
import test from 'node:test'
import { protectionLabel, protectionOptions } from '../biometricCopy.js'
import en from '../../i18n/en-US/index.js'
import de from '../../i18n/de/index.js'
import es from '../../i18n/es/index.js'

test('the protection summary and sheet agree in every language', () => {
  for (const messages of [en, de, es]) {
    const choices = protectionOptions(key => messages[key])
    assert.deepEqual(choices.map(choice => choice.value), ['off', 'sending', 'opening'])
    for (const { value, label, caption } of choices) {
      assert.ok(label && caption)
      assert.equal(label, messages[protectionLabel(value)])
    }
  }
})
