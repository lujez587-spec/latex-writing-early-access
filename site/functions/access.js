const configured = (value, prefix) => typeof value === 'string' && value.startsWith(prefix + '_') &&
  /^[A-Z]+_[A-Za-z0-9]{22}$/.test(value)

// Scope includes the environment and the exact plan. Switching modes or
// misconfiguring the gateway cannot turn a test purchase into a live grant.
export const billingKey = env => env.WAFFO_MODE === 'test' ? env.WAFFO_TEST_PRIVATE_KEY : env.WAFFO_PRIVATE_KEY

export function billingScope(env, user) {
  const mode = env.WAFFO_MODE
  if (env.VAULT_ENABLED !== '1' || env.VAULT_MODE !== 'invite' ||
      env.SITE_ORIGIN !== 'https://paperharbor.org' || !['test','prod'].includes(mode) ||
      !configured(env.WAFFO_STORE_ID, 'STO') || !configured(env.WAFFO_PRODUCT_ID, 'PROD') ||
      !configured(env.WAFFO_MERCHANT_ID, 'MER') || !billingKey(env)?.trim() ||
      (mode === 'test' && !env.WAFFO_TEST_USER_ID) ||
      (user && (user.cohort !== 'live' || user.emailVerified !== true ||
        (mode === 'test' && env.WAFFO_TEST_USER_ID !== user.id)))) return null
  return [mode, env.WAFFO_MERCHANT_ID, env.WAFFO_STORE_ID, env.WAFFO_PRODUCT_ID].join('/')
}

export async function access(env, user) {
  const scope = billingScope(env, user)
  const row = await env.LIST.prepare(
    'SELECT expires_at FROM solo_access WHERE user_id=?'
  ).bind(user.id).first()
  let until = Number.isSafeInteger(row?.expires_at) ? row.expires_at : 0
  let managed = false
  if (scope) {
    const paid = await env.LIST.prepare(
      'SELECT expires_at,managed FROM solo_subscriptions WHERE scope=? AND user_id=?'
    ).bind(scope, user.id).first()
    managed = paid?.managed === 1
    if (Number.isSafeInteger(paid?.expires_at)) until = Math.max(until, paid.expires_at)
  }
  return { active: until > Math.floor(Date.now()/1000), until, managed }
}
