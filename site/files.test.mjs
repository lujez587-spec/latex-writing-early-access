import assert from 'node:assert/strict'
import test from 'node:test'
import { Zip, ZipDeflate, zipSync } from 'fflate'
import { importPaper, sourceDownload } from './writer/files.js'

const encode = new TextEncoder()
const source = '\ufeff% résumé\r\n\\documentclass{article}\r\n\\begin{document}\r\n\\input{sections/intro}\r\n\\end{document}\r\n'
const image = new Uint8Array([0, 137, 80, 78, 71, 255])
const file = (data, name = 'project.zip') => new File([data], name)
const archive = (entries, options) => zipSync(Object.fromEntries(
  Object.entries(entries).map(([path, value]) => [path, typeof value === 'string' ? encode.encode(value) : value]),
), options)
const open = (entries, options) => importPaper(file(archive(entries, options)))

function viewFor(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function centralStart(view) {
  return view.getUint32(view.byteLength - 6, true)
}

test('opens and exports a UTF-8 .tex without changing BOM, CRLF, or source', async () => {
  const paper = await importPaper(file(source, 'Résumé.TeX'))
  assert.equal(paper.main, 'Résumé.TeX')
  assert.equal(paper.source, source)
  assert.equal(paper.name, 'Résumé')
  assert.deepEqual(paper.assets, new Map())

  const out = sourceDownload(paper)
  assert.equal(out.filename, 'Résumé.tex')
  assert.deepEqual(new Uint8Array(await out.blob.arrayBuffer()), encode.encode(source))
})

test('opens a nested project and exports the edited source with all project assets', async () => {
  const paper = await open({
    'paper/': new Uint8Array(),
    'paper/report.tex': source,
    'paper/preamble.tex': '% \\begin{document}\n% \\documentclass{article}',
    'paper/sections/intro.tex': '\\section{Introduction}\nHello',
    'paper/figures/plot.png': image,
    '__MACOSX/._paper': image,
    'paper/.DS_Store': image,
  })
  assert.equal(paper.main, 'report.tex')
  assert.equal(paper.source, source)
  assert.equal(paper.name, 'project')
  assert.deepEqual([...paper.assets.keys()], ['preamble.tex', 'sections/intro.tex', 'figures/plot.png'])
  assert.deepEqual(paper.assets.get('figures/plot.png'), image)

  paper.source = paper.source.replace('résumé', 'draft')
  const out = sourceDownload(paper)
  assert.equal(out.filename, 'project.zip')
  const reopened = await importPaper(file(out.blob, out.filename))
  assert.equal(reopened.main, paper.main)
  assert.equal(reopened.source, paper.source)
  assert.deepEqual(reopened.assets, paper.assets)
})

test('supports stored entries, data descriptors, and an unambiguous class declaration', async () => {
  const stored = await open({
    'standalone.tex': '\\documentclass{article}',
    'snippet.tex': '% \\documentclass{book}\nText',
  }, { level: 0 })
  assert.equal(stored.main, 'standalone.tex')

  const chunks = []
  const zip = new Zip((error, data) => {
    assert.ifError(error)
    chunks.push(data)
  })
  const entry = new ZipDeflate('main.tex')
  zip.add(entry)
  entry.push(encode.encode(source), true)
  zip.end()
  const streamed = await importPaper(new File(chunks, 'streamed.zip'))
  assert.equal(streamed.main, 'main.tex')
  assert.equal(streamed.source, source)
  const archive = new Uint8Array(await new Blob(chunks).arrayBuffer())
  const header = new DataView(archive.buffer)
  const directory = header.getUint32(archive.length - 6, true)
  header.setUint16(directory + 8, 8, true)
  assert.equal((await importPaper(file(archive, 'standard.zip'))).source, source)
  header.setUint16(directory + 8, 0, true)
  archive[directory - 1] ^= 1
  await assert.rejects(importPaper(file(archive, 'corrupt-descriptor.zip')), /damaged/)
})

test('reports an ambiguous project or one without a top-level .tex', async () => {
  await assert.rejects(open({ 'main.tex': source, 'paper.tex': source }), /several possible main/)
  await assert.rejects(open({ 'one.tex': 'first', 'two.tex': 'second' }), /several possible main/)
  await assert.rejects(open({ 'one/main.tex': source, 'two/chart.png': image }), /top of the ZIP/)
  await assert.rejects(open({ 'only.txt': 'Text' }), /main .tex file/)
})

test('rejects unsafe names and case, normalization, or file/directory collisions', async () => {
  for (const unsafe of ['../outside.tex', '/root.tex', 'C:/root.tex', 'a\\b.tex',
    'sections//a.tex', 'sections/./snippet.tex', 'nested/constructor/main.tex',
    'nested/__proto__/main.tex', 'folder/trailing./content.tex', 'AUX.txt', 'a/\0.tex']) {
    await assert.rejects(open({ 'main.tex': source, [unsafe]: image }), /unsafe or conflicting path/)
  }
  await assert.rejects(open({ 'main.tex': source, 'MAIN.TeX': image }), /unsafe or conflicting path/)
  await assert.rejects(open({ 'main.tex': source, 'chapter': image, 'chapter/child.tex': image }), /unsafe or conflicting path/)
  await assert.rejects(open({ 'main.tex': source, 'Café.tex': image, 'Cafe\u0301.tex': image }), /unsafe or conflicting path/)
  await assert.rejects(open({ 'main.tex': source, 'Images/figure.png': image, 'images/other.png': image }), /unsafe or conflicting path/)
  assert.throws(() => sourceDownload({ source, assets: new Map([['../outside.tex', image]]) }), /unsafe or conflicting path/)
})

test('rejects encrypted, unsupported, aliased, corrupt and overlapping ZIP records', async () => {
  function zipWithChange(change, pattern) {
    const bytes = archive({ 'main.tex': source, 'other.txt': 'other' }, { level: 0 })
    const view = viewFor(bytes)
    change(bytes, view, centralStart(view))
    return assert.rejects(importPaper(file(bytes)), pattern)
  }
  await zipWithChange((_, view, central) => view.setUint16(central + 8, 1, true), /no password/)
  await zipWithChange((_, view, central) => view.setUint16(central + 10, 99, true), /standard ZIP/)
  await zipWithChange((_, view, central) => view.setUint16(central + 40, 0xa000, true), /unsafe or conflicting path/)
  await zipWithChange((bytes) => { bytes[30] ^= 1 }, /appears damaged/)
  await zipWithChange((bytes) => { bytes[30 + 'main.tex'.length] ^= 1 }, /appears damaged/)
  await zipWithChange((_, view, central) => {
    view.setUint32(central + 46 + 'main.tex'.length + 42, 0, true)
  }, /appears damaged/)
  await assert.rejects(importPaper(file(image)), /appears damaged/)
})

test('enforces upload, source, expanded-size, and entry limits', async () => {
  await assert.rejects(importPaper(file(new Uint8Array(1024 * 1024 + 1), 'large.tex')), /1 MiB/)
  await assert.rejects(importPaper(file(new Uint8Array(8 * 1024 * 1024 + 1))), /8 MiB/)
  await assert.rejects(open({
    'main.tex': source,
    'inflated.txt': new Uint8Array(12 * 1024 * 1024),
  }), /12 MiB/)
  const many = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [i + '.txt', new Uint8Array()]))
  await assert.rejects(open({ 'main.tex': source, ...many }), /128 entries/)
  await assert.rejects(importPaper(file(new Uint8Array([0xc3]), 'invalid.tex')), /UTF-8/)
  await assert.rejects(importPaper(file(image, 'photo.png')), /Choose a .tex/)
  await assert.rejects(importPaper({ name: 'unreadable.tex', size: 12, arrayBuffer: async () => {
    throw new Error('could not read')
  } }), /Choose it again and retry/)
})

test('aborts decompression if the real output exceeds forged declared lengths', async () => {
  const bytes = archive({ 'main.tex': new Uint8Array(2 * 1024 * 1024) })
  const view = viewFor(bytes)
  view.setUint32(22, 32, true)
  view.setUint32(centralStart(view) + 24, 32, true)
  await assert.rejects(importPaper(file(bytes)), /appears damaged/)
})

test('rejects unread bytes inside the claimed compressed payload', async () => {
  for (const text of [source, '']) {
    const original = archive({ 'main.tex': text })
    const originalView = viewFor(original)
    const central = centralStart(originalView)
    const packedSize = originalView.getUint32(18, true)
    const bytes = new Uint8Array(original.length + 1)
    bytes.set(original.subarray(0, central))
    bytes.set(original.subarray(central), central + 1)
    const view = viewFor(bytes)
    view.setUint32(18, packedSize + 1, true)
    view.setUint32(central + 1 + 20, packedSize + 1, true)
    view.setUint32(bytes.length - 6, central + 1, true)
    await assert.rejects(importPaper(file(bytes)), /appears damaged/)
  }
})
