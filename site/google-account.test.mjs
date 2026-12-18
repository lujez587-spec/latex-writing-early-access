import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { onRequest } from './functions/api/account.js'
import { googleAccount } from './functions/google-account.js'
import { digest, sessionQuery } from './functions/session.js'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { createHash } from 'node:crypto'

const gmail = { sub: 'Google-001', email: 'Author@Gmail.com', email_verified: true }
const workspace = { ...gmail, email: 'author@dept.example.org', hd: 'DEPT.EXAMPLE.ORG' }
const thirdParty = { ...gmail, email: 'author@example.org' }
const schema = name => readFileSync(new URL('./analytics/' + name + '.sql', import.meta.url), 'utf8')
const proof = 'b'.repeat(64)

function setup(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  for (const file of ['accounts', 'vault', 'google', 'google']) sql.exec(schema(file))
  const db = {
    prepare(query) {
      const stmt = sql.prepare(query)
      return { bind: (...args) => ({
        run: () => stmt.run(...args),
        first: () => stmt.get(...args) ?? null,
        query: () => ({ results: stmt.all(...args) })
      }) }
    },
    batch(statements) {
      sql.exec('BEGIN')
      try {
        const rows = statements.map(stmt => stmt.query())
        sql.exec('COMMIT')
        return rows
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
    }
  }
  const now = Math.floor(Date.now() / 1000)
  const signIn = (claims = gmail, previous = null) => googleAccount({ db, claims, previous, now })
  const session = async (token, at = now) => db.prepare(sessionQuery).bind(await digest(token), at, 'live').first()
  const count = table => sql.prepare('SELECT count(*) n FROM ' + table).get().n

  // Exercise the original live password API with a fully local provider stub.
  const host = 'https://paper.example.org'
  const inbox = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    inbox.push(JSON.parse(options.body).TextBody.match(/\b\d{8}\b/)[0])
    return Response.json({ ErrorCode: 0, MessageID: 'local-receipt' })
  })
  async function account(data, cookie = '') {
    const env = {
      SITE_ORIGIN: host, LIST: db, ACCOUNT_CODE_SECRET: 'local-'.repeat(8),
      ACCOUNT_MAIL_FROM: 'local@example.org', POSTMARK_SERVER_TOKEN: 'local-only'
    }
    const request = new Request(host + '/api/account', {
      method: 'POST', headers: { Origin: host, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    })
    const response = await onRequest({ env, request })
    return { ...await response.json(), cookie: response.headers.get('Set-Cookie')?.split(';')[0] }
  }
  return { sql, db, now, signIn, session, count, account, inbox }
}

