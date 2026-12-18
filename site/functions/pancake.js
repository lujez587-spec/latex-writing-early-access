import { WaffoPancake } from '@waffo/pancake-ts'
import { billingKey } from './access.js'
import { confirmedPayment } from './solo-metrics.js'

export {rawBody} from './raw-body.js'

export function gateway(env) {
  return new WaffoPancake({
    merchantId: env.WAFFO_MERCHANT_ID,
    privateKey: billingKey(env),
    environment: env.WAFFO_MODE,
    fetch: async (url, init) => {
      // Workers implements manual and follow. Reject 3xx below before any
      // signed request could be replayed at a different location.
      const response = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(10000) })
      if (!response.ok) throw Error('gateway_' + response.status)
      return response
    }
  })
}

// The API key, not the SDK environment option, chooses the gateway environment.
// Pancake scopes storeWebhooks by key. Check its testMode even for empty results.
// The checkout reference comes only from our signed create-session call. Unlike
// an email address it cannot be selected or changed by the customer.
const offerFields = `
  store(id: $store) { id prodEnabled storeWebhooks { channel url testMode events } }
  subscriptionProducts(storeId: $store) @include(if: $checkout) {
    id status billingPeriod prices { currency priceInfo { amount } }
  }`
function ordersQuery(history=false){return `query Solo($store: String!, $ref: String!, $checkout: Boolean!) {
  ${offerFields}
  subscriptionOrders(storeId: $store, limit: 10, filter: {
    orderMerchantExternalId: { eq: $ref }${history?'':', status: { in: ["active","canceling","past_due"] }'}
  }) {
    id status orderMerchantExternalId billingPeriod currentPeriodEnd currentPeriodNumber
    subscriptionProduct { id }
    priceSnapshot { currency regularPhase { subtotal total } }
    payments {
      id status periodNumber snapshotAmountDetails { currency subtotal total phase }
      refunds { status pspAmountDetails { amount currency } }
    }
  }
}`}
const lookup=ordersQuery()

const required = ['subscription.activated','subscription.renewed','subscription.canceled','refund.succeeded']
const seven = amount => /^7(?:\.0+)?$/.test(String(amount))
const soloPrice = price => price && (seven(price.subtotal) || seven(price.total))
const usd = currency => currency?.toUpperCase() === 'USD'

// The provider sends display amounts. Sum in cents, without binary rounding.
export function cents(value) {
  const match = /^(\d{1,9})(?:\.(\d{1,2})0*)?$/.exec(String(value))
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : 0
}

function collected(charge) {
  const price = charge.snapshotAmountDetails
  if (!usd(price?.currency) || price.phase !== 'regular' || !soloPrice(price) ||
      !Array.isArray(charge.refunds)) return false
  return cents(price.total)>0
}

function paid(charge) {
  if(!collected(charge))return false
  const price=charge.snapshotAmountDetails
  const refunded = charge.refunds.reduce((sum, r) => r.status === 'succeeded' && usd(r.pspAmountDetails?.currency)
    ? sum + cents(r.pspAmountDetails.amount) : sum, 0)
  return cents(price.total) > refunded
}

function checkStore(data, env, checkout) {
  if (data?.store?.id !== env.WAFFO_STORE_ID) throw Error('store')
  const hooks = data.store.storeWebhooks.filter(h => h.testMode === (env.WAFFO_MODE === 'test'))
  if (!hooks.length) throw Error('environment')
  if (checkout) {
    if (env.WAFFO_MODE === 'prod' && data.store.prodEnabled !== true) throw Error('not_approved')
    const events = hooks.filter(h => h.channel === 'http' && h.url === env.SITE_ORIGIN + '/api/waffo')
      .flatMap(h => h.events)
    const product = data.subscriptionProducts.find(p => p.id === env.WAFFO_PRODUCT_ID)
    if (!required.every(name => events.includes(name)) || product?.status !== 'active' ||
        product.billingPeriod !== 'monthly' ||
        !product.prices.some(p => usd(p.currency) && seven(p.priceInfo?.amount))) throw Error('configuration')
  }
}

// Never request buyer or order data for the public pricing page. Cache only
// the boolean, never a signed request, a promise or an SDK client.
const readiness = new WeakMap()
const offerQuery = `query SoloOffer($store: String!, $checkout: Boolean!) { ${offerFields} }`
export async function checkoutReady(env, scope) {
  if (!scope) return false
  if (env.WAFFO_MODE === 'test') return true // billingScope has checked the fixture
  const cached = readiness.get(env)
  if (cached?.scope === scope && cached.until > Date.now()) return cached.ready
  let ready = false
  let outcome = 'unavailable'
  try {
    const {data, errors} = await gateway(env).graphql.query({
      query: offerQuery, variables: {store: env.WAFFO_STORE_ID, checkout: true}
    })
    if (!errors?.length) {
      checkStore(data, env, true)
      ready = true
      outcome = 'ready'
    }
  } catch (error) {
    if (error?.message === 'not_approved') outcome = 'pending_review'
  }
  // Keep gateway errors and identifiers out of logs and public responses.
  console.info('PaperHarbor Solo eligibility', outcome)
  readiness.set(env, {scope, ready, until: Date.now() + 60000})
  return ready
}

