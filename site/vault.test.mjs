import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { handleVault } from './functions/vault-store.js'
import { onRequest } from './functions/api/vault.js'
import { createKey, loadKey, seal, unseal } from './writer/vault-crypto.js'

const host = 'https://example.org'
const owner = crypto.randomUUID()
const other = crypto.randomUUID()
const max = 16 * 1024 * 1024 + 32
const sample = new Uint8Array(50)
sample.set(new TextEncoder().encode('PHB1'))
const member = id => ({ id, emailVerified: true, cohort: 'live' })
const until = Math.floor(Date.now() / 1000) + 86400

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const name of ['accounts', 'vault', 'vault']) {
    db.exec(readFileSync(new URL('./analytics/' + name + '.sql', import.meta.url), 'utf8'))
  }
  for (const id of [owner, other]) {
    db.prepare("INSERT INTO account_users(id,cohort,email,salt,verifier) VALUES (?,'live',?,?,?)")
      .run(id, id + '@example.org', 'a'.repeat(32), 'b'.repeat(64))
  }
  const objects = new Map()
  const env = {
    SITE_ORIGIN: host, VAULT_ENABLED: '1',
    LIST: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return { bind: (...args) => ({
          first: () => stmt.get(...args) ?? null,
          all: () => ({ results: stmt.all(...args) })
        }) }
      },
      batch(statements) {
        db.exec('BEGIN')
        try {
          const result = statements.map(s => s.all())
          db.exec('COMMIT')
          return result
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      }
    },
    VAULT: {
      async put(name, data, options) {
        assert.equal(options.sha256, createHash('sha256').update(data).digest('hex'))
        objects.set(name, data.slice())
        return { size: data.length }
      },
      async get(name) {
        const bytes = objects.get(name)
        return bytes ? { size: bytes.length, arrayBuffer: () => bytes.slice().buffer } : null
      },
      async delete(keys) {
        for (const key of keys) objects.delete(key)
      }
    }
  }
  const auth = { member: async () => member(owner), access: async () => ({ active: true, until }) }
  async function call(method = 'GET', { id, body = sample, expected = 'none', headers, as = owner } = {}) {
    const h = new Headers({ 'X-PaperHarbor-Owner': as })
    if (method !== 'GET') h.set('Origin', host)
    if (method === 'POST') {
      h.set('If-Match', expected)
      h.set('Content-Type', 'application/octet-stream')
      h.set('Content-Length', body.length)
    }
    for (const [k, v] of Object.entries(headers ?? {})) v === null ? h.delete(k) : h.set(k, v)
    const request = new Request(host + '/api/vault' + (id ? '?id=' + id : ''), {
      method, headers: h, body: method === 'POST' ? body : undefined
    })
    const res = await handleVault({ request, env }, auth)
    assert.match(res.headers.get('Cache-Control'), /no-store/)
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null)
    if (res.headers.get('Content-Type') === 'application/octet-stream') return res
    const data = await res.json()
    assert.equal(data.ok, res.ok)
    return { status: res.status, ...data }
  }
  return { env, auth, call, db, objects }
}

function liveSession(t) {
  const { db, env } = setup(t)
  env.VAULT_MODE = 'invite'
  const cookie = 'a'.repeat(64)
  const hash = createHash('sha256').update(cookie).digest('hex')
  db.prepare('INSERT INTO account_sessions VALUES (?,?,?)').run(hash,owner,until)
  function run(method='GET', options={}) {
    const url = new URL('/api/vault'+(options.search||''),options.host||env.SITE_ORIGIN)
    const headers = { 'X-PaperHarbor-Owner':owner, Cookie:'__Host-ph-live='+cookie,
      Origin:url.origin, 'If-Match':'none', 'Content-Type':'application/octet-stream', ...options.headers }
    const request = new Request(url,{method,headers,body:method==='POST'?sample:undefined})
    return onRequest({request,env})
  }
  return { db, env, run, cookie }
}

