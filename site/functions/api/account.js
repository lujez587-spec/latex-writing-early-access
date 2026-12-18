import { cookieHash, digest, hex, sessionQuery, validProof } from '../session.js'
import { accountMailer } from '../account-mail.js'
import { beginGoogle, finishGoogle, googleEnabled } from '../google-oidc.js'
import { isSiteLabel } from '../../referral.js'

const sessionSeconds = 7 * 24 * 3600
const windowSeconds = 600
const utf8 = new TextEncoder()
const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)))

function reply(status, payload, headers = {}) {
  return Response.json({ ok: status < 400, ...payload }, {
    status, headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...headers
    }
  })
}
const fail = (status, error, headers) => reply(status, { error }, headers)

function validEmail(email) {
  if (email.length > 254) return false
  const [local, host, ...rest] = email.split('@')
  if (!local || !host || rest.length || local.length > 64 || !host.includes('.')) return false
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) &&
    !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') &&
    host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
}

// The browser has already spent 600k PBKDF2 rounds. Bind the proof to a fresh
// random salt and verify via WebCrypto instead of comparing hex strings in JS.
async function credential(proof, salt, verifier) {
  const base = await crypto.subtle.importKey('raw', utf8.encode(proof), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({
    name: 'PBKDF2', hash: 'SHA-256', iterations: 10000, salt: utf8.encode(salt)
  }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify'])
  const message = utf8.encode('PaperHarbor:account:v1')
  if (verifier === undefined) return hex(await crypto.subtle.sign('HMAC', key, message))
  const signature = Uint8Array.from(verifier.match(/../g), pair => parseInt(pair, 16))
  return crypto.subtle.verify('HMAC', key, signature, message)
}

// Reserve a slot atomically. A blocked IP cannot consume arbitrary email slots.
async function rateSlot(db, key, expiry, limit) {
  return db.prepare(
    'INSERT INTO account_limits(fingerprint,attempts,expires_at) VALUES (?,1,?) ' +
    'ON CONFLICT(fingerprint) DO UPDATE SET attempts = attempts + 1 ' +
    'WHERE attempts < ? RETURNING attempts'
  ).bind(await digest(expiry + ':' + key), expiry, limit)
}

// Limit chunked requests too, including clients without a Content-Length.
async function boundedJson(request) {
  if (!request.body || Number(request.headers.get('Content-Length')) > 2048 ||
      request.headers.has('Content-Encoding')) return undefined
  const reader = request.body.getReader()
  const bytes = new Uint8Array(2048)
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > bytes.length) {
      await reader.cancel()
      return undefined
    }
    bytes.set(value, size)
    size += value.length
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)))
  } catch {
    return {}
  }
}

const fields = {
  googleStart: [],
  googleFinish: ['state','code'],
  register: ['email', 'proof', 'createRecoveryKey'],
  login: ['email', 'proof'],
  logout: [],
  requestVerification: [],
  requestReset: ['email'],
  verifyEmail: ['code'],
  resetPassword: ['email', 'proof', 'code', 'recoveryKey'],
  generateRecoveryKey: ['proof'],
  revokeRecoveryKey: ['proof']
}

function cookie(name, token, lifetime = sessionSeconds) {
  return { 'Set-Cookie': name + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' +
    (token ? lifetime : 0) }
}

function status(user, mailAvailable, key) {
  const payload = {
    mailAvailable, user: user ? {
      id: user.id, email: user.email, emailVerified: user.verified_at != null, hasRecoveryKey: !!user.has_key
    } : null
  }
  if (key) payload.recoveryKey = key.match(/.{8}/g).join('-')
  return payload
}

async function limit(db, request, cohort, email, now, group) {
  const expiry = now - now % windowSeconds + windowSeconds
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  const prefix = group ? cohort + ':' + group : cohort
  const send = group === 'send'
  const [ipSlot, emailSlot] = await Promise.all([
    rateSlot(db, prefix + ':ip:' + ip, expiry, send ? 12 : 30),
    email && rateSlot(db, prefix + ':email:' + email, expiry, send ? 3 : 8)
  ])
  const [slot] = await db.batch([
    ipSlot,
    db.prepare('DELETE FROM account_limits WHERE rowid IN ' +
      '(SELECT rowid FROM account_limits WHERE expires_at<=? LIMIT 64)').bind(now),
    db.prepare('DELETE FROM account_sessions WHERE rowid IN ' +
      '(SELECT rowid FROM account_sessions WHERE expires_at<=? LIMIT 32)').bind(now),
    db.prepare('DELETE FROM account_codes WHERE rowid IN ' +
      '(SELECT rowid FROM account_codes WHERE expires_at<=? LIMIT 32)').bind(now)
  ])
  if (!slot.results.length || (emailSlot && !await emailSlot.first())) {
    return fail(429, 'rate_limited', { 'Retry-After': String(expiry - now) })
  }
}

