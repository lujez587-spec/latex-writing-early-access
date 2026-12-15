import { zipSync } from 'fflate'

const MAX_SOURCE = 1024 * 1024
const MAX_UPLOAD = 8 * 1024 * 1024
const MAX_EXPANDED = 12 * 1024 * 1024
const MAX_ENTRIES = 128
const MAX_PATH_BYTES = 512
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const TEX_SCAN = new TextDecoder()
const ENCODE = new TextEncoder()
const MALFORMED = 'The ZIP appears damaged. Make a fresh ZIP and try again.'
const UNSUPPORTED = 'Use a standard ZIP with stored or deflate compression and no password.'
const UNSAFE = 'The ZIP contains an unsafe or conflicting path. Check the file and folder names.'
const NO_MAIN = 'Open the main .tex file separately, or put it at the top of the ZIP.'
const MULTIPLE_MAIN = 'The ZIP has several possible main .tex files. Open the main .tex file separately.'

const RESERVED_KEYS = new Set([
  ...Object.getOwnPropertyNames(Object.prototype).map(name => name.toLowerCase()),
  'prototype',
])
const UNSAFE_NAME_CHARACTER = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/u
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu
const GZIP_HEADER = Uint8Array.of(0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255)
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit += 1) {
    byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0)
  }
  return byte
})

function fail(message) {
  throw new Error(message)
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

function keyFor(name) {
  return name.normalize('NFC').toLowerCase()
}

export function checkPaths() {
  const paths = new Map()
  const explicit = new Set()
  return (path, directory) => {
    if (!path || ENCODE.encode(path).length > MAX_PATH_BYTES) fail(UNSAFE)
    const parts = path.split('/')
    let parent = ''
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]
      if (!part || UNSAFE_NAME_CHARACTER.test(part) || /^[ ]|[. ]$/u.test(part) ||
          RESERVED_KEYS.has(keyFor(part)) || DEVICE_NAME.test(part)) fail(UNSAFE)
      const id = keyFor(parent + part)
      const whole = parent + part
      const last = i === parts.length - 1
      const folder = !last || directory
      const known = paths.get(id)
      if (known && (known.path !== whole || known.folder !== folder)) fail(UNSAFE)
      if (last) {
        if (explicit.has(id)) fail(UNSAFE)
        explicit.add(id)
      }
      paths.set(id, { path: whole, folder })
      parent = whole + '/'
    }
  }
}

function decodeSource(bytes) {
  if (bytes.length > MAX_SOURCE) fail('The main .tex file is over 1 MiB. Open a smaller source file.')
  let source
  try {
    source = UTF8.decode(bytes)
  } catch {
    fail('Save the main .tex file as UTF-8 and try again.')
  }
  if (source.includes('\0')) fail('Save the main .tex file as UTF-8 plain text and try again.')
  return source
}

function endOfDirectory(view) {
  const last = view.byteLength - 22
  let end = -1
  for (let offset = last; offset >= Math.max(0, last - 0xffff); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50 &&
        offset + view.getUint16(offset + 20, true) === last) {
      if (end !== -1) fail(MALFORMED)
      end = offset
    }
  }
  if (end === -1) fail(MALFORMED)
  return end
}

function checkExtraFields(view, start, end, nameBytes) {
  let offset = start
  while (offset < end) {
    if (offset + 4 > end) fail(MALFORMED)
    const type = view.getUint16(offset, true)
    const length = view.getUint16(offset + 2, true)
    offset += 4
    if (offset + length > end) fail(MALFORMED)
    if (type === 0x0001 || type === 0x9901) fail(UNSUPPORTED)
    // A second spelling of a path must agree with the path we validated.
    if (type === 0x7075 &&
        (length !== nameBytes.length + 5 || view.getUint8(offset) !== 1 ||
         view.getUint32(offset + 1, true) !== crc32(nameBytes) ||
         nameBytes.some((byte, i) => byte !== view.getUint8(offset + 5 + i)))) fail(UNSAFE)
    offset += length
  }
}

function directoryEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = endOfDirectory(view)
  const count = view.getUint16(end + 10, true)
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) ||
      view.getUint16(end + 8, true) !== count || count === 0xffff) fail(UNSUPPORTED)
  if (count > MAX_ENTRIES) fail('The ZIP holds more than 128 entries. Make a smaller project ZIP.')
  const directoryStart = view.getUint32(end + 16, true)
  if (directoryStart + view.getUint32(end + 12, true) !== end) fail(MALFORMED)
  let offset = directoryStart
  let expanded = 0
  const addPath = checkPaths()
  const entries = []

  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) fail(MALFORMED)
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const crc = view.getUint32(offset + 16, true)
    const packedSize = view.getUint32(offset + 20, true)
    const size = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const fileType = view.getUint16(offset + 40, true) & 0xf000
    const localStart = view.getUint32(offset + 42, true)
    const nameStart = offset + 46
    const nameEnd = nameStart + nameLength
    const extraEnd = nameEnd + extraLength
    const next = extraEnd + view.getUint16(offset + 32, true)

    const allowedFlags = method === 8 ? 0x080e : 0x0808
    if ((method !== 0 && method !== 8) || (flags & ~allowedFlags) ||
        view.getUint16(offset + 34, true)) fail(UNSUPPORTED)
    if (next > end || !nameLength) fail(MALFORMED)
    if (nameLength > MAX_PATH_BYTES + 1) fail(UNSAFE)
    expanded += size
    if (expanded > MAX_EXPANDED) fail('The ZIP expands to more than 12 MiB. Remove large assets and try again.')

    const nameBytes = bytes.subarray(nameStart, nameEnd)
    let path
    try {
      path = UTF8.decode(nameBytes)
    } catch {
      fail('Use UTF-8 names for the files and folders in the ZIP.')
    }
    const folder = path.endsWith('/')
    const dosFolder = view.getUint8(offset + 38) & 0x10
    if ((fileType && fileType !== (folder ? 0x4000 : 0x8000)) || (dosFolder && !folder)) fail(UNSAFE)
    path = folder ? path.slice(0, -1) : path
    addPath(path, folder)
    checkExtraFields(view, nameEnd, extraEnd, nameBytes)
    if ((folder && size) || (method === 0 && size !== packedSize)) fail(MALFORMED)

    entries.push({ path, nameBytes, folder, flags, method, crc, packedSize, size, localStart })
    offset = next
  }
  if (offset !== end) fail(MALFORMED)
  entries.sort((a, b) => a.localStart - b.localStart)
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    const next = entries[index + 1]?.localStart ?? directoryStart
    if ((index === 0 && entry.localStart !== 0) || next > directoryStart) fail(MALFORMED)
    entry.packed = localData(bytes, view, entry, next)
  }
  return entries
}

function localData(bytes, view, entry, next) {
  const start = entry.localStart
  if (start + 30 > next || view.getUint32(start, true) !== 0x04034b50) fail(MALFORMED)
  const localFlags = view.getUint16(start + 6, true)
  // Streaming writers including fflate 0.8.4 may set descriptor bit 3 only on
  // the local record. Require one exact descriptor below and validate its CRC
  // and both sizes against the directory. All other flags must match.
  if ((localFlags !== entry.flags && localFlags !== (entry.flags | 8)) ||
      view.getUint16(start + 8, true) !== entry.method) fail(MALFORMED)

  const descriptor = Boolean(localFlags & 8)
  const localCrc = view.getUint32(start + 14, true)
  const localPackedSize = view.getUint32(start + 18, true)
  const localSize = view.getUint32(start + 22, true)
  if ((localCrc !== entry.crc && !(descriptor && localCrc === 0)) ||
      (localPackedSize !== entry.packedSize && !(descriptor && localPackedSize === 0)) ||
      (localSize !== entry.size && !(descriptor && localSize === 0))) fail(MALFORMED)

  const nameStart = start + 30
  const nameEnd = nameStart + view.getUint16(start + 26, true)
  const dataStart = nameEnd + view.getUint16(start + 28, true)
  const dataEnd = dataStart + entry.packedSize
  if (dataEnd > next || nameEnd - nameStart !== entry.nameBytes.length ||
      entry.nameBytes.some((byte, i) => byte !== bytes[nameStart + i])) fail(MALFORMED)
  checkExtraFields(view, nameEnd, dataStart, entry.nameBytes)

  if (descriptor) {
    const endLength = next - dataEnd
    if ((endLength !== 12 && endLength !== 16) ||
        (endLength === 16 && view.getUint32(dataEnd, true) !== 0x08074b50)) fail(MALFORMED)
    if (view.getUint32(next - 12, true) !== entry.crc ||
        view.getUint32(next - 8, true) !== entry.packedSize ||
        view.getUint32(next - 4, true) !== entry.size) fail(MALFORMED)
  } else if (dataEnd !== next) {
    fail(MALFORMED)
  }
  return bytes.subarray(dataStart, dataEnd)
}

async function unpack(entry) {
  if (entry.method === 0) {
    if (crc32(entry.packed) !== entry.crc) fail(MALFORMED)
    return entry.packed.slice()
  }

  let decoder
  try {
    decoder = new DecompressionStream('gzip')
  } catch {
    fail('This browser cannot open compressed ZIPs. Try a stored ZIP or open the main .tex file.')
  }
  // ZIP already carries the CRC and length that a gzip trailer uses. Wrapping the
  // raw blocks lets the decoder detect junk after the end of the deflate stream.
  const trailer = new DataView(new ArrayBuffer(8))
  trailer.setUint32(0, entry.crc, true)
  trailer.setUint32(4, entry.size, true)
  const result = new Uint8Array(entry.size)
  let inputOffset = 0
  let outputOffset = 0
  // Small input chunks also bound the amount the decoder can buffer before cancellation.
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(GZIP_HEADER)
    },
    pull(controller) {
      if (inputOffset >= entry.packed.length) {
        controller.enqueue(new Uint8Array(trailer.buffer))
        controller.close()
        return
      }
      const end = Math.min(inputOffset + 1024, entry.packed.length)
      controller.enqueue(entry.packed.subarray(inputOffset, end))
      inputOffset = end
    },
  })
  const reader = stream.pipeThrough(decoder).getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.length > result.length - outputOffset) {
        await reader.cancel()
        fail(MALFORMED)
      }
      result.set(value, outputOffset)
      outputOffset += value.length
    }
  } catch {
    fail(MALFORMED)
  } finally {
    reader.releaseLock()
  }
  if (outputOffset !== entry.size || crc32(result) !== entry.crc) fail(MALFORMED)
  return result
}