test('OAuth endpoint binds browser, state and PKCE, validates Google signatures and claims, and creates a real local session', async t => {
  const { db, now, count, sql } = setup(t)
  sql.exec(schema('account-referrals'))
  t.mock.restoreAll()
  const host = 'https://paperharbor.org'
  const client = '123-test.apps.googleusercontent.com'
  const env = { LIST:db, SITE_ORIGIN:host, GOOGLE_CLIENT_ID:client, GOOGLE_CLIENT_SECRET:'local-test-secret-only' }
  const request = async (data, cookie='', url=host, override={}) => {
    const r = new Request(url+'/api/account', {
      method:data?'POST':'GET', headers:{ Origin:url, Cookie:cookie, 'Content-Type':'application/json', ...override },
      body:data?JSON.stringify(data):undefined
    })
    const response = await onRequest({env,request:r})
    return { ...await response.json(), cookies:response.headers.getSetCookie() }
  }
  assert.equal((await request()).googleAvailable, true)
  const start = { action:'googleStart' }
  for (const url of ['https://preview.example.org','https://latex-writing-early-access.pages.dev']){
    assert.equal((await request(null,'',url)).googleAvailable,undefined)
    assert.equal((await request(start,'',url)).error,'forbidden')
  }
  assert.equal((await request({...start,test:true})).error,'forbidden')
  assert.equal((await request(start,'',host,{Origin:'https://example.org'})).error,'forbidden')
  const flow = await request(start)
  const target = new URL(flow.url)
  const params = target.searchParams
  assert.equal(target.origin,'https://accounts.google.com')
  assert.equal(params.get('scope'),'openid email')
  assert.equal(params.get('redirect_uri'),host+'/auth/google/')
  assert(!flow.url.includes(env.GOOGLE_CLIENT_SECRET))
  assert.match(flow.cookies[0],/Secure; HttpOnly; SameSite=Strict/)
  const browser = flow.cookies[0].split(';')[0]
  const finish = {action:'googleFinish',state:params.get('state'),code:'local-code'}
  const key = await generateKeyPair('RS256')
  const wrong = await generateKeyPair('RS256')
  let signed, exchanges=0, redirect=false
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if(String(url)==='https://www.googleapis.com/oauth2/v3/certs'){
      return Response.json({keys:[{...await exportJWK(key.publicKey),kid:'local',alg:'RS256'}]})
    }
    assert.equal(String(url),'https://oauth2.googleapis.com/token')
    assert.equal(init.redirect, 'manual')
    assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded')
    assert.equal(init.body.get('redirect_uri'),host+'/auth/google/')
    assert.equal(init.body.get('client_secret'),env.GOOGLE_CLIENT_SECRET)
    assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'),params.get('code_challenge'))
    exchanges++
    if (redirect) return Response.redirect('https://example.org/', 307)
    return Response.json({id_token:signed})
  })
  for(const [input, c] of [[finish,''],[{...finish,state:'other'},browser],[finish,browser.replace(/=\d+\./,'=1000000000.')]]){
    assert.equal((await request(input,c)).ok,false)
  }
  assert.equal(exchanges,0)
  const sign = (change={},privateKey=key.privateKey)=>new SignJWT({ ...gmail, iss:'https://accounts.google.com',
    aud:client, iat:now, exp:now+120, nonce:params.get('nonce'), ...change })
    .setProtectedHeader({alg:'RS256',kid:'local'}).sign(privateKey)
  for(const claim of [{aud:'wrong'},{iss:'other'},{nonce:'other'},{azp:'other'},{exp:now-30},
    {iat:now-1000},{email_verified:false},{sub:''},null]){
    signed = claim ? await sign(claim) : await sign({},wrong.privateKey)
    assert.equal((await request(finish,browser)).ok,false)
  }
  assert.equal(count('account_users'),0)
  signed = await sign()
  redirect = true
  assert.equal((await request(finish,browser)).ok,false)
  assert.equal(count('account_users'),0)
  redirect = false
  const success = await request(finish,browser,host,{'X-PaperHarbor-Source':'producthunt.com'})
  assert.equal(success.created,true)
  assert.equal(sql.prepare('SELECT site FROM account_referrals WHERE user_id=?').get(success.userId).site,'producthunt.com')
  const repeat = await request(finish,browser,host,{'X-PaperHarbor-Source':'reddit.com'})
  assert.equal(repeat.created,false)
  assert.equal(sql.prepare('SELECT site FROM account_referrals WHERE user_id=?').get(success.userId).site,'producthunt.com')
  assert.match(success.cookies[0],/^__Host-ph-live=[a-f0-9]{64};/)
  assert.match(success.cookies[1],/ph-google=.*Max-Age=0/)
  const current = await request(null, success.cookies[0].split(';')[0])
  assert.equal(current.user.id,success.userId)
  assert.equal(current.user.emailVerified,true)
  assert.equal(count('account_users'),1)
  assert.equal(count('account_google'),1)
  assert.equal(count('account_sessions'),2)
})

test('Google account uses the existing live UUID and session format, rotates and expires after seven days', async t => {
  const { sql, signIn, session, count, now } = setup(t)
  const first = await signIn()
  assert.equal(first.created, true)
  assert.match(first.token, /^[a-f0-9]{64}$/)
  const user = await session(first.token, now + 604799)
  assert.match(user.id, /^[a-f0-9-]{36}$/)
  assert.equal(user.email, 'author@gmail.com')
  assert.equal(user.verified_at, now)
  assert.equal(await session(first.token, now + 604800), null)
  assert.equal(sql.prepare('SELECT token_hash FROM account_sessions').get().token_hash, await digest(first.token))
  sql.exec(schema('google'))
  const next = await signIn({ ...gmail, email: user.email }, await digest(first.token))
  assert.equal(next.created, false)
  assert.notEqual(first.token, next.token)
  assert.equal(await session(first.token), null)
  assert.deepEqual(await session(next.token), user)
  for (const table of ['account_users', 'account_google', 'account_sessions']) assert.equal(count(table), 1)
})

