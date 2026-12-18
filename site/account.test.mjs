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
function setup(t, { legacy = false } = {}) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(schema('waitlist.sql'))
  if (legacy) db.exec(schema('accounts.sql').split('-- Incremental upgrade.')[0])
  else {
    db.exec(schema('accounts.sql'))
    db.exec(schema('accounts.sql'))
  }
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
    const response = await onRequest({ request, env, waitUntil: env.testWaitUntil })
    assert.match(response.headers.get('Cache-Control'), /no-store/)
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null)
    const json = await response.json()
    assert.equal(json.ok, response.ok)
    const setCookie = response.headers.get('Set-Cookie')
    return { status: response.status, json, headers: response.headers, cookie: setCookie?.split(';')[0] }
  }
  return { db, env, call, count: table => db.prepare('SELECT count(*) n FROM ' + table).get().n }
}

test('Only successful signup stores a coarse first site. Logins and duplicate attempts cannot replace it',async t=>{
  const {db,env,call}=setup(t)
  const wait=[]
  env.testWaitUntil=p=>wait.push(p)
  db.exec(schema('account-referrals.sql'))
  const headers={'X-PaperHarbor-Source':'alternativeto.net'}
  const created=await call(register,{headers})
  assert.equal(created.status,201)
  await Promise.all(wait)
  const again={headers:{'X-PaperHarbor-Source':'github.com'}}
  assert.equal((await call(register,again)).status,409)
  assert.equal((await call(login,again)).status,200)
  assert.deepEqual(db.prepare('SELECT * FROM account_referrals').all().map(r=>({...r})),[
    {user_id:created.json.user.id,site:'alternativeto.net'}
  ])
  db.exec('PRAGMA foreign_keys=ON; DELETE FROM account_users')
  assert.equal(db.prepare('SELECT COUNT(*) n FROM account_referrals').get().n,0)
})

test('Referral failures, privacy choices and test signups never interrupt account creation',async t=>{
  for(const [key,query,headers] of [
    ['missing-table','',{}],['qa','?qa=1',{}],['dnt','',{DNT:'1'}],['gpc','',{'Sec-GPC':'1'}],
    ['invalid','',{'X-PaperHarbor-Source':'private.example.com/paper?id=2'}]
  ]){
    const {db,call,count}=setup(t)
    if(key!=='missing-table')db.exec(schema('account-referrals.sql'))
    const response=await call(register,{query,headers:{'X-PaperHarbor-Source':'github.com',...headers}})
    assert.equal(response.status,201,key)
    if(key!=='missing-table')assert.equal(count('account_referrals'),0,key)
  }
})

test('Old Pages address retains live draft ownership without enabling mail or preview access', async t => {
  const {env, call} = setup(t)
  const url = 'https://latex-writing-early-access.pages.dev'
  env.SITE_ORIGIN = url
  const created = await call(register, {url})
  assert.ok(created.json.user.id)
  env.SITE_ORIGIN = 'https://paperharbor.org'
  env.ACCOUNT_CODE_SECRET = 'x'.repeat(32)
  env.POSTMARK_SERVER_TOKEN = 'fake'
  env.ACCOUNT_MAIL_FROM = 'test@example.org'
  const old = await call(login, {url})
  assert.equal(old.json.user.id, created.json.user.id)
  assert.equal(old.json.mailAvailable, false)
  const current = await call(login, {url:env.SITE_ORIGIN})
  assert.equal(current.json.user.id, created.json.user.id)
  assert.equal(current.json.mailAvailable, true)
  for (const options of [{url, query:'?qa=1'}, {url:'https://preview.latex-writing-early-access.pages.dev'}]) {
    assert.equal((await call(login, options)).json.ok, false)
  }
})

test('Browser proof v1 agrees with independent PBKDF2, NFC and normalized email', async () => {
  assert.equal(await passwordProof(' QA@EXAMPLE.COM ', password), proof)
  const unicode = 'Änother pass phrase 🫐 '
  const expected = pbkdf2Sync(unicode, 'PaperHarbor:v1:' + email, 600000, 32, 'sha256').toString('hex')
  assert.equal(await passwordProof(email, unicode.normalize('NFD')), expected)
})

