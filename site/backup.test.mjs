import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { makeBackup, readBackup } from './writer/backup.js'

const paper = {
  name: 'Résultats 🌊', main: '论文.tex', source: '\ufeff% 测试\r\n\\input{body}\r\n',
  assets: new Map([['body.tex', new TextEncoder().encode('résumé')], ['图/plot.png', Uint8Array.of(0, 255, 8)]]),
}
const backup = (...papers) => makeBackup(visit => papers.forEach(visit))

test('library round-trip preserves main file, empty drafts, Unicode, BOM, CRLF and binary assets', async () => {
  const empty = { name: 'Blank', main: 'main.tex', source: '', assets: new Map() }
  const { blob, filename, count } = await backup({ ...paper, owner: 'secret-owner', id: 'local-id', password: 'secret-pass' }, empty)
  assert.match(filename, /\.paperharbor$/)
  assert.equal(count, 2)
  assert.doesNotMatch(await blob.text(), /secret-owner|local-id|secret-pass/)
  assert.deepEqual(await readBackup(new File([blob], filename)), [paper, empty])
})

test('no empty exports, oversize manuscripts, unsafe paths or ambiguous files', async () => {
  await assert.rejects(backup(), /no saved papers/i)
  await assert.rejects(backup({ ...paper, source: 'a'.repeat(4 * 1024 * 1024 + 1) }), /4 MiB/)
  await assert.rejects(backup({ ...paper, main: '../test.tex' }))
  await assert.rejects(backup({ ...paper, assets: new Map([['论文.TeX', new Uint8Array()]]) }))
  await assert.rejects(backup(...Array(501).fill(paper)), /500 papers/)
})

test('rejects damaged, truncated and extended files, and unsafe manifests even with a valid checksum', async () => {
  const { blob } = await backup(paper)
  await assert.rejects(readBackup(new Blob(['{}'])), /invalid/)
  await assert.rejects(readBackup(blob.slice(0, -1)), /invalid/)
  await assert.rejects(readBackup(new Blob([blob, 'X'])), /invalid/)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  bytes[bytes.length - 1] ^= 1
  await assert.rejects(readBackup(new Blob([bytes])), /invalid/)
  const payload = new Uint8Array(await blob.arrayBuffer())
  const pos = Buffer.from(payload).indexOf('body.tex')
  assert.ok(pos > 0)
  payload.set(new TextEncoder().encode('../a.tex'), pos)
  const start = 'PaperHarbor/1\n'.length + 8
  payload.set(new Uint8Array(await crypto.subtle.digest('SHA-256', payload.slice(start + 32))), start)
  await assert.rejects(readBackup(new Blob([payload])), /invalid/)
})

