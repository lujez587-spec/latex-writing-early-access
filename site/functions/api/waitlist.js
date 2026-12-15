// Used only when Cloudflare is selected. A Formspree build posts directly to Formspree.
const choices = new Set(['', 'self-hosted', 'hosted-free', 'solo', 'team', 'private'])
export async function onRequest({ request, env }) {
  const reply = status => Response.json({ ok: status === 200 }, {
    status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  })
  if (request.method !== 'POST') return reply(405)
  if (!env.LIST || env.SIGNUPS !== 'open') return reply(404)
  const { origin } = new URL(request.url)
  if (request.headers.get('Origin') !== origin) return reply(403)
  const length = Number(request.headers.get('Content-Length'))
  if (!length || length > 4096) return reply(413)
  const fields = await request.formData().catch(() => null)
  if (!fields || fields.get('_gotcha')) return reply(400)
  const email = fields.get('email')
  const plan = fields.get('plan') ?? ''
  const source = fields.get('source') ?? 'homepage'
  if (typeof email !== 'string' || email.length > 254 ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email.trim()) ||
      !choices.has(plan) || !['homepage','guide','internal-test'].includes(source)) return reply(422)
  const kind = plan === 'private' ? 'private-inquiry' : 'waitlist'
  const cohort = origin !== env.SITE_ORIGIN || source === 'internal-test' ? 'test' : 'live'
  if (origin !== env.SITE_ORIGIN && source !== 'internal-test') return reply(403)
  try {
    await env.LIST.prepare(
      'INSERT INTO requests(cohort,email,kind,plan,source) VALUES (?,?,?,?,?) ' +
      'ON CONFLICT(cohort,email,kind) DO NOTHING'
    ).bind(cohort, email.trim().toLowerCase(), kind, plan, source).run()
  } catch {
    return reply(503)
  }
  // New and existing addresses receive the same reply.
  if (request.headers.get('Accept')?.includes('text/html')) {
    return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Request received | PaperHarbor</title><h1>Request received</h1><p>Thank you for your interest.</p><a href="/">Back to PaperHarbor</a></html>', {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
    })
  }
  return reply(200)
}
