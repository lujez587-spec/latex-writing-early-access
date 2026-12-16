// A time-limited Solo grant is controlled by the operator. No client-supplied
// plan, URL parameter or waitlist entry can create an entitlement.
export async function access(env, user) {
  const row = await env.LIST.prepare(
    'SELECT expires_at FROM solo_access WHERE user_id=?'
  ).bind(user.id).first()
  const until = Number.isSafeInteger(row?.expires_at) ? row.expires_at : 0
  return { active: until > Math.floor(Date.now()/1000), until }
}
