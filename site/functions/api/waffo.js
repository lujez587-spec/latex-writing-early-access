import { verifyWebhook } from '@waffo/pancake-ts'
import { billingScope } from '../access.js'
import { flushPayments, matchAttempt, recordReversal } from '../solo-metrics.js'
import { cents, gateway, rawBody, reconcile, reversedOrder } from '../pancake.js'

const reply = status => new Response(status === 200 ? 'OK' : 'Rejected', {
  status, headers: { 'Cache-Control': 'no-store' }
})

async function processEvent(env, scope, event, waitUntil) {
  if (event?.mode !== env.WAFFO_MODE || event.storeId !== env.WAFFO_STORE_ID) return reply(403)
  const { eventId, eventType, data } = event
  if (typeof eventId !== 'string' || !eventId || typeof eventType !== 'string') return reply(400)
  const chargeback = ['chargeback.filed','chargeback.updated'].includes(eventType)
  if (!eventType.startsWith('subscription.') && !chargeback && eventType !== 'refund.succeeded') return reply(200)
  const reference = data?.orderMerchantExternalId
  if (typeof reference !== 'string' || !reference) return reply(200)
  const db = env.LIST
  const row = await db.prepare(
    'SELECT s.* FROM solo_subscriptions s JOIN account_users u ON u.id=s.user_id ' +
    "JOIN account_security a ON a.user_id=u.id WHERE s.scope=? AND s.reference=? AND u.cohort='live' AND a.verified_at IS NOT NULL"
  ).bind(scope, reference).first()
  if (!row || (env.WAFFO_MODE === 'test' && row.user_id !== env.WAFFO_TEST_USER_ID)) return reply(200)
  if (data.merchantProvidedBuyerIdentity != null && data.merchantProvidedBuyerIdentity !== row.buyer) return reply(403)
  const refund = eventType === 'refund.succeeded'
  const payment = data.paymentId
  if ((refund || chargeback) && (typeof payment !== 'string' || !payment)) return reply(400)
  async function measure(){
    if(env.WAFFO_MODE!=='prod')return
    if(refund||chargeback)await recordReversal(env,row,event,reversedOrder)
    else await matchAttempt(env,reference,event)
    await flushPayments(env)
  }
  async function complete(){
    if(waitUntil)waitUntil(measure())
    else await measure()
    return reply(200)
  }
  const key = [reference, eventType, eventId]
  if (await db.prepare('SELECT 1 FROM solo_events WHERE reference=? AND event_type=? AND event_id=?')
    .bind(...key).first()) return complete()

  // A signed reversal is sufficient to suspend that payment, even while the
  // API is catching up. Other events can only trigger a signed read.
  const receipt = db.prepare('INSERT OR IGNORE INTO solo_events(reference,event_type,event_id,held_payment) VALUES(?,?,?,?)')
    .bind(...key, chargeback ? payment : null)
  const charged = cents(data.originalChargedAmount ?? data.originalPayment?.total)
  const refunded = cents(data.refundedAmount ?? data.amount)
  if (chargeback || (refund && data.currency === 'USD' && charged && refunded)) {
    const statements = [receipt]
    if (refund) {
      statements.push(
        db.prepare('INSERT OR IGNORE INTO solo_refunds(reference,payment_id,event_id,charged,refunded) VALUES(?,?,?,?,?)')
          .bind(reference, payment, eventId, charged, refunded),
        db.prepare('UPDATE solo_events SET held_payment=? WHERE reference=? AND event_type=? AND event_id=? ' +
          'AND EXISTS(SELECT 1 FROM solo_refunds WHERE reference=? AND payment_id=? ' +
          'GROUP BY payment_id HAVING SUM(refunded)>=MAX(charged))')
          .bind(payment, ...key, reference, payment)
      )
    }
    statements.push(db.prepare('UPDATE solo_subscriptions SET revision=revision+1,expires_at=0 ' +
      'WHERE reference=? AND payment_id=? AND EXISTS(SELECT 1 FROM solo_events WHERE reference=? AND held_payment=?)')
      .bind(reference, payment, reference, payment))
    await db.batch(statements)
  } else {
    const fresh = await reconcile(env, gateway(env), row)
    // Delivery can outrun the query replica. Let Pancake retry a recent
    // successful payment until the matching charge and period are visible.
    const recent = Date.parse(event.timestamp) > Date.now() - 600000
    const positive = ['subscription.activated','subscription.renewed','subscription.recovered',
      'subscription.payment_succeeded'].includes(eventType)
    if (recent && positive && (!fresh.payment_id ||
        (eventType === 'subscription.payment_succeeded' && fresh.payment_id !== payment) ||
        (fresh.expires_at && Date.parse(data.currentPeriodEnd) > fresh.expires_at * 1000))) return reply(503)
    await receipt.run()
  }
  return complete()
}

export async function onRequest({ request, env, waitUntil }) {
  if (request.method !== 'POST') return reply(405)
  const scope = billingScope(env)
  if (!scope || new URL(request.url).origin !== env.SITE_ORIGIN) return reply(503)
  const signature = request.headers.get('X-Waffo-Signature')
  if (!signature) return reply(401)
  let event
  try {
    const body = await rawBody(request, 131072)
    if (body === null) return reply(413)
    event = verifyWebhook(body, signature, { environment: env.WAFFO_MODE })
  } catch {
    return reply(401)
  }
  try {
    return await processEvent(env, scope, event, waitUntil)
  } catch {
    return reply(503)
  }
}