// Optional real IndexedDB run in an ephemeral browser profile, with no app
// server, deployment, or existing user data. Supply a puppeteer-core module path
// and Chrome executable through PAPERHARBOR_PUPPETEER and PAPERHARBOR_CHROME.
const { PAPERHARBOR_PUPPETEER, PAPERHARBOR_CHROME } = process.env
test('browser migration, recovery, atomic writes, account isolation and repeated restore', {
  skip: !(PAPERHARBOR_PUPPETEER && PAPERHARBOR_CHROME),
}, async t => {
  const puppeteer = createRequire(import.meta.url)(PAPERHARBOR_PUPPETEER)
  const bundle = await build({
    stdin: {
      contents: "export * from './writer/store.js';export * from './writer/backup.js'",
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true, write: false, format: 'iife', globalName: 'storage',
  })
  const server = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Storage test</title>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const browser = await puppeteer.launch({ executablePath: PAPERHARBOR_CHROME, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:' + server.address().port)
  const attach = () => page.addScriptTag({ content: bundle.outputFiles[0].text })
  await attach()
  await page.evaluate(async () => {
    const { listPapers, readPaper, writePaper, listVersions } = window.storage
    const ok = (v, msg) => { if (!v) throw Error(msg) }
    const dbName = 'paperharbor-writer'
    const open = indexedDB.open(dbName, 1)
    open.onupgradeneeded = () => {
      const drafts = open.result.createObjectStore('drafts', { keyPath: 'id' })
      drafts.createIndex('byOwner', 'owner')
      drafts.add({ owner: 'owner-A', id: 'old', name: 'Research', main: 'article.tex', source: 'Original', updated: 42, version: 2 })
      open.result.createObjectStore('files').add(new Map([['dir/pic.png', Uint8Array.of(1, 255, 3)]]), 'old')
    }
    const wait = r => new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const old = await wait(open)
    ok(await listPapers('owner-A').then(() => false, e => /older PaperHarbor tabs/.test(e.message)), 'blocked upgrade')
    old.close()
    const ready = await wait(indexedDB.open(dbName, 2))
    ready.close()
    const draft = await readPaper('owner-A', 'old')
    ok(draft.version === 2 && draft.source === 'Original' && draft.assets.get('dir/pic.png')[1] === 255, 'v1 data')
    ok(!await readPaper('owner-B', 'old'), 'owner lookup')
    ok(await listPapers(undefined).then(() => false, () => true), 'missing owner')
    const stale = { ...draft }
    async function save(source) {
      const result = await writePaper({ ...draft, source })
      draft.source = source
      draft.version = result.version
    }
    await save('Expanded research paper')
    await save('Expanded research paper!')
    const before = await listVersions('owner-A', 'old')
    ok(before[0].source === 'Expanded research paper' && before[1].source === 'Original', 'reverse edit and checkpoint')
    await save('Expanded research paper')
    await save('Expanded research pape')
    await save('Expanded research paper?')
    ok((await listVersions('owner-A', 'old')).some(p => p.source === 'Expanded research paper!'), 'short deletion')
    await save('')
    await save('N')
    ok(await writePaper({ ...draft, source: '', bad: () => {} }).then(() => false, () => true), 'failed write')
    ok((await readPaper('owner-A', 'old')).source === 'N', 'draft rollback')
    ok((await listVersions('owner-A', 'old'))[0].source === '', 'history rollback')
    const fork = await writePaper({ ...stale, source: 'Conflicting edit' })
    ok(fork.fork && fork.id !== 'old' && (await readPaper('owner-A', fork.id)).source === 'Conflicting edit', 'conflict fork')
    const other = await writePaper({ ...stale, owner: 'owner-B', source: 'Private' })
    ok(other.fork && !(await listVersions('owner-B', 'old')).length, 'isolation')
    for (let i = 0; i < 40; i++) {
      const p = await readPaper('owner-B', other.id)
      await writePaper({ ...p, source: (i % 2 ? 'x' : 'y').repeat(100) + i })
    }
    ok((await listVersions('owner-B', other.id)).length <= 20, 'bounded history')
  })
  await page.reload()
  await attach()
  const result = await page.evaluate(async () => {
    const { exportLibrary, restoreLibrary, readPaper, writePaper, listPapers, listVersions } = window.storage
    const [latest, checkpoint] = await listVersions('owner-A', 'old')
    if (latest.source !== '' || checkpoint.source !== 'Expanded research paper?') throw Error('history after reload')
    const { blob, count } = await exportLibrary('owner-A')
    if (count !== 2 || (await blob.text()).includes('Private')) throw Error('account export')
    if ((await restoreLibrary('owner-A', blob)).count !== 0) throw Error('duplicate original')
    const del = indexedDB.deleteDatabase('paperharbor-writer')
    await new Promise((resolve, reject) => {
      del.onsuccess = resolve
      del.onblocked = del.onerror = () => reject(Error('connection not released'))
    })
    const expectEmpty = async file => {
      let failed = false
      try { await restoreLibrary('owner-A', file) } catch { failed = true }
      if (!failed || (await listPapers('owner-A')).length) throw Error('partial import')
    }
    await expectEmpty(blob.slice(0, -1))
    // A duplicate key on the second insert must also undo the first one.
    Object.defineProperty(crypto, 'randomUUID', { value: () => 'duplicate', configurable: true })
    try { await expectEmpty(blob) } finally { delete crypto.randomUUID }
    const restores = await Promise.all([restoreLibrary('owner-A', blob), restoreLibrary('owner-A', blob)])
    const ids = restores.flatMap(r => r.ids)
    const copies = await Promise.all(ids.map(id => readPaper('owner-A', id)))
    const fork = copies[0]
    await writePaper({ ...fork, source: 'Edited locally' })
    await writePaper({ ...fork, id: crypto.randomUUID(), version: 0, assets: new Map([['dir/pic.png', Uint8Array.of(10)]]) })
    const { addMissingPapers, readBackup } = window.storage
    const before = (await listPapers('owner-A')).length
    const diff = await addMissingPapers('owner-A', await readBackup(blob), {checkOnly:true})
    if (diff.count !== 1 || (await listPapers('owner-A')).length !== before) throw Error('unsafe backup comparison')
    const restored = await restoreLibrary('owner-A', blob)
    if (restored.count !== 1 || (await readPaper('owner-A', fork.id)).source !== 'Edited locally') {
      throw Error('must preserve local edits and distinguish different attachments')
    }
    if ((await restoreLibrary('owner-A', blob)).count !== 0) throw Error('reimport created extra copies')
    return {
      counts: restores.map(r => r.count).sort(),
      fresh: !ids.includes('old'), other: (await listPapers('owner-B')).length,
      bodies: copies.map(p => p.source).sort(),
      files: copies.map(p => [p.main, ...p.assets.get('dir/pic.png')]),
    }
  })
  assert.deepEqual(result, {
    counts: [0, 2], fresh: true, other: 0, bodies: ['Conflicting edit', 'N'],
    files: [['article.tex', 1, 255, 3], ['article.tex', 1, 255, 3]],
  })
})
