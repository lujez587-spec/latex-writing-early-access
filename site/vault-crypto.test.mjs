import assert from 'node:assert/strict'
import test from 'node:test'
import { createKey, loadKey, seal, unseal } from './writer/vault-crypto.js'
import { makeBackup, readBackup } from './writer/backup.js'

const owner = 'test-account-A'
const maxBytes = 16 * 1024 * 1024

test('recovery keys are independent, checksummed, pasteable and imported as nonextractable AES-256 keys', async () => {
  const first = await createKey()
  assert.match(first, /^PHK1(?:-[0-9A-F]{8}){9}$/)
  assert.notEqual(first, await createKey())
  const key = await loadKey(first.toLowerCase().replaceAll('-', ' \n'))
  assert.equal(key.algorithm.name, 'AES-GCM')
  assert.equal(key.algorithm.length, 256)
  assert.equal(key.extractable, false)
  await assert.rejects(crypto.subtle.exportKey('raw', key))
  await assert.rejects(loadKey(first.replace('PHK1', 'PHK2')), /complete/)
  await assert.rejects(loadKey(first.slice(0, -1)), /complete/)
  await assert.rejects(loadKey(first.slice(0, -1) + (first.endsWith('F') ? 'E' : 'F')), /checksum/)
})

test('existing library backup round-trips with binary attachments and exact text', async () => {
  const paper = { name: 'My paper', main: 'main.tex', source: '\ufeff论文\r\n', assets: new Map([['plot.png', Uint8Array.of(0, 254)]]) }
  const { blob } = await makeBackup(visit => visit(paper))
  const recovery = await createKey()
  const key = await loadKey(recovery)
  const encrypted = await seal(blob, key, owner)
  assert.equal(await encrypted.slice(0, 4).text(), 'PHB1')
  assert.equal(encrypted.size, blob.size + 32)
  const another = await seal(blob, key, owner)
  assert.notDeepEqual(await encrypted.slice(4, 16).arrayBuffer(), await another.slice(4, 16).arrayBuffer())
  const restored = await unseal(encrypted, await loadKey(recovery), owner)
  assert.deepEqual(await readBackup(restored), [paper])
})

test('wrong account, wrong key, corrupt header, IV, ciphertext, tag, truncated and extended backups are rejected', async () => {
  const key = await loadKey(await createKey())
  const data = new Blob(['library'])
  const encrypted = await seal(data, key, owner)
  await assert.rejects(seal(data, key, ''), /account/)
  await assert.rejects(unseal(encrypted, key, 'test-account-B'), /unlock/)
  await assert.rejects(unseal(encrypted, await loadKey(await createKey()), owner), /unlock/)
  for (const index of [0, 4, 16, encrypted.size - 1]) {
    const bytes = new Uint8Array(await encrypted.arrayBuffer())
    bytes[index] ^= 1
    await assert.rejects(unseal(new Blob([bytes]), key, owner), /format|unlock/)
  }
  await assert.rejects(unseal(encrypted.slice(0, 31), key, owner), /incomplete/)
  await assert.rejects(unseal(encrypted.slice(0, -1), key, owner), /unlock/)
  await assert.rejects(unseal(new Blob([encrypted, 'x']), key, owner), /unlock/)
})

test('accepts 0 and exactly 16 MiB, rejects 16 MiB plus one for either operation', async () => {
  const key = await loadKey(await createKey())
  for (const size of [0, maxBytes]) {
    const blob = new Blob([new Uint8Array(size)])
    const encrypted = await seal(blob, key, owner)
    const restored = await unseal(encrypted, key, owner)
    assert.equal(restored.size, size)
    assert.deepEqual(await restored.arrayBuffer(), await blob.arrayBuffer())
    if (size === maxBytes) {
      await assert.rejects(seal(new Blob([blob, 'x']), key, owner), /16 MiB/)
      await assert.rejects(unseal(new Blob([encrypted, 'x']), key, owner), /16 MiB/)
    }
  }
})
