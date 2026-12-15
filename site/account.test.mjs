import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createHash, pbkdf2Sync } from 'node:crypto'
import { onRequest } from './functions/api/account.js'
import { passwordProof } from './writer/proof.js'

const host = 'https://example.org'
const email = 'qa@example.com'
const password = 'example password 123'
const proof = 'b8f96d01d4ca8aaccece851b06d0032fa3ef8005b00cf281be1047c951cabbc8'
const register = { action: 'register', email, proof }
const login = { ...register, action: 'login' }
const logout = { action: 'logout' }
const schema = file => readFileSync(new URL('./analytics/' + file, import.meta.url), 'utf8')

// Real SQLite with the subset of D1's binding and transactional batch API used here.
function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(schema('waitlist.sql'))
  db.exec(schema('accounts.sql'))
  db.exec(schema('accounts.sql'))
  const LIST = {
    prepare(sql) {
      const stmt = db.prepare(sql)
      return { bind: (...args) => ({
        run: () => stmt.run(...args),
        first: () => stmt.get(...args) ?? null,
        query: () => ({ results: stmt.all(...args) })
      }) }
    },
    batch(statements) {
      db.exec('BEGIN')
      try {
        const result = statements.map(s => s.query())
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  }
  const env = { SITE_ORIGIN: host, LIST }
  async function call(data, { cookie, url = host, query = '', headers = {}, method, raw } = {}) {
    const body = raw ?? (data === null ? undefined : JSON.stringify(data))
    const h = new Headers({ 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' })
    if (body !== undefined) h.set('Origin', url)
    if (cookie) h.set('Cookie', cookie)
    for (const [key,value] of Object.entries(headers)) value === null ? h.delete(key) : h.set(key,value)
    const request = new Request(url + '/api/account' + query, {
      method: method ?? (body === undefined ? 'GET' : 'POST'), body, headers: h
    })
    const response = await onRequest({ request, env })
    assert.match(response.headers.get('Cache-Control'), /no-store/)
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null)
    const json = await response.json()
    assert.equal(json.ok, response.ok)
    const setCookie = response.headers.get('Set-Cookie')
    return { status: response.status, json, headers: response.headers, cookie: setCookie?.split(';')[0] }
  }
  return { db, env, call, count: table => db.prepare('SELECT count(*) n FROM ' + table).get().n }
}

test('Browser proof v1 agrees with independent PBKDF2, NFC and normalized email', async () => {
  assert.equal(await passwordProof(' QA@EXAMPLE.COM ', password), proof)
  const unicode = 'Änother pass phrase 🫐 '
  const expected = pbkdf2Sync(unicode, 'PaperHarbor:v1:' + email, 600000, 32, 'sha256').toString('hex')
  assert.equal(await passwordProof(email, unicode.normalize('NFD')), expected)
})

test('Registration issues a host-only session. D1 contains neither proof nor bearer token', async t => {
  const { db, call, count } = setup(t)
  assert.deepEqual((await call(null)).json, { ok: true, user: null })
  const result = await call({ ...register, email: ' QA@EXAMPLE.COM ' })
  assert.equal(result.status, 201)
  assert.deepEqual(Object.keys(result.json.user).sort(), ['email','id'])
  assert.equal(result.json.user.email, email)
  assert.match(result.json.user.id, /^[a-f0-9-]{36}$/)
  assert.match(result.cookie, /^__Host-ph-live=[a-f0-9]{64}$/)
  assert.match(result.headers.get('Set-Cookie'), /; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=604800$/)
  assert.deepEqual((await call(null, { cookie: result.cookie })).json, result.json)
  const row = db.prepare('SELECT * FROM account_users').get()
  assert.notEqual(row.verifier, proof)
  assert.equal(row.salt.length, 32)
  const token = result.cookie.split('=')[1]
  assert.equal(db.prepare('SELECT token_hash FROM account_sessions').get().token_hash,
    createHash('sha256').update(token).digest('hex'))
  const limits = JSON.stringify(db.prepare('SELECT * FROM account_limits').all())
  assert.ok(!limits.includes('192.0.2.1') && !limits.includes(email))
  assert.equal(count('requests'), 0)
})

test('A duplicate creates no session and preserves existing login. Wrong and unknown users match', async t => {
  const { call, count } = setup(t)
  const first = await call(register)
  const duplicate = await call({ ...register, proof: 'a'.repeat(64) }, { cookie: first.cookie })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.json.error, 'registration_unavailable')
  assert.equal(duplicate.cookie, undefined)
  assert.deepEqual((await call(null, { cookie: first.cookie })).json, first.json)
  const wrong = await call({ ...login, proof: 'a'.repeat(64) })
  const unknown = await call({ ...login, email: 'unknown@example.com' })
  assert.equal(unknown.status, 401)
  assert.equal(wrong.status, 401)
  assert.deepEqual(unknown.json, { ok: false, error: 'invalid_credentials' })
  assert.deepEqual(wrong.json, unknown.json)
  assert.equal(count('account_users'), 1)
  assert.equal(count('account_sessions'), 1)
})

test('Concurrent registrations produce exactly one account and one session', async t => {
  const { call, count } = setup(t)
  const replies = await Promise.all([call(register), call(register)])
  assert.deepEqual(replies.map(r => r.status).sort(), [201,409])
  assert.equal(count('account_users'), 1)
  assert.equal(count('account_sessions'), 1)
})

test('Login rotates the presenting cookie. Expiration, logout and deletion invalidate sessions', async t => {
  const { db, call, count } = setup(t)
  const first = await call(register)
  const second = await call(login, { cookie: first.cookie })
  assert.equal(second.status, 200)
  assert.deepEqual(second.json, first.json)
  assert.notEqual(first.cookie, second.cookie)
  assert.equal((await call(null, { cookie: first.cookie })).json.user, null)
  const out = await call(logout, { cookie: second.cookie })
  assert.equal(out.status, 200)
  assert.match(out.headers.get('Set-Cookie'), /Max-Age=0$/)
  assert.equal((await call(null, { cookie: second.cookie })).json.user, null)
  assert.equal((await call(logout)).status, 200)
  const third = await call(login)
  db.exec('UPDATE account_sessions SET expires_at=0')
  assert.equal((await call(null, { cookie: third.cookie })).json.user, null)
  await call(login)
  assert.equal(count('account_sessions'), 1)
  db.exec('DELETE FROM account_users')
  assert.equal(count('account_sessions'), 0)
})

test('QA uses its own identity, sessions and cookies. A preview never reads live users', async t => {
  const { call, db } = setup(t)
  const live = await call(register)
  const qa = await call({ ...register, test: true })
  assert.equal(qa.status, 201)
  assert.notEqual(qa.json.user.id, live.json.user.id)
  assert.equal(db.prepare('SELECT count(DISTINCT salt) n FROM account_users').get().n, 2)
  const cookie = live.cookie + '; ' + qa.cookie
  assert.deepEqual((await call(null, { cookie, query: '?qa=1' })).json, qa.json)
  assert.deepEqual((await call(null, { cookie })).json, live.json)
  assert.deepEqual((await call(login, { url: 'https://preview.example.org' })).json, qa.json)
  const forged = live.cookie.replace('-live=', '-test=')
  assert.equal((await call(null, { cookie: forged, query: '?qa=1' })).json.user, null)
  await call({ ...logout, test: true }, { cookie: forged })
  await call({ ...logout, test: true }, { cookie })
  assert.deepEqual((await call(null, { cookie })).json, live.json)
  assert.equal((await call(null, { cookie, query: '?qa=1' })).json.user, null)
})

test('Reject cross-site, insecure, malformed, oversized and unexpected input before storage', async t => {
  const { call, count } = setup(t)
  for (const [input, options, status] of [
    [register, { headers: { Origin: null } }, 403],
    [logout, { headers: { Origin: 'https://not.example.org' } }, 403],
    [null, { headers: { 'Sec-Fetch-Site': 'cross-site' } }, 403],
    [register, { url: 'http://example.org' }, 403],
    [register, { method: 'PUT' }, 405],
    [register, { headers: { 'Content-Type': 'text/plain' } }, 415],
    [register, { raw: 'x'.repeat(2050) }, 413],
    [register, { raw: 'invalid' }, 400],
    [register, { raw: 'null' }, 400],
    [{ ...register, password }, {}, 400],
    [{ ...register, project: 'secret' }, {}, 400],
    [{ ...register, test: 'true' }, {}, 400],
    [{ ...register, email: 'a@-bad.com' }, {}, 422],
    [{ ...register, proof: 'invalid' }, {}, 422],
    [{ action: 'export' }, {}, 400]
  ]) assert.equal((await call(input, options)).status, status)
  assert.equal(count('account_users'), 0)
  assert.equal(count('account_limits'), 0)
})

test('IP and email caps apply independently and expire with bounded cleanup', async t => {
  const { call, count } = setup(t)
  const start = Date.UTC(2026, 0, 1)
  const now = t.mock.method(Date, 'now', () => start)
  const attempts = await Promise.all(Array.from({ length: 9 }, (_, index) =>
    call(login, { headers: { 'CF-Connecting-IP': '192.0.2.' + (index + 2) } })))
  assert.equal(attempts.filter(r => r.status === 401).length, 8)
  const blocked = attempts.find(r => r.status === 429)
  assert.equal(blocked.headers.get('Retry-After'), '600')
  assert.equal(blocked.json.error, 'rate_limited')
  for (let i = 0; i < 30; i++) {
    assert.equal((await call({ ...login, email: 'no' + i + '@example.com' })).status, 401)
  }
  assert.equal((await call({ ...register, email: 'new@example.com' })).status, 429)
  now.mock.mockImplementation(() => start + 600000)
  assert.equal((await call(register)).status, 201)
  assert.equal(count('account_limits'), 2)
})

test('Session insert failure rolls back registration and hides errors. Missing LIST fails closed', async t => {
  const { call, env, db, count } = setup(t)
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON account_sessions BEGIN SELECT RAISE(ABORT,'internal details'); END")
  const result = await call(register)
  assert.equal(result.status, 503)
  assert.deepEqual(result.json, { ok: false, error: 'unavailable' })
  assert.equal(result.cookie, undefined)
  assert.equal(count('account_users'), 0)
  env.LIST = undefined
  assert.equal((await call(register)).status, 503)
  assert.equal((await call(null)).status, 503)
})