const recoveryHash = (cohort, email, key) => digest('PaperHarbor:recovery:v1:' + cohort + ':' + email + ':' + key)

function digits() {
  // Rejection sampling avoids modulo bias. Leading zeroes are significant.
  const value = new Uint32Array(1)
  do { crypto.getRandomValues(value) } while (value[0] >= 4200000000)
  return String(value[0] % 100000000).padStart(8, '0')
}

async function codeMAC(secret, cohort, email, purpose, binding, code) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const message = JSON.stringify(['PaperHarbor:code:v1', cohort, email, purpose, binding, code])
  return hex(await crypto.subtle.sign('HMAC', key, utf8.encode(message)))
}

const activeSession = 'EXISTS (SELECT 1 FROM account_sessions WHERE user_id=u.id AND token_hash=? AND expires_at>?)'

async function issueCode({ db, cohort, email, now, secret, mailer }, purpose, binding) {
  const code = digits()
  const mac = await codeMAC(secret, cohort, email, purpose, binding, code)
  const challenge = randomHex(16)
  const verify = purpose === 'verify'
  // Only the latest request per account and purpose can become usable. A
  // delayed provider response cannot revive a superseded or revoked code.
  const row = await db.prepare(
    'INSERT INTO account_codes(user_id,purpose,challenge,code_mac,binding,expires_at) ' +
    'SELECT u.id,?,?,?,?,? FROM account_users u WHERE u.cohort=? AND u.email=? AND u.version=1 ' +
    (verify ? 'AND ' + activeSession + ' AND NOT EXISTS ' +
      '(SELECT 1 FROM account_security WHERE user_id=u.id AND verified_at IS NOT NULL) ' : '') +
    'ON CONFLICT(user_id,purpose) DO UPDATE SET challenge=excluded.challenge,code_mac=excluded.code_mac,' +
    'binding=excluded.binding,expires_at=excluded.expires_at,attempts=0,ready=0 RETURNING user_id'
  ).bind(purpose, challenge, mac, binding, now + windowSeconds, cohort, email,
    ...(verify ? [binding, now] : [])).first()
  if (!row) return 'inactive'
  try {
    await mailer({ email, code, purpose })
  } catch (error) {
    await db.prepare('DELETE FROM account_codes WHERE user_id=? AND purpose=? AND challenge=?')
      .bind(row.user_id, purpose, challenge).run()
    return /^[0-9]{3}-[0-9]{1,6}$/.test(error?.deliveryStatus) ? error.deliveryStatus : 'transport'
  }
  const active = await db.prepare('UPDATE account_codes SET ready=1 WHERE user_id=? AND purpose=? AND challenge=? RETURNING user_id')
    .bind(row.user_id, purpose, challenge).first()
  return active ? null : 'superseded'
}

// Both the attempt counter and the guarded write run in the same transaction.
// Incorrect attempts exhaust this specific code even across a rate window.
function challengeCheck({ db, cohort, email, now }, purpose, binding, mac) {
  const valid = 'purpose=? AND binding=? AND expires_at>? AND attempts<5 AND ready=1'
  const args = [purpose, binding, now, mac]
  return {
    count: db.prepare('UPDATE account_codes SET attempts=attempts+1 WHERE user_id=' +
      '(SELECT id FROM account_users WHERE cohort=? AND email=?) AND ' + valid + ' AND code_mac<>?')
      .bind(cohort, email, ...args),
    match: 'EXISTS (SELECT 1 FROM account_codes WHERE user_id=u.id AND ' + valid + ' AND code_mac=?)',
    args
  }
}

async function verifyEmail(ctx, user, previous, code) {
  const { db, cohort, email, now, secret } = ctx
  const mac = await codeMAC(secret, cohort, email, 'verify', previous, code)
  const check = challengeCheck(ctx, 'verify', previous, mac)
  const [, verified,, session] = await db.batch([
    check.count,
    db.prepare('INSERT INTO account_security(user_id,verified_at) ' +
      'SELECT u.id,? FROM account_users u WHERE u.id=? AND ' + activeSession + ' AND ' + check.match +
      ' ON CONFLICT(user_id) DO UPDATE SET verified_at=excluded.verified_at RETURNING user_id')
      .bind(now, user.id, previous, now, ...check.args),
    db.prepare("DELETE FROM account_codes WHERE user_id=? AND purpose='verify' AND code_mac=? AND binding=?")
      .bind(user.id, mac, previous),
    db.prepare(sessionQuery).bind(previous, now, cohort)
  ])
  if (!session.results.length) return fail(401, 'sign_in_required')
  return verified.results.length ? reply(200, status(session.results[0], true)) : fail(400, 'invalid_code')
}

