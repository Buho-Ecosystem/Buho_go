/**
 * Nothing that could move money or name a person survives the support
 * log's cleaning (utils/supportLogCleaning.js). Every secret below is fed
 * through it in the shapes a log line carries them, and none comes out.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanLogText, cleanLogValues, LOG_LINE_MAX, walletTag } from '../supportLogCleaning.js'

const PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const HEX_KEY = '9f2c4b7a1d3e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8'
const SECRETS = {
  'a recovery phrase': PHRASE,
  'a 24-word phrase': `${PHRASE} ${PHRASE}`,
  'a private key in hex': HEX_KEY,
  'a Nostr secret key': 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5',
  'an extended private key': 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
  'a wallet connection link': 'nostr+walletconnect://b889ff5b1513b641e2a139f661a661364979c5beee91842f8f0ef42ab558e9d4?relay=wss%3A%2F%2Frelay.example.com&secret=71a8c14c1407c113601079c4302dab36460f0ccd0ad506f1f2dc73b5100e4f3c',
  'an LNbits key': 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  'a payment request': 'lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh',
  'an on-chain address': 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  'a Taproot address': 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
  'an old-style address': '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
  'a script address': '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
  'a Lightning address': 'satoshi@walletofsatoshi.com',
  'a Spark address': 'sprt1pgss9q2qw9c5v8u7pd3xkq7r9nq0xl0e3k5t6h7g8j9k0l2m3n4p5q6r7s8t9',
  'a Nostr public code': 'npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6',
  'a bearer token': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
}
const SHAPES = [
  secret => secret,
  secret => `failed to pay ${secret}: no route`,
  secret => `request {"destination":"${secret}","amount":1000}`,
  secret => `value=${secret}`,
  secret => `[breez] handling ${secret}, retrying`,
  secret => `Error: ${secret.toUpperCase()}`,
  secret => `(${secret})`,
]

test('no secret survives, in any shape a log line carries it', () => {
  for (const [name, secret] of Object.entries(SECRETS)) {
    for (const shape of SHAPES) {
      const cleaned = cleanLogText(shape(secret))
      // Neither the secret nor any long piece of it.
      for (const piece of [secret, secret.slice(0, 24), secret.slice(-24), secret.slice(8, 32)]) {
        assert.equal(cleaned.toLowerCase().includes(piece.toLowerCase()), false, `${name} in "${shape('…')}" left "${cleaned}"`)
      }
    }
  }
})

test('what a line labels as secret or as someone\'s own words goes, whatever it looks like', () => {
  const cleaned = cleanLogText('pay failed mnemonic: "abc def" password=hunter2 api_key: k9 X-Api-Key: zz memo="Rent for Anna" description: \'coffee with Ben\' balance_sats=120000 lud16=anna@example.org preimage=00ff')
  for (const leaked of ['abc def', 'hunter2', 'k9', 'zz', 'Rent', 'Anna', 'coffee', 'Ben', '120000', 'example.org', '00ff']) assert.equal(cleaned.includes(leaked), false, leaked)
  assert.match(cleaned, /pay failed/)
  assert.equal(cleanLogText('Authorization: Bearer abcdef123456').includes('abcdef123456'), false)
  // As the SDK prints a failed request: headers in a map.
  const sdkLine = cleanLogText('Failed initial remote pull: status: Unknown, metadata: MetadataMap { headers: {"authorization": "Bearer s3cr3tt0k3n", "set-cookie": "sid=abc123def", "x-api-key": "k-998877"} }')
  for (const leaked of ['s3cr3tt0k3n', 'abc123def', 'k-998877']) assert.equal(sdkLine.includes(leaked), false, leaked)
  assert.match(sdkLine, /^Failed initial remote pull: status: Unknown/)
})

test('a web address keeps its path and loses its host, its query and any long part', () => {
  assert.equal(cleanLogText('GET https://legend.lnbits.com/api/v1/payments?api-key=a1b2c3 failed 400'), 'GET https://[host]/api/v1/payments failed 400')
  assert.equal(cleanLogText('wss://user:pass@relay.example.com/'), 'wss://[host]')
  assert.equal(cleanLogText('https://my.node/withdraw/api/v1/links/Zm9vYmFyYmF6cXV4cXV1eA'), 'https://[host]/withdraw/api/v1/links/…')
})

test('what stays is still a log line: codes, counts, times and plain words', () => {
  for (const line of [
    'wallet a41f9c connected',
    'relay gave no answer (NO_ANSWER) after 3 tries',
    'sync: operator did not answer within 20 s',
    'request failed: 400 on /api/v1/payments',
    'status Completed',
    'unable to sync wallet, error again after connect',
  ]) assert.equal(cleanLogText(line), line)
  assert.equal(cleanLogText('sent 2500 sats amount=9000'), 'sent [amount] amount=[removed]')
  // A payment request says what it was; two lines about one hash can still be matched.
  assert.match(cleanLogText(`invoice ${SECRETS['a payment request']} expired`), /^invoice lnbc…\(\d+ chars\) expired$/)
  const [first, second, other] = [`paid ${HEX_KEY}`, `settled ${HEX_KEY.toUpperCase()}`, `paid ${HEX_KEY.replace('9f', 'aa')}`].map(cleanLogText)
  assert.match(first, /^paid \[hex [0-9a-f]{6}\]$/)
  assert.equal(first.slice(5), second.slice(8))
  assert.notEqual(first, other)
})

test('a line is one line, and never longer than the log allows', () => {
  assert.equal(cleanLogText('first\nsecond\tthird'), 'first second third')
  const long = cleanLogText('word '.repeat(5000))
  assert.ok(long.length <= LOG_LINE_MAX)
  assert.equal(cleanLogText(null), '')
  assert.equal(cleanLogText(undefined), '')
  assert.equal(cleanLogText(42), '42')
})

test('console values: an error gives its code and message, an object only its plain known fields', () => {
  const failure = Object.assign(new Error(`could not pay ${SECRETS['a payment request']}`), { code: 'NO_ROUTE' })
  assert.match(cleanLogValues(['Send failed', failure]), /^Send failed Error NO_ROUTE: could not pay lnbc…\(\d+ chars\)$/)
  const contact = { name: 'Anna Example', lud16: 'anna@example.org', note: 'owes me', code: 'TIMEOUT', status: 504, nested: { secret: HEX_KEY } }
  assert.equal(cleanLogValues(['contact sync', contact]), 'contact sync {code=TIMEOUT status=504}')
  assert.equal(cleanLogValues([{ mnemonic: PHRASE }]), '[object]')
  assert.equal(cleanLogValues(['count', 3, true, null, undefined]), 'count 3 true null undefined')
  const hostile = { get code() { throw new Error('boom') } }
  assert.equal(cleanLogValues([hostile]), '[unreadable]')
})

test('a wallet is named by the end of its id', () => {
  assert.equal(walletTag('spark-wallet-1764500000000-a41f9c'), 'a41f9c')
  assert.equal(walletTag(''), 'none')
})

test('cleaning a cleaned line changes nothing', () => {
  const lines = [
    ...Object.values(SECRETS).flatMap(secret => SHAPES.map(shape => shape(secret))),
    'Mempool rates unavailable from https://mempool.space/api/v1: Failed to fetch',
    'GET https://legend.lnbits.com/api/v1/payments?api-key=a1b2c3 failed 400',
    'pay failed mnemonic: "abc def" memo="Rent for Anna" balance_sats=120000',
    'wallet a41f9c connected',
    'word '.repeat(5000),
  ]
  for (const line of lines) {
    const once = cleanLogText(line)
    assert.equal(cleanLogText(once), once, line.slice(0, 80))
    assert.equal(cleanLogText(cleanLogText(once)), once)
  }
  assert.equal(cleanLogText('Mempool rates unavailable from https://mempool.space/api/v1: Failed to fetch'), 'Mempool rates unavailable from https://[host]/api/v1: Failed to fetch')
})