for (const claims of [gmail, workspace]) {
  test('Only verified existing accounts can link and retain all ownership for ' + claims.email, async t => {
    const { account, inbox, signIn, session, sql, count, now } = setup(t)
    const { email } = claims
    const original = await account({ action: 'register', email, proof, createRecoveryKey: true })
    const { id } = original.user
    const previous = await digest(original.cookie.split('=')[1])
    await assert.rejects(signIn(claims, previous), /link_required/)
    assert.equal(count('account_google'), 0)
    assert.equal(count('account_sessions'), 1)
    assert.equal(sql.prepare('SELECT verified_at FROM account_security').get().verified_at, null)
    assert.ok((await account({ action: 'requestVerification' }, original.cookie)).ok)
    assert.ok((await account({ action: 'verifyEmail', code: inbox.pop() }, original.cookie)).ok)
    sql.prepare('INSERT INTO solo_access VALUES (?,?)').run(id, now + 300)
    sql.prepare("INSERT INTO vault_snapshots(id,user_id,created,bytes,sha256,state) VALUES ('draft',?,?,32,?,'ready')")
      .run(id, now, '0'.repeat(64))
    const rows = () => ['account_users', 'account_security', 'solo_access', 'vault_snapshots']
      .map(table => sql.prepare('SELECT * FROM ' + table).all())
    const before = rows()
    if(claims.hd)await assert.rejects(signIn(claims), /link_required/)
    const result = await signIn(claims, previous)
    assert.equal(result.userId,id)
    if(claims.hd)await assert.rejects(signIn({...claims,hd:undefined}), /link_required/)
    assert.equal(result.created, false)
    assert.equal((await session(result.token)).id, id)
    assert.deepEqual(rows(), before)
    assert.equal((await account({ action: 'login', email, proof })).user.id, id)
    const reset = await account({ action: 'resetPassword', email, proof, recoveryKey: original.recoveryKey })
    assert.ok(reset.ok)
    assert.equal(await session(result.token), null)
    assert.equal((await session((await signIn(claims)).token)).id, id)
  })
}

test('Third-party email cannot claim an existing account, including via misleading hosted domains', async t => {
  const { account, inbox, count, signIn } = setup(t)
  const { email } = thirdParty
  const { cookie } = await account({ action: 'register', email, proof })
  await account({ action: 'requestVerification' }, cookie)
  assert.ok((await account({ action: 'verifyEmail', code: inbox.pop() }, cookie)).ok)
  for (const hd of [undefined, '', 'fake.example.org', 'example.org.evil', true]) {
    await assert.rejects(signIn({ ...thirdParty, hd }, await digest(cookie.split('=')[1])), /link_required/)
  }
  assert.equal(count('account_google'), 0)
  assert.equal(count('account_sessions'), 1)
})

for (const claims of [workspace, thirdParty]) {
  test('Real email reset endpoint replaces the random credential for ' + claims.email, async t => {
    const { account, signIn, session, inbox, now } = setup(t)
    const { email } = claims
    const first = await signIn(claims)
    const user = await session(first.token)
    assert.equal(user.verified_at, claims.hd ? now : null)
    assert.equal((await session((await signIn(claims)).token)).id, user.id)
    assert.equal((await account({ action: 'login', email, proof })).error, 'invalid_credentials')
    const { cookie } = await account({ action: 'requestReset', email })
    assert.ok((await account({ action: 'resetPassword', email, proof, code: inbox.pop() }, cookie)).ok)
    assert.equal(await session(first.token), null)
    const signedIn = await account({ action: 'login', email, proof })
    assert.equal(signedIn.user.id, user.id)
    assert.equal(signedIn.user.emailVerified, true)
    if (claims.hd) assert.equal((await session((await signIn(claims)).token)).id, user.id)
    else {
      await assert.rejects(signIn(claims), /link_required/)
      await assert.rejects(signIn({ ...claims, hd: 'example.org' }), /link_required/)
    }
  })
}

