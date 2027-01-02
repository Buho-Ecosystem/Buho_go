import assert from 'node:assert/strict'
import test from 'node:test'
import { walletPinVault } from '../walletPin.js'

function device() {
  let time = 1_000_000
  const entries = new Map()
  const storage = {
    setCredentials: async record => entries.set(record.server, record),
    getCredentials: async ({ server }) => entries.get(server),
    deleteCredentials: async ({ server }) => entries.delete(server),
  }
  return { entries, open: () => walletPinVault(storage, () => time), advance: ms => { time += ms } }
}

test('PINs are six digits including leading zeros, salted separately and never saved verbatim', async () => {
  const { entries, open } = device()
  const vault = open()
  for (const invalid of ['01234', '01234a', '1234567']) await assert.rejects(vault.create(invalid))
  const id = await vault.create('012345')
  await vault.create('012345')
  const hashes = [...entries.values()].map(({ password }) => JSON.parse(password).hash)
  assert.equal(new Set(hashes).size, 2)
  assert.ok(hashes.every(hash => /^[a-f0-9]{64}$/.test(hash)))
  assert.equal((await vault.check(id, '012345')).ok, true)
  await vault.remove(id)
  await assert.rejects(vault.check(id, '012345'))
})

test('restarting keeps the escalating wait and only a successful check clears failures', async () => {
  const { open, advance } = device()
  const id = await open().create('123456')
  const wrong = () => open().check(id, '654321')
  await wrong()
  await wrong()
  assert.deepEqual(await wrong(), { ok: false, retryAt: 1_010_000 })
  assert.equal(await open().retryAt(id), 1_010_000)
  assert.equal((await open().check(id, '123456')).ok, false)
  advance(10_000)
  assert.deepEqual(await wrong(), { ok: false, retryAt: 1_040_000 })
  advance(30_000)
  assert.equal((await open().check(id, '123456')).ok, true)
  assert.deepEqual(await wrong(), { ok: false, retryAt: 0 })
})

test('a concurrent attempt and corrupt secure storage cannot authorize an operation', async () => {
  const { open, entries } = device()
  const vault = open()
  const id = await vault.create('123456')
  const first = vault.check(id, '000000')
  await assert.rejects(vault.check(id, '123456'))
  assert.equal((await first).ok, false)
  entries.values().next().value.password = '{}'
  await assert.rejects(vault.check(id, '123456'))
})
