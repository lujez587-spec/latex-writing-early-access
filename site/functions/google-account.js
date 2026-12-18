import { digest, hex } from './session.js'

const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)))
const lifetime = 7 * 24 * 3600

// Accept only addresses the existing password/reset endpoint can handle.
function identity(claims) {
  const { sub, email, hd, email_verified } = claims ?? {}
  if (typeof sub !== 'string' || !/^[!-~]{1,255}$/.test(sub) ||
      email_verified !== true || typeof email !== 'string' || !/^[!-~]{1,254}$/.test(email)) {
    throw new Error('invalid_identity')
  }
  const [local, host, ...rest] = email.toLowerCase().split('@')
  if (!local || local.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
      rest.length || !host?.includes('.') ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error('invalid_identity')
  }
  const authoritative = host === 'gmail.com' || (typeof hd === 'string' && hd.toLowerCase() === host)
  return { sub, email: email.toLowerCase(), authoritative }
}

// An active browser session cannot be used to attach or switch to a different
// account. Neither an expired cookie nor a QA session grants any authority.
const compatible = `NOT EXISTS (
  SELECT 1 FROM account_sessions s JOIN account_users old ON old.id=s.user_id
  WHERE s.token_hash=? AND s.expires_at>? AND old.cohort='live' AND old.email<>?
)`

// The caller has already verified Google's signature, issuer, audience,
// expiration and nonce. All local decisions share one D1 transaction.
export async function googleAccount({ db, claims, previous = null, now }) {
  const { sub, email, authoritative } = identity(claims)
  const browser = [previous, now, email]
  const id = crypto.randomUUID()
  const token = randomHex(32)
  const hash = await digest(token)
  const result = await db.batch([
    // Random verifier with no corresponding known password. The regular
    // email reset flow can replace it with a real credential.
    db.prepare(`INSERT INTO account_users(id,cohort,email,salt,verifier)
      SELECT ?,'live',?,?,?
      WHERE NOT EXISTS (SELECT 1 FROM account_google WHERE sub=?) AND ${compatible}
      ON CONFLICT(cohort,email) DO NOTHING`)
      .bind(id, email, randomHex(16), randomHex(32), sub, ...browser),

    // Never promote an existing account, even when Google owns the domain.
    db.prepare(`INSERT INTO account_security(user_id,verified_at)
      SELECT id,? FROM account_users WHERE id=? AND ?=1`)
      .bind(now, id, Number(authoritative)),

    db.prepare(`INSERT INTO account_google(sub,user_id,linked_at,initial_salt,provisional_salt)
      SELECT ?,u.id,?,CASE WHEN u.id=? THEN u.salt END,CASE WHEN ?=0 THEN u.salt END
      FROM account_users u LEFT JOIN account_security a ON a.user_id=u.id
      WHERE u.cohort='live' AND u.email=? AND u.version=1 AND ${compatible}
        AND (u.id=? OR (?=1 AND a.verified_at IS NOT NULL AND
          (?=1 OR EXISTS (SELECT 1 FROM account_sessions s
            WHERE s.user_id=u.id AND s.token_hash=? AND s.expires_at>?))))
      ON CONFLICT DO NOTHING`)
      .bind(sub, now, id, Number(authoritative), email, ...browser, id, Number(authoritative),
        Number(email.endsWith('@gmail.com')), previous, now),

    // An existing subject can only ever reach its original owner. Fail
    // closed on address changes, reassignment or a recovered provisional link.
    db.prepare(`INSERT INTO account_sessions(token_hash,user_id,expires_at)
      SELECT ?,u.id,? FROM account_google g JOIN account_users u ON u.id=g.user_id
      WHERE g.sub=? AND u.cohort='live' AND u.email=? AND u.version=1 AND ${compatible}
        AND ((g.provisional_salt IS NULL AND ?=1) OR g.provisional_salt=u.salt)
      RETURNING user_id`).bind(hash, now + lifetime, sub, email, ...browser, Number(authoritative)),

    db.prepare(`DELETE FROM account_sessions WHERE token_hash=? AND user_id=(
      SELECT user_id FROM account_sessions WHERE token_hash=?
    )`).bind(previous, hash),

    // Only distinguish a blocked link when both identifiers are compatible.
    db.prepare(`SELECT 1 FROM account_users u WHERE u.cohort='live' AND u.email=?
      AND u.version=1 AND ${compatible}
      AND NOT EXISTS (SELECT 1 FROM account_google WHERE sub=? AND user_id<>u.id)
      AND NOT EXISTS (SELECT 1 FROM account_google WHERE user_id=u.id AND sub<>?)`)
      .bind(email, ...browser, sub, sub)
  ])
  const session = result[3].results[0]
  if (!session) throw new Error(result[5].results.length ? 'link_required' : 'account_conflict')
  return { token, userId: session.user_id, created: session.user_id === id }
}