test('Registration issues a host-only session. D1 contains neither proof nor bearer token', async t => {
  const { db, call, count } = setup(t)
  assert.deepEqual((await call(null)).json, { ok: true, user: null, mailAvailable: false })
  const result = await call({ ...register, email: ' QA@EXAMPLE.COM ' })
  assert.equal(result.status, 201)
  assert.deepEqual(Object.keys(result.json.user).sort(), ['email','emailVerified','hasRecoveryKey','id'])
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

const loopback = 'http://127.0.0.1:8788'
const newProof = 'f'.repeat(64)
const askVerify = { action: 'requestVerification' }
const askReset = { action: 'requestReset', email }
const reset = { action: 'resetPassword', email, proof: newProof }
const generate = { action: 'generateRecoveryKey', proof }
const revoke = { action: 'revokeRecoveryKey', proof }
const verify = code => ({ action: 'verifyEmail', code })
const local = t => {
  const app = setup(t)
  const inbox = []
  app.env.ACCOUNT_CODE_SECRET = 'fake-'.repeat(8)
  app.env.ACCOUNT_TEST_MAILBOX = async message => { inbox.push(message) }
  return { ...app, inbox, send: (data, options) => app.call(data, { url: loopback, ...options }) }
}

test('Legacy D1 users and sessions survive an idempotent additive migration', async t => {
  const { db, call } = setup(t, { legacy: true })
  const salt = '1'.repeat(32)
  const base = pbkdf2Sync(proof, salt, 10000, 32, 'sha256')
  const { createHmac } = await import('node:crypto')
  const oldVerifier = createHmac('sha256', base).update('PaperHarbor:account:v1').digest('hex')
  db.prepare("INSERT INTO account_users(id,email,cohort,salt,verifier) VALUES ('legacy',?,'live',?,?)")
    .run(email, salt, oldVerifier)
  const token = 'a'.repeat(64)
  db.prepare("INSERT INTO account_sessions VALUES (?,'legacy',?)")
    .run(createHash('sha256').update(token).digest('hex'), Math.floor(Date.now() / 1000) + 100)
  db.exec(schema('accounts.sql'))
  db.exec(schema('accounts.sql'))
  const existing = await call(null, { cookie: '__Host-ph-live=' + token })
  assert.deepEqual(existing.json.user, { id: 'legacy', email, emailVerified: false, hasRecoveryKey: false })
  assert.deepEqual((await call(login)).json, existing.json)
  assert.equal(db.prepare("SELECT verifier FROM account_users WHERE id='legacy'").get().verifier, oldVerifier)
})

test('No mail configuration leaves sessions and recovery keys usable with honest availability', async t => {
  const { call, db } = setup(t)
  const account = await call({ ...register, createRecoveryKey: true })
  const { cookie, json } = account
  assert.equal(json.mailAvailable, false)
  assert.equal(json.user.hasRecoveryKey, true)
  assert.equal(json.user.emailVerified, false)
  const recoveryKey = json.recoveryKey
  assert.match(recoveryKey, /^([0-9a-f]{8}-){7}[0-9a-f]{8}$/)
  const stored = db.prepare('SELECT recovery_hash FROM account_security').get().recovery_hash
  assert.notEqual(stored, recoveryKey.replaceAll('-', ''))
  assert.equal((await call(null, { cookie })).json.recoveryKey, undefined)
  assert.equal((await call(login)).json.recoveryKey, undefined)
  assert.equal((await call({ ...register, createRecoveryKey: true })).status, 409)
  assert.equal(db.prepare('SELECT recovery_hash FROM account_security').get().recovery_hash, stored)
  for (const input of [askVerify, askReset, verify('00000000'), { ...reset, code: '00000000' }]) {
    assert.deepEqual((await call(input, { cookie })).json, { ok: false, error: 'mail_unavailable' })
  }
  const replies = await Promise.all([1,2].map(() =>
    call({ ...reset, recoveryKey: recoveryKey.toUpperCase().replaceAll('-', ' ') })))
  assert.deepEqual(replies.map(r => r.status).sort(), [200,400])
  assert.equal((await call(null, { cookie })).json.user, null)
  assert.equal((await call(login)).status, 401)
  const again = await call({ ...login, proof: newProof })
  assert.equal(again.json.user.emailVerified, false)
  assert.equal(again.json.user.hasRecoveryKey, false)
  assert.equal((await call({ ...reset, recoveryKey })).json.error, 'invalid_code')
})

test('Key generation, replacement and revocation require current proof and a live matching session', async t => {
  const { call } = setup(t)
  const { cookie } = await call(register)
  const other = 'another@example.com'
  await call({ ...register, email: other })
  await call({ ...register, test: true })
  assert.equal((await call(generate)).json.error, 'sign_in_required')
  assert.equal((await call({ ...generate, proof: newProof }, { cookie })).json.error, 'invalid_credentials')
  const first = (await call(generate, { cookie })).json.recoveryKey
  const second = (await call(generate, { cookie })).json.recoveryKey
  assert.notEqual(first, second)
  for (const attempt of [
    { ...reset, recoveryKey: first }, { ...reset, recoveryKey: second, email: other },
    { ...reset, recoveryKey: second, test: true }
  ]) assert.equal((await call(attempt)).json.error, 'invalid_code')
  assert.equal((await call({ ...revoke, proof: newProof }, { cookie })).status, 401)
  assert.equal((await call(null, { cookie })).json.user.hasRecoveryKey, true)
  assert.equal((await call(revoke, { cookie })).json.user.hasRecoveryKey, false)
  assert.equal((await call({ ...reset, recoveryKey: second })).status, 400)
  await call(logout, { cookie })
  assert.equal((await call(generate, { cookie })).status, 401)
})

test('Mail verification binds one code to its account, purpose, cohort and requesting session', async t => {
  const { send, inbox, db, call } = local(t)
  const { cookie } = await send(register)
  const second = await send(login)
  const other = await send({ ...register, email: 'other@example.com' })
  assert.equal((await send(askVerify)).status, 401)
  const accepted = await send(askVerify, { cookie })
  assert.deepEqual(accepted.json, { ok: true })
  assert.equal(accepted.status, 202)
  assert.equal(inbox.length, 1)
  const { code, purpose } = inbox[0]
  assert.equal(purpose, 'verify')
  assert.match(code, /^[0-9]{8}$/)
  assert.equal(db.prepare('SELECT length(code_mac) n FROM account_codes').get().n, 64)
  assert.equal((await send(verify(code), { cookie: other.cookie })).status, 400)
  assert.equal((await send(verify(code), { cookie: second.cookie })).status, 400)
  assert.equal((await call(verify(code), { cookie: cookie.replace('-test=', '-live=') })).status, 401)
  assert.equal((await send({ ...reset, code }, { cookie: cookie.replace('ph-test=', 'ph-reset-test=') })).status, 400)
  const replies = await Promise.all([send(verify(code), { cookie }), send(verify(code), { cookie })])
  assert.deepEqual(replies.map(r => r.status).sort(), [200,400])
  assert.equal((await send(null, { cookie: second.cookie })).json.user.emailVerified, true)
  assert.equal((await send(null, { cookie: other.cookie })).json.user.emailVerified, false)
  assert.equal((await send(verify(code), { cookie })).status, 400)
  const recoveryKey = (await send(generate, { cookie })).json.recoveryKey
  assert.equal((await send({ ...reset, recoveryKey })).status, 200)
  assert.equal((await send({ ...login, proof: newProof })).json.user.emailVerified, true)
})

test('Email reset works on unverified accounts and removes old sessions, keys and outstanding codes atomically', async t => {
  const { send, inbox, count, db } = local(t)
  const { cookie, json } = await send({ ...register, createRecoveryKey: true })
  const another = await send(login)
  await send(askVerify, { cookie })
  const request = await send(askReset)
  assert.match(request.headers.get('Set-Cookie'), /^__Host-ph-reset-test=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/)
  const { code, purpose } = inbox.at(-1)
  assert.equal(purpose, 'reset')
  const payload = { ...reset, code }
  assert.equal((await send(payload)).status, 400)
  assert.equal((await send(payload, { cookie: '__Host-ph-reset-test=' + 'b'.repeat(64) })).status, 400)
  const browser = { cookie: request.cookie }
  db.exec("CREATE TRIGGER stop_reset BEFORE DELETE ON account_sessions BEGIN SELECT RAISE(ABORT,'sensitive'); END")
  assert.equal((await send(payload, browser)).json.error, 'unavailable')
  assert.equal(count('account_sessions'), 2)
  assert.equal(count('account_codes'), 2)
  assert.deepEqual((await send(null, { cookie })).json.user, json.user)
  db.exec('DROP TRIGGER stop_reset')
  const results = await Promise.all([send(payload, browser), send(payload, browser)])
  assert.deepEqual(results.map(r => r.status).sort(), [200,400])
  assert.equal(count('account_sessions'), 0)
  assert.equal(count('account_codes'), 0)
  assert.equal((await send(null, { cookie: another.cookie })).json.user, null)
  assert.equal((await send(payload, browser)).status, 400)
  assert.equal((await send({ ...reset, recoveryKey: json.recoveryKey })).status, 400)
  assert.equal((await send(login)).status, 401)
  const after = await send({ ...login, proof: newProof })
  assert.deepEqual(after.json.user, { ...json.user, emailVerified: true, hasRecoveryKey: false })
})

test('Unknown accounts, failed delivery and QA do not disclose accounts or release codes', async t => {
  const { send, call, inbox, env, count } = local(t)
  const { cookie } = await send(register)
  const unknown = await send({ ...askReset, email: 'unknown@example.com' })
  assert.equal(inbox.length, 0)
  let blocked
  env.ACCOUNT_TEST_MAILBOX = async message => { blocked = message.code; throw new Error('private failure') }
  const failed = await send(askReset)
  assert.deepEqual(failed.json, unknown.json)
  assert.equal(failed.status, unknown.status)
  assert.equal(unknown.status, 202)
  assert.equal(failed.cookie.length, unknown.cookie.length)
  assert.equal(count('account_codes'), 0)
  assert.equal((await send({ ...reset, code: blocked }, { cookie: failed.cookie })).status, 400)
  assert.equal((await send(null, { cookie })).json.user.emailVerified, false)
  env.POSTMARK_SERVER_TOKEN = 'test-only'
  env.ACCOUNT_MAIL_FROM = 'sender@example.com'
  const network = t.mock.method(globalThis, 'fetch', async () => { throw new Error('no network') })
  for (const options of [{ query: '?qa=1' }, { url: 'https://preview.example.org' }]) {
    assert.equal((await call(null, options)).json.mailAvailable, false)
    assert.equal((await call(askReset, options)).json.error, 'mail_unavailable')
  }
  assert.equal((await call({ ...askReset, test: true })).json.error, 'mail_unavailable')
  assert.equal(network.mock.callCount(), 0)
})

test('Expired codes, per-code five-attempt cap, resend supersession and per-email quotas', async t => {
  const { send, inbox, db } = local(t)
  const start = Date.UTC(2026, 1, 1)
  const clock = t.mock.method(Date, 'now', () => start)
  const { cookie } = await send(register)
  await send(askVerify, { cookie })
  const expired = inbox.at(-1).code
  clock.mock.mockImplementation(() => start + 600000)
  assert.equal((await send(verify(expired), { cookie })).status, 400)
  const old = await send(askReset)
  const oldCode = inbox.at(-1).code
  const active = await send(askReset)
  const code = inbox.at(-1).code
  assert.equal((await send({ ...reset, code: oldCode }, { cookie: old.cookie })).status, 400)
  const wrong = code === '00000000' ? '00000001' : '00000000'
  for (let i = 0; i < 5; i++) {
    assert.equal((await send({ ...reset, code: wrong }, { cookie: active.cookie })).status, 400)
  }
  assert.equal(db.prepare('SELECT attempts FROM account_codes').get().attempts, 5)
  assert.equal((await send({ ...reset, code }, { cookie: active.cookie })).status, 400)
  assert.equal((await send({ ...reset, code }, { cookie: active.cookie })).status, 429)
  await send(askVerify, { cookie })
  const denied = await send(askReset)
  assert.equal(denied.status, 429)
  assert.equal(denied.headers.get('Retry-After'), '600')
  assert.equal(inbox.length, 4)
})

test('A password reset winning a race with an already validated old login prevents session creation', async t => {
  const { call, env, count } = setup(t)
  const { json } = await call({ ...register, createRecoveryKey: true })
  const batch = env.LIST.batch
  let reachCommit, continueLogin
  const reached = new Promise(resolve => { reachCommit = resolve })
  const gate = new Promise(resolve => { continueLogin = resolve })
  env.LIST.batch = async statements => {
    if (statements.length === 2) {
      reachCommit()
      await gate
    }
    return batch(statements)
  }
  const pending = call(login)
  await reached
  assert.equal((await call({ ...reset, recoveryKey: json.recoveryKey })).status, 200)
  continueLogin()
  assert.equal((await pending).status, 401)
  assert.equal(count('account_sessions'), 0)
})

test('No ambiguous proofs, reset paths, malformed keys, or unrequested secret fields', async t => {
  const { call, count } = setup(t)
  for (const input of [
    { ...register, createRecoveryKey: 'true' }, { ...login, createRecoveryKey: true },
    { ...reset, code: '12345678', recoveryKey: proof }, { ...reset, code: 12345678 },
    { ...reset, recoveryKey: 'too short' }, { ...reset, recoveryKey: 1234 },
    { ...askReset, proof }, { ...reset, code: '12345678', proof: undefined },
    { ...reset, code: '1234567' }, { action: '__proto__' }
  ]) assert.ok([400,422].includes((await call(input)).status))
  assert.equal(count('account_limits'), 0)
})

test('Mocked provider APIs require an affirmative receipt, closed redirects, and production-only configuration', async t => {
  const { call, count, env } = setup(t)
  const { cookie } = await call(register)
  const jobs = []
  env.testWaitUntil = task => jobs.push(task)
  let receipt = { ErrorCode: 0, MessageID: 'mock-receipt' }
  const network = t.mock.method(globalThis, 'fetch', async () => Response.json(receipt))
  env.POSTMARK_SERVER_TOKEN = 'postmark-mock'
  env.RESEND_API_KEY = 'resend-mock'
  env.ACCOUNT_MAIL_FROM = 'noreply@example.org'
  env.ACCOUNT_CODE_SECRET = 'too short'
  assert.equal((await call(askReset)).status, 503)
  env.ACCOUNT_CODE_SECRET = 'mock-secret-'.repeat(4)
  assert.equal((await call(null)).json.mailAvailable, true)
  assert.deepEqual((await call(askReset)).json, { ok: true })
  await jobs.shift()
  const [postmark, options] = network.mock.calls[0].arguments
  assert.equal(postmark, 'https://api.postmarkapp.com/email')
  assert.equal(options.redirect, 'manual')
  assert.equal(options.headers['X-Postmark-Server-Token'], env.POSTMARK_SERVER_TOKEN)
  assert.equal(options.headers.Authorization, undefined)
  const mail = JSON.parse(options.body)
  assert.equal(mail.To, email)
  assert.match(mail.TextBody, /\b[0-9]{8}\b/)
  assert.doesNotMatch(mail.Subject, /[0-9]{8}/)
  assert.equal(count('account_codes'), 1)
  receipt = { ErrorCode: 99, MessageID: 'not-real' }
  await call(askReset)
  await jobs.shift()
  assert.equal(count('account_codes'), 0)
  delete env.POSTMARK_SERVER_TOKEN
  receipt = { id: 'test-resend' }
  await call(askVerify, { cookie })
  assert.equal(jobs.length, 0)
  const [resend, resendOptions] = network.mock.calls[2].arguments
  assert.equal(resend, 'https://api.resend.com/emails')
  assert.equal(resendOptions.headers.Authorization, 'Bearer ' + env.RESEND_API_KEY)
  assert.equal(resendOptions.redirect, 'manual')
  assert.deepEqual(JSON.parse(resendOptions.body).to, [email])
  assert.equal(count('account_codes'), 1)
})

test('Mail transport never forwards credentials on a provider redirect', async t => {
  const {env, call, count} = setup(t)
  env.POSTMARK_SERVER_TOKEN = 'mock'
  env.ACCOUNT_MAIL_FROM = 'hello@example.org'
  env.ACCOUNT_CODE_SECRET = 's'.repeat(53)
  const {cookie} = await call(register)
  const network = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new Request(url, init).redirect, 'manual')
    return Response.redirect('https://example.org/unexpected', 307)
  })
  const result = await call(askVerify, {cookie})
  assert.equal(result.status, 503)
  assert.equal(result.headers.get('X-Delivery-Status'), '307-0')
  assert.equal(network.mock.callCount(), 1)
  assert.equal(count('account_codes'), 0)
})