test('Real route requires a verified account and checks a server-side Solo grant, including expiration', async t => {
  const {db,run} = liveSession(t)
  assert.equal((await run()).status,403)
  db.prepare('INSERT INTO account_security(user_id,verified_at) VALUES (?,unixepoch())').run(owner)
  assert.equal((await (await run()).json()).active,false)
  assert.equal((await run('POST',{search:'?plan=solo',headers:{'X-Plan':'solo'}})).status,403)
  db.prepare('INSERT INTO solo_access VALUES (?,?)').run(other,until)
  assert.equal((await run('POST')).status,403)
  db.prepare('INSERT INTO solo_access VALUES (?,?)').run(owner,until)
  const response = await run('POST')
  assert.equal(response.status,201)
  const {id} = await response.json()
  db.prepare('UPDATE solo_access SET expires_at=unixepoch() WHERE user_id=?').run(owner)
  assert.equal((await run('POST')).status,403)
  const list = await (await run()).json()
  assert.equal(list.active,false)
  assert.equal(list.snapshots.length,1)
  assert.equal((await run('GET',{search:'?id='+id})).status,200)
  assert.equal((await run('DELETE',{search:'?id='+id})).status,200)
  db.exec('UPDATE account_sessions SET expires_at=unixepoch()')
  assert.equal((await run()).status,401)
})

test('Vault rejects other hosts, stale modes and mismatched test cookies, including on previews', async t => {
  const {db,env,run,cookie} = liveSession(t)
  db.prepare('INSERT INTO account_security(user_id,verified_at) VALUES (?,unixepoch())').run(owner)
  assert.equal((await run('GET',{host:'https://preview.example.org'})).status,401)
  assert.equal((await run('GET',{search:'?qa=1'})).status,401)
  env.VAULT_MODE='unknown'
  assert.equal((await run()).status,401)
  env.VAULT_MODE='test'
  db.exec("UPDATE account_users SET cohort='test'")
  const opts={search:'?qa=1',headers:{Cookie:'__Host-ph-test='+cookie}}
  assert.equal((await run('GET',opts)).status,401)
  env.SITE_ORIGIN='https://localhost:8796'
  assert.equal((await run('GET',opts)).status,200)
  assert.equal((await run('GET',{search:'?qa=1'})).status,401)
  assert.equal((await run('GET',{headers:opts.headers})).status,401)
})

test('Vault is opt-in and fails closed without its bindings, same origin, verified session and matching owner', async t => {
  const { env, call, auth } = setup(t)
  for (const key of ['SITE_ORIGIN', 'VAULT_ENABLED', 'LIST', 'VAULT']) {
    const value = env[key]
    delete env[key]
    assert.equal((await call()).status, 503)
    env[key] = value
  }
  for (const method of ['GET', 'POST', 'DELETE']) {
    for (const headers of [{ Origin: 'https://evil.example' }, { 'Sec-Fetch-Site': 'same-site' },
      { 'X-PaperHarbor-Owner': null }, { 'X-PaperHarbor-Owner': other }]) {
      assert.equal((await call(method, { headers })).status, 403)
    }
    if (method !== 'GET') assert.equal((await call(method, { headers: { Origin: null } })).status, 403)
  }
  assert.equal((await call('PUT')).status, 405)
  auth.member = async () => null
  assert.equal((await call()).status, 401)
  auth.member = async () => ({ ...member(owner), emailVerified: false })
  assert.equal((await call()).error, 'unverified')
})