function isSystemFile(path) {
  return path.split('/').some(part => part === '__MACOSX' || part === '.DS_Store' || part.startsWith('._'))
}

function rootMarkers(bytes) {
  const source = TEX_SCAN.decode(bytes)
  const document = /\s*\{\s*document\s*\}/y
  let declaresClass = false
  for (const match of source.matchAll(/%[^\r\n]*|\\(?:[A-Za-z@]+|[^\r\n])/g)) {
    if (match[0] === '\\documentclass' || match[0] === '\\documentstyle') declaresClass = true
    if (match[0] === '\\begin') {
      document.lastIndex = match.index + match[0].length
      if (document.test(source)) return { document: true, declaresClass }
    }
  }
  return { document: false, declaresClass }
}

function findMain(files) {
  const roots = [...files.keys()].filter(path => !path.includes('/') && /\.tex$/i.test(path))
  if (!roots.length) fail(NO_MAIN)
  if (roots.length === 1) return roots[0]
  const markers = roots.map(path => ({ path, ...rootMarkers(files.get(path)) }))
  const documents = markers.filter(candidate => candidate.document)
  if (documents.length === 1) return documents[0].path
  if (documents.length === 0) {
    const classes = markers.filter(candidate => candidate.declaresClass)
    if (classes.length === 1) return classes[0].path
  }
  fail(MULTIPLE_MAIN)
}

function downloadedName(name) {
  const cleaned = Array.from(String(name || '').replace(
    new RegExp(UNSAFE_NAME_CHARACTER.source, 'gu'), '-',
  ).replace(/^[. ]+|[. ]+$/gu, '')).slice(0, 100).join('').replace(/[. ]+$/u, '')
  return cleaned && !DEVICE_NAME.test(cleaned) && !RESERVED_KEYS.has(keyFor(cleaned)) ? cleaned : 'paper'
}

export async function importPaper(file) {
  const extension = file?.name?.match(/\.(tex|zip)$/i)?.[1].toLowerCase()
  if (!extension) fail('Choose a .tex file or a ZIP containing your LaTeX project.')
  if (extension === 'tex' && file.size > MAX_SOURCE) {
    fail('The main .tex file is over 1 MiB. Open a smaller source file.')
  }
  if (file.size > MAX_UPLOAD) fail('The ZIP is over 8 MiB. Remove large assets and try again.')
  let bytes
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    fail('Could not read the file. Choose it again and retry.')
  }
  const name = downloadedName(file.name.slice(0, -4))

  if (extension === 'tex') {
    const main = name === file.name.slice(0, -4) ? file.name : name + '.tex'
    return { main, source: decodeSource(bytes), assets: new Map(), name }
  }
  if (bytes.length > MAX_UPLOAD) fail('The ZIP is over 8 MiB. Remove large assets and try again.')

  const entries = directoryEntries(bytes)
  const content = entries.filter(entry => !entry.folder && !isSystemFile(entry.path))
  if (!content.length) fail(NO_MAIN)
  const prefix = content[0].path.split('/')[0] + '/'
  const flatten = content.every(entry => entry.path.startsWith(prefix))
  const files = new Map()
  for (const entry of entries) {
    const data = await unpack(entry)
    if (entry.folder || isSystemFile(entry.path)) continue
    files.set(flatten ? entry.path.slice(prefix.length) : entry.path, data)
  }
  const main = findMain(files)
  const source = decodeSource(files.get(main))
  files.delete(main)
  return { main, source, assets: files, name }
}

export function sourceDownload({ source, main = 'main.tex', assets, name }) {
  const basename = downloadedName(name || main.replace(/\.tex$/i, ''))
  if (!assets?.size) {
    return { blob: new Blob([source], { type: 'application/x-tex' }), filename: basename + '.tex' }
  }

  const addPath = checkPaths()
  if (!/\.tex$/i.test(main) || main.includes('/')) fail(NO_MAIN)
  addPath(main, false)
  const files = Object.create(null)
  files[main] = ENCODE.encode(source)
  for (const [path, bytes] of assets) {
    addPath(path, false)
    files[path] = bytes
  }
  const archive = zipSync(files)
  return { blob: new Blob([archive], { type: 'application/zip' }), filename: basename + '.zip' }
}
