const limit = 16 * 1024 * 1024 + 32
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin'
}
const reply = (status, data, extra) => Response.json({ ok: status < 400, ...data },
  { status, headers: { ...headers, ...extra } })
const fail = (status, error, extra) => reply(status, { error }, extra)
const now = () => Math.floor(Date.now() / 1000)
const active = plan => plan.active === true && Number.isSafeInteger(plan.until) && plan.until > now()
const key = (owner, id) => 'vault/v1/' + owner + '/' + id
const checksum = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('')
const head = "COALESCE((SELECT id FROM vault_snapshots WHERE user_id=? AND state='ready' ORDER BY seq DESC LIMIT 1),'none')"

// The server can check framing and storage integrity only. The client verifies the GCM tag.
async function envelope(request) {
  const declared = request.headers.get('Content-Length')
  if (declared !== null && !/^\d+$/.test(declared)) return fail(400, 'invalid_snapshot')
  if (Number(declared) > limit) return fail(413, 'too_large')
  if (!request.body) return fail(400, 'invalid_snapshot')
  const reader = request.body.getReader()
  const bytes = new Uint8Array(declared === null ? limit : Number(declared))
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (size + value.length > bytes.length) {
      await reader.cancel()
      return fail(413, 'too_large')
    }
    bytes.set(value, size)
    size += value.length
  }
  if ((declared !== null && size !== bytes.length) || size < 32 ||
      bytes[0] !== 80 || bytes[1] !== 72 || bytes[2] !== 66 || bytes[3] !== 49) {
    return fail(400, 'invalid_snapshot')
  }
  return bytes.subarray(0, size)
}

// Never drop a tombstone before R2 confirms deletion. Repeating either operation is safe.
async function purge(db, bucket, objects) {
  if (!objects.length) return
  await bucket.delete(objects.map(row => key(row.user_id, row.id)))
  await db.batch(objects.map(row => db.prepare(
    "DELETE FROM vault_snapshots WHERE user_id=? AND id=? AND state='trash'"
  ).bind(row.user_id, row.id)))
}

// Bounded retries on later vault traffic, even when the original owner stops signing in.
// Allow time for a put with an unknown outcome to settle before reclaiming it.
async function collect(db, bucket) {
  const rows = await db.prepare(
    "UPDATE vault_snapshots SET state='trash' WHERE seq IN (" +
    "SELECT seq FROM vault_snapshots WHERE state='trash' OR (state='pending' AND created<=?) " +
    'ORDER BY created LIMIT 12) RETURNING user_id,id'
  ).bind(now() - 3600).all()
  await purge(db, bucket, rows.results)
}

async function upload(request, env, user, auth) {
  const { LIST: db, VAULT: bucket } = env
  const owner = user.id
  const expected = request.headers.get('If-Match')
  if (expected !== 'none' && !uuid.test(expected)) return fail(409, 'conflict')
  if (request.headers.get('Content-Type')?.toLowerCase() !== 'application/octet-stream' ||
      request.headers.has('Content-Encoding')) return fail(415, 'invalid_snapshot')
  if (!active(await auth.access(env, user))) return fail(403, 'inactive')
  const slot = await db.prepare(
    'INSERT INTO vault_writes(user_id,attempts,expires) VALUES (?,1,unixepoch()+600) ' +
    'ON CONFLICT(user_id) DO UPDATE SET attempts=CASE WHEN expires<=unixepoch() THEN 1 ELSE attempts+1 END,' +
    'expires=CASE WHEN expires<=unixepoch() THEN excluded.expires ELSE expires END ' +
    'WHERE expires<=unixepoch() OR attempts<12 RETURNING attempts'
  ).bind(owner).first()
  if (!slot) return fail(429, 'rate_limited', { 'Retry-After': '600' })
  const bytes = await envelope(request)
  if (bytes instanceof Response) return bytes

  const id = crypto.randomUUID()
  const sha256 = await checksum(bytes)
  const reserved = await db.prepare(
    "INSERT INTO vault_snapshots(id,user_id,created,bytes,sha256,state) SELECT ?,?,unixepoch(),?,?,'pending' " +
    'WHERE ?=' + head + ' RETURNING id'
  ).bind(id, owner, bytes.length, sha256, expected, owner).first()
  if (!reserved) return fail(409, 'conflict')
  const stored = await bucket.put(key(owner, id), bytes, { sha256 })
  if (stored?.size !== bytes.length) return fail(503, 'unavailable')

  // A slow upload can outlive the session, entitlement or base snapshot. No unconditional
  // R2 rollback on a D1 timeout: the transaction may actually have committed.
  const current = await auth.member(request, env)
  const valid = current?.id === owner && current.cohort === user.cohort && current.emailVerified === true
  const plan = valid && await auth.access(env, current)
  const allowed = valid && active(plan)
  const [published] = await db.batch([
    db.prepare("UPDATE vault_snapshots SET state='ready' WHERE user_id=? AND id=? AND state='pending' " +
      'AND ?>unixepoch() AND ?=' + head + ' RETURNING id')
      .bind(owner, id, allowed ? plan.until : 0, expected, owner),
    db.prepare("UPDATE vault_snapshots SET state='trash' WHERE user_id=? AND " +
      "((id=? AND state='pending') OR seq IN (SELECT seq FROM vault_snapshots " +
      "WHERE user_id=? AND state='ready' ORDER BY seq DESC LIMIT -1 OFFSET 5))").bind(owner, id, owner)
  ])
  await collect(db, bucket).catch(() => {})
  if (!valid) return fail(401, 'unauthorized')
  if (!published.results.length) return allowed && active(plan) ? fail(409, 'conflict') : fail(403, 'inactive')
  return reply(201, { id })
}