test('Real PHB1 round trip, private metadata, cross-user isolation and export/delete after expiry', async t => {
  const { auth, call, objects } = setup(t)
  const key = await loadKey(await createKey())
  const body = new Uint8Array(await (await seal(new Blob(['private manuscript']), key, owner)).arrayBuffer())
  const { status, id } = await call('POST', { body })
  assert.equal(status, 201)
  assert.deepEqual([...objects.values()], [body])
  auth.member = async () => member(other)
  assert.deepEqual((await call('GET', { as: other })).snapshots, [])
  for (const method of ['GET', 'DELETE']) assert.equal((await call(method, { id, as: other })).status, 404)
  auth.member = async () => member(owner)
  auth.access = async () => ({ active: true, until: 1 })
  const list = await call()
  assert.equal(list.active, false)
  assert.equal(list.until, 1)
  assert.deepEqual(list.snapshots, [{ id, created: list.snapshots[0].created, bytes: body.length }])
  assert.ok(Number.isInteger(list.snapshots[0].created))
  assert.equal((await call('POST', { expected: id })).error, 'inactive')
  auth.access = async () => ({ active: false, until })
  assert.equal((await call('POST', { expected: id })).error, 'inactive')
  const backup = await (await call('GET', { id })).blob()
  assert.equal(await (await unseal(backup, key, owner)).text(), 'private manuscript')
  assert.equal((await call('DELETE', { id })).status, 200)
  assert.equal(objects.size, 0)
  assert.equal((await call('GET', { id })).status, 404)
})

test('Reject bad types, bad framing, unknown preconditions and oversized chunked data, including the last byte', async t => {
  const { call, objects } = setup(t)
  assert.equal((await call('POST', { headers: { 'If-Match': null } })).status, 409)
  assert.equal((await call('POST', { headers: { 'Content-Type': 'text/plain' } })).status, 415)
  assert.equal((await call('POST', { headers: { 'Content-Encoding': 'gzip' } })).status, 415)
  assert.equal((await call('POST', { body: new Uint8Array(64) })).status, 400)
  assert.equal((await call('POST', { body: sample.slice(0, 31) })).status, 400)
  assert.equal((await call('POST', { headers: { 'Content-Length': max + 1 } })).status, 413)
  const body = new Uint8Array(max + 1)
  body.set(sample)
  assert.equal((await call('POST', { body, headers: { 'Content-Length': null } })).status, 413)
  assert.equal(objects.size, 0)
  const empty = await seal(new Blob([]), await loadKey(await createKey()), owner)
  const head = await call('POST', { body: new Uint8Array(await empty.arrayBuffer()) })
  assert.equal(head.status, 201)
  assert.equal((await call('POST', { body: body.subarray(0, max), expected: head.id })).status, 201)
})

test('Two puts with the same base cannot both publish, and the losing object is removed', async t => {
  const { call, env, objects } = setup(t)
  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const put = env.VAULT.put
  env.VAULT.put = async (...args) => {
    env.VAULT.put = put
    entered.resolve()
    await resume.promise
    return put(...args)
  }
  const pending = call('POST')
  await entered.promise
  assert.deepEqual((await call()).snapshots, [])
  const winner = await call('POST')
  resume.resolve()
  assert.equal(winner.status, 201)
  assert.equal((await pending).status, 409)
  assert.equal((await call('POST')).status, 409)
  assert.deepEqual((await call()).snapshots.map(s => s.id), [winner.id])
  assert.equal(objects.size, 1)
})

test('Keep five newest versions, independently throttle each account and reset expired slots', async t => {
  const { call, auth, objects, db } = setup(t)
  const ids = []
  for (let i = 0; i < 12; i++) {
    const res = await call('POST', { expected: ids[0] })
    assert.equal(res.status, 201)
    ids.unshift(res.id)
  }
  assert.equal((await call('POST', { expected: ids[0] })).status, 429)
  assert.deepEqual((await call()).snapshots.map(s => s.id), ids.slice(0, 5))
  assert.equal(objects.size, 5)
  assert.equal((await call('GET', { id: ids[5] })).status, 404)
  auth.member = async () => member(other)
  assert.equal((await call('POST', { as: other })).status, 201)
  auth.member = async () => member(owner)
  db.exec('UPDATE vault_writes SET expires=0')
  assert.equal((await call('POST', { expected: ids[0] })).status, 201)
  assert.equal(objects.size, 6)
})

test('Revalidate session and entitlement after a slow R2 put', async t => {
  const { call, auth, env, objects } = setup(t)
  const put = env.VAULT.put
  env.VAULT.put = async (...args) => {
    auth.access = async () => ({ active: false, until: 0 })
    return put(...args)
  }
  assert.equal((await call('POST')).status, 403)
  assert.equal(objects.size, 0)
  auth.access = async () => ({ active: true, until })
  env.VAULT.put = async (...args) => {
    auth.member = async () => null
    return put(...args)
  }
  assert.equal((await call('POST')).status, 401)
  assert.equal(objects.size, 0)
})

