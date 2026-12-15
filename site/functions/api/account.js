const sessionSeconds = 7 * 24 * 3600
const windowSeconds = 600
const utf8 = new TextEncoder()
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)))
const digest = async text => hex(await crypto.subtle.digest('SHA-256', utf8.encode(text)))
const validProof = /^[0-9a-f]{64}$/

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

function cookie(name, token) {
  return { 'Set-Cookie': name + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' +
    (token ? sessionSeconds : 0) }
}

async function account({ request, env }) {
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
    if (!input || !['register','login','logout'].includes(input.action) ||
        ('test' in input && typeof input.test !== 'boolean')) return fail(400, 'invalid_input')
    const keys = input.action === 'logout' ? ['action','test'] : ['action','email','proof','test']
    if (Object.keys(input).some(k => !keys.includes(k))) return fail(400, 'invalid_input')
  }

  const cohort = input.test || url.searchParams.get('qa') === '1' || url.origin !== env.SITE_ORIGIN ? 'test' : 'live'
  const name = '__Host-ph-' + cohort
  const token = (request.headers.get('Cookie') || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(name + '='))?.slice(name.length + 1)
  const previous = token && validProof.test(token) ? await digest(token) : null
  const now = Math.floor(Date.now() / 1000)
  if (read) {
    const user = previous ? await db.prepare(
      'SELECT u.id,u.email FROM account_sessions s JOIN account_users u ON u.id=s.user_id ' +
      'WHERE s.token_hash=? AND s.expires_at>? AND u.cohort=?'
    ).bind(previous, now, cohort).first() : null
    return reply(200, { user }, !user && token ? cookie(name, '') : {})
  }
  if (input.action === 'logout') {
    if (previous) await db.prepare(
      'DELETE FROM account_sessions WHERE token_hash=? AND EXISTS ' +
      '(SELECT 1 FROM account_users WHERE id=account_sessions.user_id AND cohort=?)'
    ).bind(previous, cohort).run()
    return reply(200, { user: null }, cookie(name, ''))
  }

  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  if (!validEmail(email) || typeof input.proof !== 'string' || !validProof.test(input.proof)) {
    return fail(422, 'invalid_input')
  }
  const expiry = now - now % windowSeconds + windowSeconds
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  const [ipSlot, emailSlot] = await Promise.all([
    rateSlot(db, cohort + ':ip:' + ip, expiry, 30),
    rateSlot(db, cohort + ':email:' + email, expiry, 8)
  ])
  const [slot] = await db.batch([
    ipSlot,
    db.prepare('DELETE FROM account_limits WHERE rowid IN ' +
      '(SELECT rowid FROM account_limits WHERE expires_at<=? LIMIT 64)').bind(now),
    db.prepare('DELETE FROM account_sessions WHERE rowid IN ' +
      '(SELECT rowid FROM account_sessions WHERE expires_at<=? LIMIT 32)').bind(now)
  ])
  if (!slot.results.length || !await emailSlot.first()) {
    return fail(429, 'rate_limited', { 'Retry-After': String(expiry - now) })
  }

  const register = input.action === 'register'
  const changes = []
  let id
  if (register) {
    id = crypto.randomUUID()
    const salt = randomHex(16)
    const verifier = await credential(input.proof, salt)
    changes.push(db.prepare(
      'INSERT INTO account_users(id,cohort,email,salt,verifier) VALUES (?,?,?,?,?) ' +
      'ON CONFLICT(cohort,email) DO NOTHING'
    ).bind(id, cohort, email, salt, verifier))
  } else {
    const row = await db.prepare(
      'SELECT id,salt,verifier,version FROM account_users WHERE cohort=? AND email=?'
    ).bind(cohort, email).first()
    const valid = await credential(input.proof, row?.salt ?? randomHex(16), row?.verifier ?? '0'.repeat(64))
    if (!valid || row?.version !== 1) return fail(401, 'invalid_credentials')
    id = row.id
  }

  // A duplicate registration has no row for the freshly generated UUID.
  // In that case neither the new nor the previous session may be changed.
  const next = randomHex(32)
  const hash = await digest(next)
  changes.push(db.prepare(
    'INSERT INTO account_sessions(token_hash,user_id,expires_at) ' +
    'SELECT ?,id,? FROM account_users WHERE id=? AND cohort=? RETURNING user_id'
  ).bind(hash, now + sessionSeconds, id, cohort))
  if (previous) changes.push(db.prepare(
    'DELETE FROM account_sessions WHERE token_hash=? AND EXISTS ' +
    '(SELECT 1 FROM account_users WHERE id=account_sessions.user_id AND cohort=?) ' +
    'AND EXISTS (SELECT 1 FROM account_sessions WHERE token_hash=?)'
  ).bind(previous, cohort, hash))
  const result = await db.batch(changes)
  if (!result[register ? 1 : 0].results.length) {
    return register ? fail(409, 'registration_unavailable') : fail(401, 'invalid_credentials')
  }
  return reply(register ? 201 : 200, { user: { id, email } }, cookie(name, next))
}

export async function onRequest(context) {
  try {
    return await account(context)
  } catch {
    return fail(503, 'unavailable')
  }
}
