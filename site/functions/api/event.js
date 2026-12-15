const plans = new Set(['self-hosted', 'hosted-free', 'solo', 'team', 'private'])
const sources = new Set(['guide', 'homepage'])

function accept({ event, plan, placement, source }, env) {
  if (!sources.has(source) || (plan !== '' && !plans.has(plan))) return false
  switch (event) {
    case 'pricing_click':
      return plan ? placement === 'plan' : ['header', 'footer', 'hero'].includes(placement)
    case 'article_read':
      return source === 'guide' && !plan && !placement
    case 'waitlist_submit':
      return !placement && env.SIGNUPS === 'open'
    case 'payment_link_click':
      return !placement && !!plan && (env.CHECKOUT_PLANS || '').split(',').includes(plan)
    default:
      return false
  }
}

export async function onRequest({ request, env }) {
  const reply = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
  if (request.method !== 'POST') return reply(405)
  const { origin } = new URL(request.url)
  if (request.headers.get('Origin') !== origin) return reply(403)
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return reply(415)
  const length = Number(request.headers.get('Content-Length'))
  if (!length || length > 300) return reply(413)
  const data = await request.json().catch(() => null)
  if (!data || typeof data !== 'object' || Array.isArray(data)) return reply(400)
  const {event, plan = '', placement = '', source, test = false} = data
  if (Object.keys(data).some(k => !['event','plan','placement','source','test'].includes(k)) ||
      typeof test !== 'boolean' || typeof placement !== 'string' ||
      !accept({event, plan, placement, source}, env)) return reply(400)
  const cohort = test || origin !== env.SITE_ORIGIN ? 'test' : 'live'
  try {
    await env.METRICS.prepare(
      "INSERT INTO daily_counts (day,cohort,event,plan,placement,source) VALUES(date('now'),?,?,?,?,?) " +
      'ON CONFLICT(day,cohort,event,plan,placement,source) DO UPDATE SET total=total+1'
    ).bind(cohort,event,plan,placement,source).run()
    return reply(204)
  } catch {
    return reply(503)
  }
}
