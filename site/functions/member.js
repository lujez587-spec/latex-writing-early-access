import { cookieHash, sessionQuery } from './session.js'

export async function member(request, env, { includeEmail = false } = {}) {
  const url = new URL(request.url)
  const qa = url.searchParams.get('qa') === '1'
  if (env.VAULT_ENABLED !== '1' || url.origin !== env.SITE_ORIGIN || url.protocol !== 'https:') return null
  const test = env.VAULT_MODE === 'test'
  if (test ? !qa || !['localhost','127.0.0.1'].includes(url.hostname) : qa || env.VAULT_MODE !== 'invite') return null
  const cohort = test ? 'test' : 'live'
  const hash = await cookieHash(request, '__Host-ph-' + cohort)
  if (!hash) return null
  const row = await env.LIST.prepare(sessionQuery).bind(hash, Math.floor(Date.now()/1000), cohort).first()
  if (!row) return null
  const user = { id: row.id, emailVerified: row.verified_at != null, cohort }
  if (includeEmail && user.emailVerified) user.email = row.email
  return user
}
