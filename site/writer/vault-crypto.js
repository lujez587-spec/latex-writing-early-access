const encoder = new TextEncoder()
const format = 'PHB1'
const magic = encoder.encode(format)
const ivLength = 12
const headerLength = magic.length + ivLength
const overhead = headerLength + 16
const maxPlaintext = 16 * 1024 * 1024
const mime = 'application/octet-stream'
const keyError = 'Enter the complete PaperHarbor recovery key, including PHK1 and its checksum.'
const sizeError = 'Encrypted backup supports up to 16 MiB of library data.'

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
}

async function checksum(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return hex(new Uint8Array(digest, 0, 4))
}

export async function createKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  try {
    const groups = hex(bytes).match(/.{8}/g)
    return ['PHK1', ...groups, await checksum(bytes)].join('-')
  } finally {
    bytes.fill(0)
  }
}

export async function loadKey(text) {
  if (typeof text !== 'string') throw new Error(keyError)
  const compact = text.replace(/[\s-]/g, '').toUpperCase()
  if (!/^PHK1[0-9A-F]{72}$/.test(compact)) throw new Error(keyError)
  const bytes = Uint8Array.from(compact.slice(4, 68).match(/../g), pair => parseInt(pair, 16))
  try {
    if (await checksum(bytes) !== compact.slice(68)) {
      throw new Error('The recovery key checksum is incorrect. Check the copied key.')
    }
    return await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  } finally {
    bytes.fill(0)
  }
}

function params(key, owner, iv) {
  if (typeof owner !== 'string' || !owner.trim()) throw new Error('Sign in to the account that owns this backup.')
  if (key?.type !== 'secret' || key.algorithm?.name !== 'AES-GCM' || key.algorithm.length !== 256) {
    throw new Error('Load a valid PaperHarbor recovery key first.')
  }
  const additionalData = encoder.encode(JSON.stringify([format, owner]))
  return { name: 'AES-GCM', iv, tagLength: 128, additionalData }
}

export async function seal(blob, key, owner) {
  if (!(blob instanceof Blob)) throw new Error('Choose a PaperHarbor library backup to encrypt.')
  if (blob.size > maxPlaintext) throw new Error(sizeError)
  const iv = crypto.getRandomValues(new Uint8Array(ivLength))
  const algorithm = params(key, owner, iv)
  const ciphertext = await crypto.subtle.encrypt(algorithm, key, await blob.arrayBuffer())
  return new Blob([magic, iv, ciphertext], { type: mime })
}

export async function unseal(blob, key, owner) {
  if (!(blob instanceof Blob) || blob.size < overhead) throw new Error('The encrypted backup is incomplete.')
  if (blob.size > maxPlaintext + overhead) throw new Error(sizeError)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (!magic.every((byte, i) => byte === bytes[i])) throw new Error('Unrecognized encrypted backup format.')
  const algorithm = params(key, owner, bytes.subarray(magic.length, headerLength))
  try {
    const plain = await crypto.subtle.decrypt(algorithm, key, bytes.subarray(headerLength))
    return new Blob([plain], { type: mime })
  } catch {
    throw new Error('Cannot unlock this backup. Check your account and recovery key, or choose an undamaged backup.')
  }
}