async function vault({ request, env }, auth) {
  const { LIST: db, VAULT: bucket } = env
  if (env.VAULT_ENABLED !== '1' || !env.SITE_ORIGIN || !db?.prepare || !db.batch ||
      !bucket?.get || !bucket.put || !bucket.delete) return fail(503, 'unavailable')
  const url = new URL(request.url)
  const method = request.method
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if (!['GET','POST','DELETE'].includes(method)) return fail(405, 'invalid_input', { Allow: 'GET, POST, DELETE' })
  if (((method !== 'GET' || origin !== null) && origin !== url.origin) || (site && site !== 'same-origin') ||
      (url.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname))) {
    return fail(403, 'forbidden')
  }
  const user = await auth.member(request, env)
  if (!user) return fail(401, 'unauthorized')
  if (user.emailVerified !== true) return fail(403, 'unverified')
  if (request.headers.get('X-PaperHarbor-Owner') !== user.id) return fail(403, 'owner_mismatch')
  const ids = url.searchParams.getAll('id')
  const id = ids[0]
  if (ids.length > 1 || (ids.length && (!uuid.test(id) || method === 'POST')) ||
      (method === 'DELETE' && !id)) return fail(400, 'invalid_input')

  if (method === 'POST') return upload(request, env, user, auth)
  if (method === 'DELETE') {
    const row = await db.prepare(
      "UPDATE vault_snapshots SET state='trash' WHERE user_id=? AND id=? AND state IN ('ready','trash') RETURNING user_id,id"
    ).bind(user.id, id).first()
    if (!row) return fail(404, 'not_found')
    await purge(db, bucket, [row])
    return reply(200, { id })
  }
  if (id) {
    const row = await db.prepare(
      "SELECT bytes,sha256 FROM vault_snapshots WHERE user_id=? AND id=? AND state='ready'"
    ).bind(user.id, id).first()
    if (!row) return fail(404, 'not_found')
    const object = await bucket.get(key(user.id, id))
    if (!object || object.size !== row.bytes || object.size > limit) return fail(502, 'corrupt')
    const bytes = await object.arrayBuffer()
    if (bytes.byteLength !== row.bytes || await checksum(bytes) !== row.sha256) return fail(502, 'corrupt')
    return new Response(bytes, { headers: { ...headers, 'Content-Type': 'application/octet-stream' } })
  }
  const plan = await auth.access(env, user)
  const rows = await db.prepare(
    "SELECT id,created,bytes FROM vault_snapshots WHERE user_id=? AND state='ready' ORDER BY seq DESC LIMIT 5"
  ).bind(user.id).all()
  await collect(db, bucket).catch(() => {})
  return reply(200, { snapshots: rows.results, active: active(plan), until: plan.until })
}

export async function handleVault(context, auth) {
  try {
    return await vault(context, auth)
  } catch {
    return fail(503, 'unavailable')
  }
}
