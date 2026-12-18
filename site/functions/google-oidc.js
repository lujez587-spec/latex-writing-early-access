import { base64url, createRemoteJWKSet, customFetch, jwtVerify } from 'jose'
import { digest, hex } from './session.js'
import { googleAccount } from './google-account.js'

const origin = 'https://paperharbor.org'
const redirect = origin + '/auth/google/'
const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
  timeoutDuration: 6000, [customFetch]: (url, options) => fetch(url, options)
})
const flowName = '__Host-ph-google'
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const timeout = 600
const cookie = (value, age) =>
  flowName + '=' + value + '; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + age

export function googleEnabled(env, url, cohort) {
  return env.SITE_ORIGIN === origin && url.origin === origin && cohort === 'live' &&
    /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID || '') &&
    typeof env.GOOGLE_CLIENT_SECRET === 'string' && env.GOOGLE_CLIENT_SECRET.length >= 16
}

// The popup only relays a short-lived authorization code. The PKCE verifier
// never leaves the original browser's HttpOnly cookie and the server exchange.
export async function beginGoogle(env, now) {
  const verifier = random()
  const state = random()
  const nonce = await digest('Google sign-in:' + verifier + ':' + state)
  const challenge = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, response_type: 'code', scope: 'openid email',
    redirect_uri: redirect, prompt: 'select_account', state, nonce,
    code_challenge_method: 'S256', code_challenge: challenge
  })
  return { url: url.href, cookie: cookie([now, state, verifier].join('.'), timeout) }
}

export async function finishGoogle({ env, request, input, now, previous }) {
  const value = (request.headers.get('Cookie') || '').split(';').map(v => v.trim())
    .find(v => v.startsWith(flowName + '='))?.slice(flowName.length + 1) || ''
  const parts = /^(\d{10})\.([\da-f]{64})\.([\da-f]{64})$/.exec(value)
  if (!parts || Number(parts[1]) > now || now - Number(parts[1]) >= timeout ||
      parts[2] !== input.state || typeof input.code !== 'string' ||
      !/^[!-~]{1,1200}$/.test(input.code)) throw Error('invalid_flow')
  const verifier = parts[3]
  // This Workers compatibility date only supports manual and follow.
  // Never forward the client secret. Reject all redirects below.
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(10000), redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: input.code, code_verifier: verifier, client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'authorization_code', redirect_uri: redirect
    })
  })
  if (!response.ok) throw Error('exchange')
  const { id_token } = await response.json()
  const { payload } = await jwtVerify(id_token, keys, {
    algorithms: ['RS256'], issuer: ['https://accounts.google.com','accounts.google.com'],
    audience: env.GOOGLE_CLIENT_ID, requiredClaims: ['exp','iat','sub','nonce','email','email_verified'],
    maxTokenAge: '10m', clockTolerance: 5, currentDate: new Date(now * 1000)
  })
  if (payload.aud !== env.GOOGLE_CLIENT_ID ||
      (payload.azp !== undefined && payload.azp !== env.GOOGLE_CLIENT_ID) ||
      payload.nonce !== await digest('Google sign-in:' + verifier + ':' + input.state)) throw Error('invalid_token')
  const result = await googleAccount({db: env.LIST, claims: payload, previous, now})
  return { ...result, clear: cookie('', 0) }
}
