/**
 * The least a Bitcoin address can be sent (utils/bitcoinDust.js). The
 * figures were read from the pinned Spark SDK's own refusals on regtest, for
 * the regtest addresses below; the mainnet ones are the SDK's own test
 * vectors.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LARGEST_DUST_LIMIT_SATS, bitcoinDustLimit, speedsLeavingEnough } from '../bitcoinDust.js'

test('each kind of address has the limit the wallet itself refuses below', () => {
  // Measured on regtest (the wallet took exactly this much and refused one sat less).
  assert.equal(bitcoinDustLimit('bcrt1qx86ltamm8qq97mxrk7dwvpnekwclesudmynpa2'), 294)
  assert.equal(bitcoinDustLimit('bcrt1qxmsxnef9yj3ql4kw4umkc2mkuk8hf8nafc5cprfl4tzf0grnnnssef85pu'), 330)
  assert.equal(bitcoinDustLimit('bcrt1p3wludtkj79ejrxky2uajpn68z95c5qc5w6hh9qdl4ss7u9k7fh4q4mz8z2'), 330)
  assert.equal(bitcoinDustLimit('2N6xus9sZHLjriiYyQaYU6tturpF3jvFibW'), 540)
  assert.equal(bitcoinDustLimit('mk5847M2pTowiqsyS5nM4pFo5h2cGFdgg6'), 546)
  // Mainnet, the SDK's own vectors.
  assert.equal(bitcoinDustLimit('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'), 294)
  assert.equal(bitcoinDustLimit('bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'), 330)
  assert.equal(bitcoinDustLimit('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'), 546)
  assert.equal(bitcoinDustLimit('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'), 540)
  // However it is written.
  assert.equal(bitcoinDustLimit('  BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4 '), 294)
})

test('an address that cannot be read is held to the largest limit, never a smaller one', () => {
  for (const unreadable of ['', null, undefined, 'not an address', 'bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs', 'bc1q' + 'q'.repeat(40), 'lnbc1...']) {
    assert.equal(bitcoinDustLimit(unreadable), LARGEST_DUST_LIMIT_SATS, String(unreadable))
  }
})

test('with everything being sent, only the speeds that leave the address enough are open, fastest first', () => {
  const quote = { slow: { totalFee: 700 }, medium: { totalFee: 1200 }, fast: { totalFee: 1900 } }
  assert.deepEqual(speedsLeavingEnough(34_345, quote, 330), ['fast', 'medium', 'slow'])
  assert.deepEqual(speedsLeavingEnough(1_700, quote, 330), ['medium', 'slow'], '1,700 - 1,900 leaves nothing')
  assert.deepEqual(speedsLeavingEnough(1_530, quote, 330), ['medium', 'slow'], 'exactly the limit is enough')
  assert.deepEqual(speedsLeavingEnough(1_529, quote, 330), ['slow'])
  assert.deepEqual(speedsLeavingEnough(1_000, quote, 330), [], 'the fee takes everything at every speed')
  assert.deepEqual(speedsLeavingEnough(5_000, { slow: {} }, 330), [], 'no fee, no offer')
})