test('Same-length corruption, truncation and missing objects never yield a successful download', async t => {
  const { call, objects } = setup(t)
  const { id } = await call('POST')
  const [[key, bytes]] = objects
  bytes[20] ^= 1
  assert.equal((await call('GET', { id })).error, 'corrupt')
  objects.set(key, bytes.slice(0, 33))
  assert.equal((await call('GET', { id })).error, 'corrupt')
  objects.clear()
  assert.equal((await call('GET', { id })).error, 'corrupt')
})

test('An ambiguous R2 timeout leaves the old head intact and its orphan is collectible after the grace period', async t => {
  const { call, env, objects, db } = setup(t)
  const { id } = await call('POST')
  const put = env.VAULT.put
  env.VAULT.put = async (...args) => {
    await put(...args)
    throw new Error('private R2 timeout details')
  }
  assert.deepEqual(await call('POST', { expected: id }), { status: 503, ok: false, error: 'unavailable' })
  assert.deepEqual((await call()).snapshots.map(s => s.id), [id])
  assert.equal(objects.size, 2)
  db.exec("UPDATE vault_snapshots SET created=0 WHERE state='pending'")
  assert.deepEqual((await call()).snapshots.map(s => s.id), [id])
  assert.equal(objects.size, 1)
  assert.equal((await call('GET', { id })).status, 200)
})

test('D1 response lost after commit never causes deletion of a published object', async t => {
  const { call, env, objects } = setup(t)
  const batch = env.LIST.batch
  env.LIST.batch = statements => {
    batch(statements)
    throw new Error('commit receipt timed out')
  }
  assert.equal((await call('POST')).status, 503)
  env.LIST.batch = batch
  const [row] = (await call()).snapshots
  assert.equal((await call('GET', { id: row.id })).status, 200)
  assert.equal(objects.size, 1)
})

test('R2 deletion failure leaves a hidden tombstone and retryable cleanup', async t => {
  const { call, env, objects, db } = setup(t)
  const { id } = await call('POST')
  const remove = env.VAULT.delete
  env.VAULT.delete = async () => { throw new Error('timeout') }
  assert.equal((await call('DELETE', { id })).status, 503)
  assert.equal((await call('GET', { id })).status, 404)
  assert.deepEqual((await call()).snapshots, [])
  assert.equal(objects.size, 1)
  env.VAULT.delete = remove
  assert.deepEqual((await call()).snapshots, [])
  assert.equal(objects.size, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM vault_snapshots').get().n, 0)
})

test('Deleting the head while another tab uploads prevents publishing against a stale base', async t => {
  const { call, env, objects } = setup(t)
  const { id } = await call('POST')
  const put = env.VAULT.put
  env.VAULT.put = async (...args) => {
    assert.equal((await call('DELETE', { id })).status, 200)
    return put(...args)
  }
  assert.equal((await call('POST', { expected: id })).status, 409)
  assert.deepEqual((await call()).snapshots, [])
  assert.equal(objects.size, 0)
})

test('Failure while retiring version six rolls back publication and preserves all five earlier backups', async t => {
  const { call, db, objects } = setup(t)
  const ids = []
  for (let i = 0; i < 5; i++) ids.unshift((await call('POST', { expected: ids[0] })).id)
  db.exec(`CREATE TRIGGER fail_pruning BEFORE UPDATE OF state ON vault_snapshots
    WHEN NEW.state='trash' BEGIN SELECT RAISE(ABORT,'retention failed'); END;`)
  assert.equal((await call('POST', { expected: ids[0] })).status, 503)
  db.exec("DROP TRIGGER fail_pruning; UPDATE vault_snapshots SET created=0 WHERE state='pending'")
  assert.deepEqual((await call()).snapshots.map(s => s.id), ids)
  assert.equal(objects.size, 5)
  for (const id of ids) assert.equal((await call('GET', { id })).status, 200)
})
