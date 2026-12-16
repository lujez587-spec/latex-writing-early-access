const utf8 = new TextEncoder()
export const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
export const digest = async text => hex(await crypto.subtle.digest('SHA-256', utf8.encode(text)))
export const validProof = /^[0-9a-f]{64}$/

export async function cookieHash(request, name) {
  const token = (request.headers.get('Cookie') || '').split(';').map(s => s.trim())
    .find(s => s.startsWith(name + '='))?.slice(name.length + 1)
  return token && validProof.test(token) ? digest(token) : null
}

export const sessionQuery =
  'SELECT u.id,u.email,u.salt,u.verifier,u.version,a.verified_at,a.recovery_hash IS NOT NULL AS has_key ' +
  'FROM account_sessions s JOIN account_users u ON u.id=s.user_id ' +
  'LEFT JOIN account_security a ON a.user_id=u.id WHERE s.token_hash=? AND s.expires_at>? AND u.cohort=?'