test('Reject malformed and unverified identities before writing anything', async t => {
  const { signIn, count } = setup(t)
  for (const change of [
    { sub: '' }, { sub: 1 }, { sub: 'a'.repeat(256) }, { sub: 'x\0y' },
    { email_verified: false }, { email_verified: 'true' }, { email_verified: undefined },
    { email: 'user@evil.org@gmail.com' }, { email: 'a..b@gmail.com' }, { email: 'user@mail' },
    { email: '@gmail.com' }, { email: 'a'.repeat(65) + '@gmail.com' }, { email: null }
  ]) await assert.rejects(signIn({ ...gmail, ...change }), /invalid_identity/)
  assert.equal(count('account_users'), 0)
})

test('Do not switch live accounts or follow email changes, even to an existing verified account', async t => {
  const { signIn, session, count } = setup(t)
  const first = await signIn()
  const previous = await digest(first.token)
  const other = { ...workspace, sub: 'different' }
  await assert.rejects(signIn(other, previous), /account_conflict/)
  await assert.rejects(signIn(workspace), /account_conflict/)
  assert.equal(count('account_users'), 1)
  const second = await signIn(other)
  await assert.rejects(signIn(other, previous), /account_conflict/)
  await assert.rejects(signIn(workspace), /account_conflict/)
  await assert.rejects(signIn({ ...gmail, sub: 'google-001' }), /account_conflict/)
  assert.notEqual((await session(first.token)).id, (await session(second.token)).id)
  assert.equal(count('account_google'), 2)
  assert.equal(count('account_sessions'), 2)
})

test('QA accounts and cookies stay isolated', async t => {
  const { signIn, account, session, count } = setup(t)
  const qa = await account({ action: 'register', email: gmail.email, proof, test: true })
  const live = await signIn(gmail, await digest(qa.cookie.split('=')[1]))
  assert.equal(live.created, true)
  assert.notEqual((await session(live.token)).id, qa.user.id)
  assert.equal(count('account_sessions'), 2)
})

test('Concurrent logins converge on one user. A competing subject cannot attach or log in', async t => {
  const { signIn, session, count } = setup(t)
  const attempts = await Promise.allSettled([signIn(), signIn(), signIn({ ...gmail, sub: 'second' })])
  const successes = attempts.filter(item => item.status === 'fulfilled').map(item => item.value)
  const failures = attempts.filter(item => item.status === 'rejected')
  assert.equal(successes.filter(result => result.created).length, 1)
  assert.ok(failures.length > 0)
  for (const item of failures) assert.equal(item.reason.message, 'account_conflict')
  const owners = await Promise.all(successes.map(async result => (await session(result.token)).id))
  assert.equal(new Set(owners).size, 1)
  assert.equal(count('account_sessions'), successes.length)
  assert.equal(count('account_google'), 1)
  assert.equal(count('account_users'), 1)
})

test('Session failure rolls back all new rows and links to existing users', async t => {
  const { sql, signIn, count, account, inbox } = setup(t)
  const { cookie } = await account({ action: 'register', email: workspace.email, proof })
  await account({ action: 'requestVerification' }, cookie)
  assert.ok((await account({ action: 'verifyEmail', code: inbox.pop() }, cookie)).ok)
  sql.exec("CREATE TRIGGER fail BEFORE INSERT ON account_sessions BEGIN SELECT RAISE(ABORT,'failure'); END")
  await assert.rejects(signIn(), /failure/)
  await assert.rejects(signIn(workspace, await digest(cookie.split('=')[1])), /failure/)
  assert.equal(count('account_users'), 1)
  assert.equal(count('account_security'), 1)
  assert.equal(count('account_google'), 0)
  assert.equal(count('account_sessions'), 1)
})
