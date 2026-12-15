// Only the production origin can select a real provider. The local test
// mailbox must be supplied by the test harness, never by an HTTP parameter.
export function accountMailer(env, url, cohort) {
  if (typeof env.ACCOUNT_CODE_SECRET !== 'string' || env.ACCOUNT_CODE_SECRET.trim().length < 32) return null
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return cohort === 'test' && typeof env.ACCOUNT_TEST_MAILBOX === 'function'
      ? env.ACCOUNT_TEST_MAILBOX : null
  }
  if (cohort !== 'live' || url.origin !== env.SITE_ORIGIN || url.protocol !== 'https:') return null
  const from = env.ACCOUNT_MAIL_FROM?.trim()
  const postmark = env.POSTMARK_SERVER_TOKEN?.trim()
  const resend = env.RESEND_API_KEY?.trim()
  if (!from || (!postmark && !resend)) return null

  return async ({ email, code, purpose }) => {
    const reset = purpose === 'reset'
    const subject = reset ? 'Reset your PaperHarbor password' : 'Verify your PaperHarbor email'
    const text = subject + '\n\nEnter this code in the browser where you requested it: ' + code +
      '\n\nIt expires in 10 minutes. Never share this code. ' +
      'If you did not make this request, ignore this email.'
    const response = await fetch(postmark ? 'https://api.postmarkapp.com/email' : 'https://api.resend.com/emails', {
      // This workerd version only supports manual or follow. Reject 3xx
      // below. Never forward credentials to another URL.
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        ...(postmark ? { 'X-Postmark-Server-Token': postmark } : { Authorization: 'Bearer ' + resend })
      },
      body: JSON.stringify(postmark
        ? { From: from, To: email, Subject: subject, TextBody: text, TrackOpens: false, TrackLinks: 'None' }
        : { from, to: [email], subject, text })
    })
    const receipt = await response.json().catch(() => null)
    if (!response.ok || !receipt || (postmark ? receipt.ErrorCode !== 0 || !receipt.MessageID : !receipt.id)) {
      // Only numeric status values are safe. Providers can echo the recipient
      // or other personal details in their error messages.
      const reason = Number.isSafeInteger(receipt?.ErrorCode) ? receipt.ErrorCode : 0
      throw Object.assign(new Error('Mail unavailable'), { deliveryStatus: response.status + '-' + reason })
    }
  }
}