async function resetPassword(ctx, input, key, binding, resetName) {
  const { db, cohort, email, now, secret } = ctx
  const salt = randomHex(16)
  const verifier = await credential(input.proof, salt)
  const check = key ? {
    match: 'EXISTS (SELECT 1 FROM account_security WHERE user_id=u.id AND recovery_hash=?)',
    args: [await recoveryHash(cohort, email, key)]
  } : challengeCheck(ctx, 'reset', binding, await codeMAC(secret, cohort, email, 'reset', binding, input.code))

  // The fresh random salt identifies just this successful rotation. Failed
  // claims cannot clear sessions, verify an email or consume someone else's key.
  const changed = 'SELECT id FROM account_users WHERE cohort=? AND email=? AND salt=?'
  const args = [cohort, email, salt]
  const results = await db.batch([
    ...(check.count ? [check.count] : []),
    db.prepare('UPDATE account_users AS u SET salt=?,verifier=? WHERE cohort=? AND email=? AND version=1 AND ' +
      check.match + ' RETURNING id').bind(salt, verifier, cohort, email, ...check.args),
    db.prepare('INSERT INTO account_security(user_id,verified_at) SELECT id,? FROM account_users ' +
      'WHERE cohort=? AND email=? AND salt=? ON CONFLICT(user_id) DO UPDATE SET ' +
      'recovery_hash=NULL,verified_at=coalesce(excluded.verified_at,account_security.verified_at)')
      .bind(key ? null : now, ...args),
    db.prepare('DELETE FROM account_sessions WHERE user_id=(' + changed + ')').bind(...args),
    db.prepare('DELETE FROM account_codes WHERE user_id=(' + changed + ')').bind(...args)
  ])
  if (!results[check.count ? 1 : 0].results.length) return fail(400, 'invalid_code')
  return reply(200, {}, cookie(resetName, ''))
}

async function manageKey(ctx, user, previous, input) {
  const { db, cohort, email, now, mailer } = ctx
  if (user.version !== 1 || !await credential(input.proof, user.salt, user.verifier)) {
    return fail(401, 'invalid_credentials')
  }
  const key = input.action === 'generateRecoveryKey' ? randomHex(32) : null
  const hash = key ? await recoveryHash(cohort, email, key) : null
  const [changed, session] = await db.batch([
    db.prepare('INSERT INTO account_security(user_id,recovery_hash) SELECT u.id,? FROM account_users u ' +
      'WHERE u.id=? AND u.salt=? AND ' + activeSession +
      ' ON CONFLICT(user_id) DO UPDATE SET recovery_hash=excluded.recovery_hash RETURNING user_id')
      .bind(hash, user.id, user.salt, previous, now),
    db.prepare(sessionQuery).bind(previous, now, cohort)
  ])
  if (!changed.results.length) return fail(401, 'sign_in_required')
  return reply(200, status(session.results[0], !!mailer, key))
}

