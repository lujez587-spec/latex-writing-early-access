import { checkPaths } from './files.js'
import { visitPapers, addMissingPapers } from './store.js'

// v1: magic, uint32 paper count, then [uint32 record size, SHA-256, record].
// Each record holds a length-prefixed JSON manifest and raw UTF-8 / binary
// content. No extraction, base64, account identity, local IDs or credentials.
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const magic = encoder.encode('PaperHarbor/1\n')
const MiB = 1024 * 1024
const MAX_LIBRARY = 64 * MiB, MAX_PAPERS = 500, MAX_HEADER = 128 * 1024
const MAX_SOURCE = 4 * MiB, MAX_ASSETS = 12 * MiB
const INVALID = 'This PaperHarbor backup is invalid or damaged. Choose another .paperharbor file.'
const EMPTY = 'There are no saved papers to back up.'
const LIMIT = 'A backup can hold up to 500 papers and 64 MiB. Download individual projects instead.'

function check(value, message = INVALID) {
  if (!value) throw new Error(message)
}

function uint32(value) {
  const out = new DataView(new ArrayBuffer(4))
  out.setUint32(0, value)
  return out
}

function validString(value) {
  return typeof value === 'string' && value.length > 0 &&
    !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value)
}

function validate([name, main, sourceLength, entries]) {
  check(validString(name) && name.length <= 512)
  check(validString(main) && !main.includes('/') && /\.tex$/i.test(main))
  check(Number.isInteger(sourceLength) && sourceLength >= 0 && sourceLength <= MAX_SOURCE,
    'A backup supports up to 4 MiB of LaTeX source per paper.')
  check(Array.isArray(entries) && entries.length <= 127)
  const addPath = checkPaths()
  addPath(main, false)
  let size = 0
  for (const entry of entries) {
    check(Array.isArray(entry) && entry.length === 2)
    const [path, length] = entry
    check(validString(path) && Number.isInteger(length) && length >= 0)
    addPath(path, false)
    size += length
    check(size <= MAX_ASSETS)
  }
  return sourceLength + size
}

function encodePaper({ name, main, source, assets }) {
  check(typeof source === 'string' && !/[\0\ud800-\udfff]/u.test(source))
  check(assets instanceof Map && assets.size <= 127)
  const body = encoder.encode(source)
  const entries = Array.from(assets, ([path, bytes]) => {
    check(bytes instanceof Uint8Array)
    return [path, bytes.byteLength]
  })
  const manifest = [name, main, body.length, entries]
  validate(manifest)
  const header = encoder.encode(JSON.stringify(manifest))
  check(header.length <= MAX_HEADER)
  return new Blob([uint32(header.length), header, body, ...assets.values()])
}

function decodePaper(bytes) {
  const size = new DataView(bytes).getUint32(0)
  check(size <= MAX_HEADER && size + 4 <= bytes.byteLength)
  const manifest = JSON.parse(decoder.decode(new Uint8Array(bytes, 4, size)))
  check(Array.isArray(manifest) && manifest.length === 4)
  let offset = 4 + size
  check(offset + validate(manifest) === bytes.byteLength)
  const [name, main, sourceLength, entries] = manifest
  const source = decoder.decode(new Uint8Array(bytes, offset, sourceLength))
  check(!source.includes('\0'))
  offset += sourceLength
  const assets = new Map()
  for (const [path, length] of entries) {
    // Give each file its own buffer. IndexedDB and the compiler both clone
    // buffers, so retaining a view into a whole archive would be expensive.
    assets.set(path, new Uint8Array(bytes.slice(offset, offset + length)))
    offset += length
  }
  return { name, main, source, assets }
}

async function checksum(buffer) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))
}

// Keep one record in JS memory at a time, letting Blob storage hold the library.
export async function makeBackup(visit) {
  const records = []
  let total = magic.length + 4
  await visit(paper => {
    const record = encodePaper(paper)
    total += 36 + record.size
    check(total <= MAX_LIBRARY && records.length < MAX_PAPERS, LIMIT)
    records.push(record)
  })
  const count = records.length
  check(count, EMPTY)
  const parts = [magic, uint32(count)]
  for (const record of records) {
    parts.push(uint32(record.size), await checksum(await record.arrayBuffer()), record)
  }
  const blob = new Blob(parts, { type: 'application/octet-stream' })
  const filename = 'PaperHarbor-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.paperharbor'
  return { blob, filename, count }
}

export function exportLibrary(owner) {
  return makeBackup(visit => visitPapers(owner, visit))
}

export async function readBackup(file) {
  check(file instanceof Blob)
  check(file.size <= MAX_LIBRARY, LIMIT)
  let offset = 0
  async function take(length) {
    check(offset + length <= file.size)
    const start = offset
    offset += length
    const bytes = await file.slice(start, offset).arrayBuffer()
    check(bytes.byteLength === length)
    return bytes
  }
  const header = new Uint8Array(await take(magic.length + 4))
  check(magic.every((byte, i) => header[i] === byte))
  const count = new DataView(header.buffer).getUint32(magic.length)
  check(count > 0 && count <= MAX_PAPERS)
  const papers = []
  for (let i = 0; i < count; i++) {
    const prefix = await take(36)
    const length = new DataView(prefix).getUint32(0)
    check(length > 4 && length <= 4 + MAX_HEADER + MAX_SOURCE + MAX_ASSETS)
    const record = await take(length)
    const hash = await checksum(record)
    const expected = new Uint8Array(prefix, 4)
    check(hash.every((byte, j) => byte === expected[j]))
    try { papers.push(decodePaper(record)) }
    catch { throw new Error(INVALID) }
  }
  check(offset === file.size)
  return papers
}

export async function restoreLibrary(owner, file) {
  // Validate the entire file before starting the all-or-nothing transaction.
  return addMissingPapers(owner, await readBackup(file))
}
