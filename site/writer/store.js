// Separate per account on this browser. No project API and no manuscript in a URL.
const BLOCKED = 'Close older PaperHarbor tabs, then retry to finish updating local storage.'
let database, editingSession
function open() {
  if (database) return database
  const request = indexedDB.open('paperharbor-writer', 2)
  const pending = new Promise((resolve, reject) => {
    const forget = () => { if (database === pending) database = undefined }
    let blocked = false
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result
      if (oldVersion < 1) {
        db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('byOwner', 'owner')
        db.createObjectStore('files')
      }
      if (oldVersion < 2) db.createObjectStore('versions')
    }
    request.onblocked = () => {
      // v1 tabs have no versionchange handler. Do not queue more opens behind this
      // one or mark any save as successful while the upgrade is waiting.
      blocked = true
      reject(new Error(BLOCKED))
    }
    request.onerror = () => { forget(); reject(request.error) }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); forget() }
      db.onclose = forget
      if (blocked) { db.close(); forget() }
      else resolve(db)
    }
  })
  return database = pending
}

function checkOwner(owner) {
  if (typeof owner !== 'string' || !owner) throw new Error('Log in to access your papers.')
}

// Every continuation here runs synchronously inside an IDB event. This matters
// for Safari and prevents a thrown clone/validation error committing half a save.
async function run(owner, stores, mode, start) {
  checkOwner(owner)
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    let result, failure
    function invoke(fn, value) {
      try { fn(value) } catch (error) {
        failure = error
        tx.abort()
      }
    }
    function on(request, fn) {
      request.onsuccess = () => invoke(fn, request.result)
    }
    tx.onabort = () => reject(failure || tx.error || new Error('Could not access local storage.'))
    tx.oncomplete = () => resolve(result)
    invoke(start, { table: name => tx.objectStore(name), on, done: value => { result = value } })
  })
}

function publicRow({ _history, ...row }) { return row }

export function listPapers(owner) {
  return run(owner, ['drafts'], 'readonly', ({ table, on, done }) => {
    on(table('drafts').index('byOwner').getAll(owner), rows => {
      done(rows.map(publicRow).sort((a, b) => b.updated - a.updated))
    })
  })
}

export function readPaper(owner, id) {
  return run(owner, ['drafts', 'files'], 'readonly', ({ table, on, done }) => {
    on(table('drafts').get(id), row => {
      if (row?.owner !== owner) return done(null)
      on(table('files').get(id), assets => done({ ...publicRow(row), assets: assets || new Map() }))
    })
  })
}

// Store a small reverse edit for the immediate predecessor between checkpoints.
// Attaching this to the draft avoids writing a second full paper per keystroke.
function reverseEdit({ source, version, updated }, next) {
  let start = 0, end = source.length, after = next.length
  while (start < end && start < after && source[start] === next[start]) start++
  while (end > start && after > start && source[end - 1] === next[after - 1]) { end--; after-- }
  return { version, updated, start, after, text: source.slice(start, end) }
}

function recordHistory(versions, prev, source, now) {
  const { owner, id, version, updated } = prev
  const history = prev._history || { entries: [], last: 0 }
  if (prev.source === source) return history
  const edit = reverseEdit(prev, source)
  editingSession ??= crypto.randomUUID()
  // Keep the state before a run of backspaces, even for short deletions, and
  // always checkpoint the first edit after reopening in a new tab or session.
  const firstRemoval = edit.text.length && !history.removing
  history.removing = !!edit.text.length
  if (history.session === editingSession && !firstRemoval && now >= history.last &&
      now - history.last < 60000 && source.length && edit.text.length < 12 && now - updated < 60000) {
    history.undo = edit
    return history
  }
  delete history.undo
  history.last = now
  history.session = editingSession
  versions.add({ version, updated, source: prev.source }, [owner, id, version])
  history.entries.push([version, prev.source.length])
  let total = history.entries.reduce((sum, [, size]) => sum + size, 0)
  while (history.entries.length > 19 || (total > 4 * 1024 * 1024 && history.entries.length > 1)) {
    const [old, size] = history.entries.shift()
    versions.delete([owner, id, old])
    total -= size
  }
  return history
}