// Never mix browser IDs into the account store or change the result of an
// authentication attempt if analytics storage is slow or unavailable.
async function noteSignup({request,env,waitUntil}, id, cohort) {
  try {
    const site = request.headers.get('X-PaperHarbor-Source')
    if (!site || !isSiteLabel(site) || cohort !== 'live' ||
        new URL(request.url).origin !== env.SITE_ORIGIN ||
        new URL(request.url).searchParams.getAll('qa').includes('1') ||
        request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1') return
    const saved = Promise.resolve(env.LIST.prepare(
      'INSERT OR IGNORE INTO account_referrals(user_id,site) VALUES(?,?)'
    ).bind(id,site).run()).catch(()=>console.warn('Registration source unavailable'))
    if (waitUntil) waitUntil(saved)
    else await saved
  } catch { console.warn('Registration source unavailable') }
}

async function signIn(ctx, input, previous, name, context) {
  const { db, cohort, email, now, mailer } = ctx
  const register = input.action === 'register'
  const changes = []
  let id, salt
  const key = input.createRecoveryKey ? randomHex(32) : null
  if (register) {
    id = crypto.randomUUID()
    salt = randomHex(16)
    const verifier = await credential(input.proof, salt)
    changes.push(db.prepare(
      'INSERT INTO account_users(id,cohort,email,salt,verifier) VALUES (?,?,?,?,?) ' +
      'ON CONFLICT(cohort,email) DO NOTHING'
    ).bind(id, cohort, email, salt, verifier))
    if (key) changes.push(db.prepare(
      'INSERT INTO account_security(user_id,recovery_hash) SELECT id,? FROM account_users WHERE id=? AND salt=?'
    ).bind(await recoveryHash(cohort, email, key), id, salt))
  } else {
    const row = await db.prepare(
      'SELECT id,salt,verifier,version FROM account_users WHERE cohort=? AND email=?'
    ).bind(cohort, email).first()
    const valid = await credential(input.proof, row?.salt ?? randomHex(16), row?.verifier ?? '0'.repeat(64))
    if (!valid || row?.version !== 1) return fail(401, 'invalid_credentials')
    id = row.id
    salt = row.salt
  }

  // Check the exact credential generation again inside the transaction.
  // A concurrent reset must not leave a session for the old password.
  const next = randomHex(32)
  const hash = await digest(next)
  changes.push(db.prepare(
    'INSERT INTO account_sessions(token_hash,user_id,expires_at) ' +
    'SELECT ?,id,? FROM account_users WHERE id=? AND cohort=? AND salt=? AND version=1'
  ).bind(hash, now + sessionSeconds, id, cohort, salt))
  if (previous) changes.push(db.prepare(
    'DELETE FROM account_sessions WHERE token_hash=? AND EXISTS ' +
    '(SELECT 1 FROM account_users WHERE id=account_sessions.user_id AND cohort=?) ' +
    'AND EXISTS (SELECT 1 FROM account_sessions WHERE token_hash=?)'
  ).bind(previous, cohort, hash))
  changes.push(db.prepare(sessionQuery).bind(hash, now, cohort))
  const result = await db.batch(changes)
  const user = result.at(-1).results[0]
  if (!user) return register ? fail(409, 'registration_unavailable') : fail(401, 'invalid_credentials')
  if (register) await noteSignup(context, user.id, cohort)
  return reply(register ? 201 : 200, status(user, !!mailer, key), cookie(name, next))
}

async function account(context) {
  const { request, env } = context
  const db = env.LIST
  const url = new URL(request.url)
  const read = request.method === 'GET'
  if (!read && request.method !== 'POST') return fail(405, 'invalid_input', { Allow: 'GET, POST' })
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if (((!read || origin !== null) && origin !== url.origin) || (site && site !== 'same-origin')) {
    return fail(403, 'forbidden')
  }
  if (url.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
    return fail(403, 'forbidden')
  }
  if (!db || !env.SITE_ORIGIN) return fail(503, 'unavailable')

  let input = {}
  if (!read) {
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return fail(415, 'invalid_input')
    }
    input = await boundedJson(request)
    if (input === undefined) return fail(413, 'invalid_input')
    if (!input || typeof input.action !== 'string' || !Object.hasOwn(fields, input.action) ||
        ('test' in input && typeof input.test !== 'boolean') ||
        ('createRecoveryKey' in input && typeof input.createRecoveryKey !== 'boolean')) {
      return fail(400, 'invalid_input')
    }
    const allowed = ['action', 'test', ...fields[input.action]]
    if (Object.keys(input).some(k => !allowed.includes(k))) return fail(400, 'invalid_input')
  }

  // Existing local drafts on the former Pages origin are keyed by the original
  // account ID. Only that exact deployment may still sign in for export.
  const legacy = env.SITE_ORIGIN === 'https://paperharbor.org' &&
    url.origin === 'https://latex-writing-early-access.pages.dev'
  const cohort = input.test || url.searchParams.get('qa') === '1' ||
    (url.origin !== env.SITE_ORIGIN && !legacy) ? 'test' : 'live'
  const name = '__Host-ph-' + cohort
  const resetName = '__Host-ph-reset-' + cohort
  const previous = await cookieHash(request, name)
  const now = Math.floor(Date.now() / 1000)
  const mailer = accountMailer(env, url, cohort)
  const { action } = input
  const needsSession = ['requestVerification','verifyEmail','generateRecoveryKey','revokeRecoveryKey'].includes(action)
  const user = (read || needsSession) && previous
    ? await db.prepare(sessionQuery).bind(previous, now, cohort).first() : null
  const google = googleEnabled(env, url, cohort)
  if (read) {
    const data = status(user, !!mailer)
    if (google && (env.GOOGLE_ROLLOUT !== 'preview' || request.headers.get('X-PaperHarbor-Preview') === 'google')) {
      data.googleAvailable = true
    }
    if (google && user) {
      const link = await db.prepare('SELECT initial_salt FROM account_google WHERE user_id=?').bind(user.id).first()
      data.user.googleLinked = !!link
      data.user.googleOnly = link?.initial_salt === user.salt
    }
    return reply(200, data, !user && previous ? cookie(name, '') : {})
  }
  if (action === 'googleStart' || action === 'googleFinish') {
    if (!google) return fail(403, 'forbidden')
    const blocked = await limit(db, request, cohort, null, now, action)
    if (blocked) return blocked
    if (action === 'googleStart') {
      const flow = await beginGoogle(env, now)
      return reply(200, { url: flow.url }, { 'Set-Cookie': flow.cookie })
    }
    try {
      const result = await finishGoogle({ env, request, input, now, previous })
      if (result.created) await noteSignup(context, result.userId, cohort)
      const response = reply(200, { created: result.created, userId: result.userId }, cookie(name, result.token))
      response.headers.append('Set-Cookie', result.clear)
      return response
    } catch (e) {
      if (['link_required','account_conflict'].includes(e?.message)) return fail(409, e.message)
      return fail(401, 'unavailable')
    }
  }
  if (needsSession && !user) return fail(401, 'sign_in_required')
  if (action === 'logout') {
    if (previous) await db.prepare(
      'DELETE FROM account_sessions WHERE token_hash=? AND EXISTS ' +
      '(SELECT 1 FROM account_users WHERE id=account_sessions.user_id AND cohort=?)'
    ).bind(previous, cohort).run()
    return reply(200, status(null, !!mailer), cookie(name, ''))
  }

  const email = user?.email ?? (typeof input.email === 'string' ? input.email.trim().toLowerCase() : '')
  const reset = action === 'resetPassword'
  const send = action === 'requestReset' || action === 'requestVerification'
  const useKey = reset && 'recoveryKey' in input
  const key = useKey && typeof input.recoveryKey === 'string' ? input.recoveryKey.replace(/[-\s]/g, '').toLowerCase() : ''
  const needsCode = action === 'verifyEmail' || (reset && !useKey)
  if (!validEmail(email) ||
      (fields[action].includes('proof') && (typeof input.proof !== 'string' || !validProof.test(input.proof))) ||
      (useKey && ('code' in input || !validProof.test(key))) ||
      (needsCode && (typeof input.code !== 'string' || !/^[0-9]{8}$/.test(input.code)))) {
    return fail(422, 'invalid_input')
  }
  if ((send || needsCode) && !mailer) return fail(503, 'mail_unavailable')

  const group = send ? 'send' : needsCode ? 'code' : reset ? 'recovery' : ''
  const blocked = await limit(db, request, cohort, email, now, group)
  if (blocked) return blocked
  const ctx = { db, cohort, email, now, mailer, secret: env.ACCOUNT_CODE_SECRET }
  if (send) {
    if (action === 'requestVerification') {
      // This session is authenticated. Wait for provider acceptance so the
      // writer never waits for a code when submission has already failed.
      const issue = await issueCode(ctx, 'verify', previous).catch(() => 'unavailable')
      return issue ? fail(503, 'mail_unavailable', { 'X-Delivery-Status': issue }) : reply(202, {})
    }
    const token = randomHex(32)
    const binding = await digest(token)
    // No account lookup or provider latency on the public request path.
    // Pages supports waitUntil. Tests without it await the local mailbox.
    const delivery = issueCode(ctx, 'reset', binding).catch(() => {})
    if (context.waitUntil) context.waitUntil(delivery)
    else await delivery
    return reply(202, {}, cookie(resetName, token, windowSeconds))
  }
  if (action === 'verifyEmail') return verifyEmail(ctx, user, previous, input.code)
  if (reset) {
    const binding = key ? null : await cookieHash(request, resetName)
    if (!key && !binding) return fail(400, 'invalid_code')
    return resetPassword(ctx, input, key, binding, resetName)
  }
  if (needsSession) return manageKey(ctx, user, previous, input)
  return signIn(ctx, input, previous, name, context)
}

export async function onRequest(context) {
  try {
    return await account(context)
  } catch {
    return fail(503, 'unavailable')
  }
}
