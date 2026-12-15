// Version 1. This result can sign in. Never persist, log or send it outside /api/account.
export async function passwordProof(email, password) {
  const utf8 = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', utf8.encode(password.normalize('NFC')),
    'PBKDF2', false, ['deriveBits'])
  const bytes = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', iterations: 600000,
    salt: utf8.encode('PaperHarbor:v1:' + email.trim().toLowerCase())
  }, key, 256)
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}