export function listVersions(owner, id) {
  return run(owner, ['drafts', 'versions'], 'readonly', ({ table, on, done }) => {
    on(table('drafts').get(id), row => {
      if (row?.owner !== owner) return done([])
      const range = IDBKeyRange.bound([owner, id, 0], [owner, id, Infinity])
      on(table('versions').getAll(range), rows => {
        const undo = row._history?.undo
        if (undo) {
          const { version, updated, start, after, text } = undo
          rows.push({ version, updated, source: row.source.slice(0, start) + text + row.source.slice(after) })
        }
        const seen = new Set([row.source])
        done(rows.reverse().filter(item => {
          if (seen.has(item.source)) return false
          seen.add(item.source)
          return true
        }))
      })
    })
  })
}

export function writePaper(paper) {
  const { assets = new Map(), id, owner, version = 0, _history, ...data } = paper
  return run(owner, ['drafts', 'files', 'versions'], 'readwrite', ({ table, on, done }) => {
    const drafts = table('drafts')
    on(drafts.get(id), prev => {
      // Concurrent tabs must not silently overwrite a newer draft.
      const fork = !!prev && (prev.version !== version || prev.owner !== owner)
      const nextId = fork ? crypto.randomUUID() : id
      const updated = Date.now()
      const result = { id: nextId, version: fork ? 1 : version + 1, fork }
      const row = { ...data, owner, id: nextId, version: result.version, updated }
      if (!prev || fork) {
        table('files').add(assets, nextId)
        drafts.add(row)
      } else {
        row._history = recordHistory(table('versions'), prev, row.source, updated)
        drafts.put(row)
      }
      done(result)
    })
  })
}

// Visit a consistent library snapshot one paper at a time. The visitor must
// finish synchronously. In particular, do not await Web Crypto inside IDB.
export function visitPapers(owner, visit) {
  return run(owner, ['drafts', 'files'], 'readonly', ({ table, on }) => {
    on(table('drafts').index('byOwner').openCursor(owner), cursor => {
      if (!cursor) return
      const row = cursor.value
      on(table('files').get(row.id), assets => {
        if (!(assets instanceof Map)) throw new Error('A paper’s local files are missing. Check the original project.')
        visit({ ...publicRow(row), assets })
        cursor.continue()
      })
    })
  })
}

function sameFiles(a, b) {
  if (a?.size !== b.size) return false
  for (const [path, bytes] of a) {
    const other = b.get(path)
    if (other?.length !== bytes.length || !bytes.every((byte, i) => byte === other[i])) return false
  }
  return true
}

// Check duplicates and insert in the same transaction, including when two
// browser tabs restore simultaneously. Preserve intentional identical copies
// in the original library by matching each existing paper at most once.
export function addMissingPapers(owner, papers, { checkOnly = false } = {}) {
  return run(owner, ['drafts', 'files'], checkOnly ? 'readonly' : 'readwrite', ({ table, on, done }) => {
    const drafts = table('drafts'), files = table('files')
    const missing = new Set(papers)
    on(drafts.index('byOwner').openCursor(owner), cursor => {
      if (!cursor) {
        if (checkOnly) return done({ count: missing.size })
        const ids = []
        const updated = Date.now()
        for (const { name, main, source, assets } of missing) {
          const id = crypto.randomUUID()
          drafts.add({ id, owner, name, main, source, version: 1, updated })
          files.add(assets, id)
          ids.push(id)
        }
        return done({ count: ids.length, ids })
      }
      const row = cursor.value
      const candidates = []
      for (const p of missing) {
        if (p.name === row.name && p.main === row.main && p.source === row.source) candidates.push(p)
      }
      if (!candidates.length) return cursor.continue()
      on(files.get(row.id), assets => {
        const match = candidates.find(p => sameFiles(assets, p.assets))
        if (match) missing.delete(match)
        cursor.continue()
      })
    })
  })
}