// Failed attempts can consume period numbers, but a successful earlier
// collection (even if now refunded) always rules out another acquisition.
function firstCollection(order,charge){
  const period=charge.periodNumber
  if(period===1)return true
  const earlier=order.payments.filter(p=>p.periodNumber<period)
  return Number.isSafeInteger(period) && period>1 && earlier.length>0 &&
    earlier.every(p=>p.status==='failed' && p.periodNumber>=1) &&
    new Set(earlier.map(p=>p.periodNumber)).size===period-1
}

// If a reversal beats the original webhook, the subscription may already
// be canceled. Read the original charge independently, never for access.
export async function reversedOrder(env,row,data){
  const result=await gateway(env).graphql.query({
    query:ordersQuery(true),variables:{store:env.WAFFO_STORE_ID,ref:row.reference,checkout:false}
  })
  if(result.errors?.length)return
  checkStore(result.data,env,false)
  const order=result.data.subscriptionOrders.find(o=>o.id===data.orderId &&
    o.orderMerchantExternalId===row.reference && o.subscriptionProduct?.id===env.WAFFO_PRODUCT_ID &&
    o.billingPeriod==='monthly' && usd(o.priceSnapshot?.currency) && soloPrice(o.priceSnapshot?.regularPhase))
  const charge=order?.payments.find(p=>p.id===data.paymentId && p.status==='succeeded' &&
    collected(p) && firstCollection(order,p))
  if(charge)return {firstOrder:order.id,payment:charge.id,reversed:!paid(charge)}
}

async function lookupPlan(client, env, row, checkout) {
  const { data, errors } = await client.graphql.query({
    query: lookup, variables: { store: env.WAFFO_STORE_ID, ref: row.reference, checkout }
  })
  if (errors?.length || !Array.isArray(data?.subscriptionOrders) ||
      data.subscriptionOrders.length >= 10) throw Error('lookup')
  // Never let a cached positive result authorize a checkout. Subscription
  // management and existing paid access remain independent of new sales.
  checkStore(data, env, checkout)

  let managed = 0, until = 0, payment = null, firstOrder = null
  for (const order of data.subscriptionOrders) {
    if (order.orderMerchantExternalId !== row.reference || order.subscriptionProduct?.id !== env.WAFFO_PRODUCT_ID ||
        !['active','canceling','past_due'].includes(order.status)) continue
    managed = 1
    // A failed renewal may already have advanced the provider's period number.
    // A previous charge, a trial or an authorization alone never pays this one.
    const end = Math.floor(Date.parse(order.currentPeriodEnd) / 1000)
    const period = order.currentPeriodNumber
    if (order.status === 'past_due' || order.billingPeriod !== 'monthly' ||
        !usd(order.priceSnapshot?.currency) || !soloPrice(order.priceSnapshot.regularPhase) ||
        !Number.isSafeInteger(period) || period < 1 || !Number.isSafeInteger(end) || end <= until) continue
    const charge = order.payments.find(p => p.status === 'succeeded' && p.id &&
      p.periodNumber === period && paid(p))
    if (charge) {
      until = end
      payment = charge.id
      firstOrder=firstCollection(order,charge) && end>Math.floor(Date.now()/1000) ? order.id : null
    }
  }
  return { managed, until, payment, firstOrder }
}

export function subscription(db, scope, owner) {
  return db.prepare('SELECT * FROM solo_subscriptions WHERE scope=? AND user_id=?').bind(scope, owner).first()
}

// Never apply deltas from events. Read the current order again on each change.
// If a concurrent lookup committed while the network call was in flight, retry
// with a fresh view. An old notification cannot undo a refund or a renewal.
export async function reconcile(env, client, row, checkout = false) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = await lookupPlan(client, env, row, checkout)
    const saved = await env.LIST.prepare(
      'UPDATE solo_subscriptions SET revision=revision+1,checked_at=unixepoch(),managed=?,payment_id=?,' +
      'expires_at=CASE WHEN EXISTS(SELECT 1 FROM solo_events WHERE reference=? AND held_payment=?) ' +
      'THEN 0 ELSE ? END WHERE reference=? AND revision=? RETURNING *'
    ).bind(plan.managed, plan.payment, row.reference, plan.payment, plan.until, row.reference, row.revision).first()
    if (saved) {
      await confirmedPayment(env,saved,plan)
      return saved
    }
    row = await subscription(env.LIST, row.scope, row.user_id)
  }
  throw Error('conflict')
}

export async function hostedLink(env, client, row, checkout, buyerEmail, attemptId) {
  const buyerIdentity = row.buyer
  // Only prefill the receipt. The opaque buyer and order IDs own the subscription.
  if (checkout && !buyerEmail) throw Error('missing_verified_email')
  const result = checkout
    ? await client.checkout.authenticated.create({
        productId: env.WAFFO_PRODUCT_ID, currency: 'USD', buyerIdentity, withTrial: false,
        buyerEmail, lockBuyerEmail: false,
        ...(attemptId ? { metadata:{attemptId} } : {}),
        allowPromotionCodes: false, orderMerchantExternalId: row.reference,
        expiresInSeconds: 300, successUrl: env.SITE_ORIGIN + '/write/?solo=return'
      }, { idempotencyKey: crypto.randomUUID() })
    : await client.auth.createCustomerPortalLink({ storeId: env.WAFFO_STORE_ID, buyerIdentity })
  const url = new URL(checkout ? result.checkoutUrl : result.portalUrl)
  if (url.origin !== 'https://pancake.waffo.ai' || url.username || url.password ||
      !/^#token=[^&#\s]+$/.test(url.hash) || url.hash === '#token=undefined') throw Error('link')
  return url.href
}
