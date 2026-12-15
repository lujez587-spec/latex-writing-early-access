// Used only when Cloudflare is selected. A Formspree build posts directly to Formspree.
import {plans, offers, heardFrom, channels, validCampaign} from '../../growth-config.js'
const choices = new Set(['', ...plans])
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
  const channel = fields.get('channel') ?? 'other'
  const campaign = fields.get('campaign') ?? ''
  const heard = fields.get('heard_from') ?? ''
  // Only an explicit confirmation for the exact offer on screen is counted.
  const intent = fields.get('intent') ?? ''
  if (['email','source','channel','campaign','heard_from','plan','intent'].some(key => fields.getAll(key).length > 1) ||
      !channels.has(channel) || !validCampaign(campaign) || !heardFrom.has(heard) ||
      (intent !== '' && (!Object.hasOwn(offers,plan) || intent !== offers[plan]))) return reply(422)
  if (typeof email !== 'string' || email.length > 254 ||
      !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email.trim()) ||
      !choices.has(plan) || !['homepage','guide','internal-test'].includes(source)) return reply(422)
  const kind = plan === 'private' ? 'private-inquiry' : 'waitlist'
  const cohort = origin !== env.SITE_ORIGIN || source === 'internal-test' ? 'test' : 'live'
  if (origin !== env.SITE_ORIGIN && source !== 'internal-test') return reply(403)
  try {
    const address = email.trim().toLowerCase()
    const signal = intent ? 'paid-intent' : kind
    await env.LIST.batch([
      env.LIST.prepare(
        'INSERT INTO requests(cohort,email,kind,plan,source) VALUES (?,?,?,?,?) ' +
        'ON CONFLICT(cohort,email,kind) DO NOTHING'
      ).bind(cohort,address,kind,plan,source),
      env.LIST.prepare(
        'INSERT INTO lead_signals(cohort,email,signal,plan,channel,campaign,heard_from,offer) ' +
        'VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(cohort,email,signal,plan) DO UPDATE SET ' +
        "heard_from=excluded.heard_from WHERE lead_signals.heard_from='' AND excluded.heard_from<>''"
      ).bind(cohort,address,signal,plan,channel,campaign,heard,intent)
    ])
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
