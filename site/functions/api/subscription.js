import { member } from '../member.js'
import { access, billingScope } from '../access.js'
import { checkoutAttempt, flushPayments } from '../solo-metrics.js'
import { checkoutReady, gateway, hostedLink, rawBody, reconcile, subscription } from '../pancake.js'

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer'
}
const fail = (status, error) => Response.json({ ok: false, error }, { status, headers })
const ok = data => Response.json({ ok: true, ...data }, { headers })

async function handle({ request, env, waitUntil }) {
  const get = request.method === 'GET'
  if (!get && request.method !== 'POST') return fail(405, 'invalid_input')
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if (((!get || origin !== null) && origin !== env.SITE_ORIGIN) || (site && site !== 'same-origin')) {
    return fail(403, 'forbidden')
  }
  // Explain the next step before asking a visitor to create an account.
  // Expose only availability, without reading any account or order.
  if (get && new URL(request.url).search === '?availability=1') {
    const checkout = env.WAFFO_MODE === 'prod' && await checkoutReady(env, billingScope(env))
    return ok({ checkout, canNotify: !checkout && env.SIGNUPS === 'open' })
  }
  const user = await member(request, env)
  if (!user) return fail(401, 'unauthorized')
  if (!user.emailVerified) return fail(403, 'unverified')
  if (request.headers.get('X-PaperHarbor-Owner') !== user.id) return fail(403, 'owner_mismatch')
  const scope = billingScope(env, user)
  const notificationsOpen = user.cohort === 'live' && env.SIGNUPS === 'open' &&
    env.SITE_ORIGIN === 'https://paperharbor.org'
  const status = async () => {
    const state = await access(env, user)
    const available = state.managed || (!state.active && await checkoutReady(env, scope))
    const row = available && !state.managed ? await subscription(env.LIST, scope, user.id) : null
    const checkoutUntil = row?.checkout_until > Math.floor(Date.now()/1000) ? row.checkout_until : 0
    return ok({ available, canNotify: notificationsOpen && !available && !state.active, checkoutUntil, ...state })
  }
  if (get) return status()
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return fail(400, 'invalid_input')
  let input
  try {
    input = JSON.parse(await rawBody(request, 256))
  } catch {
    return fail(400, 'invalid_input')
  }
  const action = input?.action
  if (!['checkout','portal','refresh','notify'].includes(action) || Object.keys(input).length !== 1) {
    return fail(400, 'invalid_input')
  }

  const db = env.LIST
  if (action === 'notify') {
    const state = await access(env, user)
    if (!notificationsOpen || state.active || state.managed || await checkoutReady(env,scope)) {
      return fail(409, 'unavailable')
    }
    // Resolve the address server-side. Never subscribe a browser-supplied email.
    const source = " FROM account_users u JOIN account_security a ON u.id=a.user_id WHERE u.id=? AND u.cohort='live' AND a.verified_at IS NOT NULL"
    const statements = [
      "INSERT INTO requests(cohort,email,kind,plan,source) SELECT u.cohort,u.email,'waitlist','solo','writer'" + source +
        ' ON CONFLICT(cohort,email,kind) DO NOTHING',
      "INSERT INTO lead_signals(cohort,email,signal,plan,channel) SELECT u.cohort,u.email,'waitlist','solo','writer'" + source +
        ' ON CONFLICT(cohort,email,signal,plan) DO NOTHING'
    ]
    await db.batch(statements.map(query=>db.prepare(query).bind(user.id)))
    return ok({ notified:true })
  }
  if (!scope) return fail(503, 'unavailable')
  const checkout = action === 'checkout'
  if (checkout) {
    if (request.headers.get('X-PaperHarbor-Billing-Mode') !== env.WAFFO_MODE) return fail(409, 'billing_changed')
    if (!await checkoutReady(env,scope)) return fail(503, 'unavailable')
    await db.prepare('INSERT INTO solo_subscriptions(scope,user_id,buyer,reference) VALUES(?,?,?,?) ' +
      'ON CONFLICT(scope,user_id) DO NOTHING').bind(scope, user.id, crypto.randomUUID(), crypto.randomUUID()).run()
  }
  const row = await subscription(db, scope, user.id)
  if (!row) return action === 'refresh' ? status() : fail(409, 'no_subscription')
  const claimed = await db.prepare('UPDATE solo_subscriptions SET request_after=unixepoch()+4 ' +
    'WHERE reference=? AND request_after<=unixepoch() RETURNING *').bind(row.reference).first()
  if (!claimed) return fail(429, 'rate_limited')
  const client = gateway(env)
  const fresh = await reconcile(env, client, claimed, checkout)
  if (waitUntil) waitUntil(flushPayments(env))
  if (action === 'refresh') return status()
  const confirmed = await member(request, env, { includeEmail: checkout })
  if (confirmed?.id !== user.id || !confirmed.emailVerified) return fail(401, 'unauthorized')
  if (checkout) {
    if (fresh.managed || (await access(env, user)).active) return fail(409, 'already_subscribed')
    // Reserve before creating a bearer URL. Do not cache or persist it. Keep
    // the reservation through a timeout with an uncertain gateway outcome.
    const reserved = await db.prepare('UPDATE solo_subscriptions SET checkout_until=unixepoch()+320 ' +
      'WHERE reference=? AND managed=0 AND revision=? AND checkout_until<=unixepoch() RETURNING reference')
      .bind(row.reference, fresh.revision).first()
    if (!reserved) return fail(409, 'checkout_pending')
  } else if (!fresh.managed) return fail(409, 'no_subscription')
  const attempt = checkout ? await checkoutAttempt(env,request,row.reference,waitUntil) : undefined
  const url = await hostedLink(env, client, fresh, checkout, confirmed.email, attempt)
  const current = await member(request, env)
  if (current?.id !== user.id || !current.emailVerified) return fail(401, 'unauthorized')
  return ok({ url })
}

export async function onRequest(context) {
  try {
    return await handle(context)
  } catch {
    return fail(503, 'unavailable')
  }
}