test('A signed-in verification shows provider rejection without exposing its message', async t => {
  const {env, call, count} = setup(t)
  env.POSTMARK_SERVER_TOKEN = 'mock'
  env.ACCOUNT_MAIL_FROM = 'hello@example.org'
  env.ACCOUNT_CODE_SECRET = 's'.repeat(53)
  env.testWaitUntil = () => assert.fail('Verification must wait for acceptance')
  const {cookie} = await call(register)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ErrorCode:413,Message:'private address'}, {status:422}))
  const result = await call(askVerify, {cookie})
  assert.equal(result.status, 503)
  assert.deepEqual(result.json, {ok:false, error:'mail_unavailable'})
  assert.equal(result.headers.get('X-Delivery-Status'), '422-413')
  assert.equal(count('account_codes'), 0)
})

test('Pending mail cannot be used. A delayed receipt cannot revive a superseded request', async t => {
  const { send, env, inbox, db } = local(t)
  await send(register)
  const jobs = []
  env.testWaitUntil = job => jobs.push(job)
  let release, dispatch
  const sent = new Promise(resolve => { dispatch = resolve })
  const gate = new Promise(resolve => { release = resolve })
  env.ACCOUNT_TEST_MAILBOX = async message => { inbox.push(message); dispatch(); await gate }
  const old = await send(askReset)
  await sent
  assert.equal(db.prepare('SELECT ready FROM account_codes').get().ready, 0)
  assert.equal((await send({ ...reset, code: inbox[0].code }, { cookie: old.cookie })).status, 400)
  env.ACCOUNT_TEST_MAILBOX = async message => { inbox.push(message) }
  const current = await send(askReset)
  await jobs[1]
  release()
  await jobs[0]
  assert.equal((await send({ ...reset, code: inbox[0].code }, { cookie: old.cookie })).status, 400)
  assert.equal((await send({ ...reset, code: inbox[1].code }, { cookie: current.cookie })).status, 200)
})

test('Mail requests are capped per IP even for unknown addresses. Reset codes expire at 600 seconds', async t => {
  const { send, inbox } = local(t)
  const start = Date.UTC(2026, 1, 1)
  const now = t.mock.method(Date, 'now', () => start)
  await send(register)
  const { cookie } = await send(askReset)
  for (let n = 1; n < 12; n++) {
    assert.equal((await send({ ...askReset, email: 'unknown' + n + '@example.com' })).status, 202)
  }
  assert.equal((await send({ ...askReset, email: 'last@example.com' })).status, 429)
  assert.equal(inbox.length, 1)
  now.mock.mockImplementation(() => start + 600000)
  assert.equal((await send({ ...reset, code: inbox[0].code }, { cookie })).status, 400)
  assert.equal((await send(login)).status, 200)
})
