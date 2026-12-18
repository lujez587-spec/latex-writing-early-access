import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { onRequest as subscribe } from './functions/api/subscription.js'
import { onRequest as webhook } from './functions/api/waffo.js'
import { access } from './functions/access.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const owner = crypto.randomUUID()
const user = { id: owner, cohort: 'live', emailVerified: true }
const cookie = 'a'.repeat(64)
const origin = 'https://paperharbor.org'
const until = Math.floor(Date.now()/1000) + 86400
const product = 'PROD_' + 'a'.repeat(22)
const store = 'STO_' + 'b'.repeat(22)
const merchant = 'MER_' + 'c'.repeat(22)
const events = ['subscription.activated','subscription.renewed','subscription.canceled','refund.succeeded']
const price = { subtotal: '7.00', total: '7.49' }
const charge = n => ({ id: 'PAY_' + n, status: 'succeeded', periodNumber: n, refunds: [],
  snapshotAmountDetails: { currency: 'USD', ...price, phase: 'regular' } })

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const file of ['accounts','vault','subscription','subscription','waitlist']) {
    db.exec(readFileSync(new URL('./analytics/' + file + '.sql', import.meta.url), 'utf8'))
  }
  db.prepare("INSERT INTO account_users(id,cohort,email,salt,verifier) VALUES (?,'live','me@example.org',?,?)")
    .run(owner, 'b'.repeat(32), 'c'.repeat(64))
  db.prepare('INSERT INTO account_security(user_id,verified_at) VALUES (?,unixepoch())').run(owner)
  db.prepare('INSERT INTO account_sessions VALUES (?,?,?)').run(createHash('sha256').update(cookie).digest('hex'),owner,until)
  const env = {
    SITE_ORIGIN: origin, VAULT_MODE: 'invite', VAULT_ENABLED: '1',
    WAFFO_MODE: 'test', WAFFO_TEST_USER_ID: owner, WAFFO_PRODUCT_ID: product, WAFFO_STORE_ID: store,
    WAFFO_MERCHANT_ID: merchant, WAFFO_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    WAFFO_TEST_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
    LIST: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return { bind: (...args) => ({
          first: () => stmt.get(...args) ?? null,
          run: () => stmt.run(...args),
          all: () => ({ results: stmt.all(...args) })
        }) }
      },
      batch(statements) {
        db.exec('BEGIN')
        try {
          const result = statements.map(s => s.all())
          db.exec('COMMIT')
          return result
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      }
    }
  }
  process.env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY = publicKey.export({ format: 'pem', type: 'spki' })
  t.after(() => { delete process.env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY })
  const row = () => db.prepare('SELECT * FROM solo_subscriptions').get()
  const unlock = () => db.exec('UPDATE solo_subscriptions SET request_after=0')
  const calls = []
  const remote = {
    store: { id: store, storeWebhooks: [{ channel: 'http', url: origin + '/api/waffo', events, testMode: true }] },
    subscriptionProducts: [{ id: product, status: 'active', billingPeriod: 'monthly',
      prices: [{ currency: 'USD', priceInfo: { amount: '7.00' } }] }],
    subscriptionOrders: []
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body)
    const path = new URL(url).pathname
    calls.push({ path, body, headers: init.headers })
    if (path === '/v1/graphql') return Response.json({ data: remote })
    if (path === '/v1/actions/checkout/create-session') {
      return Response.json({ data: { checkoutUrl: 'https://pancake.waffo.ai/store/demo/checkout/demo' } })
    }
    if (path === '/v1/actions/auth/issue-session-token') {
      return Response.json({ data: { token: 'fake.jwt.value', portalUrl: 'https://pancake.waffo.ai/consumer/portal/store/' + store } })
    }
    throw Error('unexpected mock request')
  })
  async function call(action, headers = {}) {
    const request = new Request(origin + '/api/subscription?solo=return', {
      method: action ? 'POST' : 'GET',
      headers: { Origin: origin, 'X-PaperHarbor-Owner': owner, Cookie: '__Host-ph-live=' + cookie,
        'Content-Type': 'application/json', 'X-PaperHarbor-Billing-Mode': env.WAFFO_MODE, ...headers },
      body: action ? JSON.stringify(typeof action === 'string' ? { action } : action) : undefined
    })
    const result = await subscribe({ request, env })
    assert.match(result.headers.get('Cache-Control'), /no-store/)
    return { status: result.status, ...await result.json() }
  }
  function activate() {
    const order = { id: 'ORD_demo', status: 'active', orderMerchantExternalId: row().reference,
      billingPeriod: 'monthly', subscriptionProduct: { id: product }, currentPeriodNumber: 1,
      priceSnapshot: { currency: 'USD', regularPhase: price }, currentPeriodEnd: new Date(until * 1000).toISOString(),
      payments: [charge(1)] }
    remote.subscriptionOrders = [order]
    return order
  }
  async function notify(eventType, options = {}) {
    const body = JSON.stringify({
      mode: 'test', storeId: store, eventId: options.id || 'event', eventType,
      data: { orderMerchantExternalId: row().reference, merchantProvidedBuyerIdentity: row().buyer,
        orderId: 'ORD_demo', paymentId: 'PAY_1', currency: 'USD',
        originalChargedAmount: '7.49', refundedAmount: '7.49', ...options.data }, ...options.event
    })
    const ts = options.ts || Date.now()
    const sig = sign('RSA-SHA256', Buffer.from(ts + '.' + body), privateKey).toString('base64')
    const request = new Request(origin + '/api/waffo', { method: 'POST', body: body + (options.suffix || ''),
      headers: { 'X-Waffo-Signature': 't=' + ts + ',v1=' + sig } })
    return (await webhook({ env, request })).status
  }
  return { env, db, row, calls, call, unlock, activate, remote, notify }
}

test('The guest offer only exposes readiness, never sandbox access or account data', async t => {
  const {env,remote,calls}=setup(t)
  const read=async()=> (await subscribe({env,request:new Request(origin+'/api/subscription?availability=1')})).json()
  assert.deepEqual(await read(),{ok:true,checkout:false,canNotify:false})
  env.WAFFO_MODE='prod'
  env.SIGNUPS='open'
  remote.store.storeWebhooks[0].testMode=false
  remote.store.prodEnabled=true
  assert.deepEqual(await read(),{ok:true,checkout:true,canNotify:false})
  assert.equal(calls.length,1)
  assert.match(calls[0].body.query,/prodEnabled/)
  assert.doesNotMatch(calls[0].body.query,/subscriptionOrders|buyer/)
  delete env.WAFFO_PRIVATE_KEY
  assert.deepEqual(await read(),{ok:true,checkout:false,canNotify:true})
  assert.equal((await subscribe({env,request:new Request(origin+'/api/subscription')})).status,401)
})

test('Unapproved production store accepts notification signup but never reserves or opens checkout',async t=>{
  const {env,remote,call,calls,row}=setup(t)
  env.WAFFO_MODE='prod'
  env.SIGNUPS='open'
  remote.store.prodEnabled=false
  remote.store.storeWebhooks[0].testMode=false
  const request=new Request(origin+'/api/subscription?availability=1')
  assert.deepEqual(await (await subscribe({env,request})).json(),{ok:true,checkout:false,canNotify:true})
  const state=await call()
  assert.equal(state.available,false)
  assert.equal(state.canNotify,true)
  assert.equal((await call('notify')).notified,true)
  assert.equal((await call('checkout')).status,503)
  assert.equal(row(),undefined)
  assert.deepEqual(calls.map(c=>c.path),['/v1/graphql'])
})

test('Production approval changes are picked up after a minute without redeploying or changing the key',async t=>{
  const {env,remote,calls,call}=setup(t)
  env.WAFFO_MODE='prod'
  remote.store.storeWebhooks[0].testMode=false
  remote.store.prodEnabled=false
  t.mock.timers.enable({apis:['Date'],now:Date.now()})
  assert.equal((await call()).available,false)
  remote.store.prodEnabled=true
  t.mock.timers.tick(61000)
  assert.equal((await call()).available,true)
  assert.equal((await call('checkout')).status,200)
  assert.equal(calls.filter(c=>c.path.endsWith('/create-session')).length,1)
})

test('Stale sandbox clients and revoked production approval cannot create real checkouts',async t=>{
  const {env,remote,calls,call,row}=setup(t)
  env.WAFFO_MODE='prod'
  remote.store.prodEnabled=true
  remote.store.storeWebhooks[0].testMode=false
  for(const mode of ['test',''])assert.equal((await call('checkout',{'X-PaperHarbor-Billing-Mode':mode})).error,'billing_changed')
  assert.equal(row(),undefined)
  assert.equal((await call()).available,true)
  remote.store.prodEnabled=false
  assert.equal((await call('checkout')).status,503)
  assert.ok(calls.every(c=>c.path==='/v1/graphql'))
  assert.equal(row().checkout_until,0)
})

test('Pausing new sales preserves a paid term and the buyer portal',async t=>{
  const {env,remote,call,activate,unlock}=setup(t)
  env.WAFFO_MODE='prod'
  remote.store.prodEnabled=true
  remote.store.storeWebhooks[0].testMode=false
  assert.equal((await call('checkout')).status,200)
  activate()
  remote.store.prodEnabled=false
  unlock()
  const state=await call('refresh')
  assert.ok(state.active && state.managed && state.available)
  unlock()
  assert.equal((await call('portal')).status,200)
})

test('Notification is explicit, idempotent and can only use the verified account email while billing is unavailable', async t => {
  const {env,call,db}=setup(t)
  env.SIGNUPS='open'
  assert.equal((await call('notify')).status,409)
  env.WAFFO_TEST_USER_ID='someone-else'
  env.SIGNUPS='closed'
  assert.equal((await call()).canNotify,false)
  assert.equal((await call('notify')).status,409)
  env.SIGNUPS='open'
  assert.equal((await call()).canNotify,true)
  assert.equal((await call({action:'notify',email:'other@example.org'})).status,400)
  await call()
  assert.equal(db.prepare('SELECT count(*) AS n FROM requests').get().n,0)
  for(let i=0;i<2;i++)assert.equal((await call('notify')).notified,true)
  assert.equal(db.prepare('SELECT count(*) AS n FROM requests').get().n,1)
  assert.equal(db.prepare("SELECT email FROM lead_signals WHERE plan='solo' AND signal='waitlist'").get().email,'me@example.org')
})

test('Checkout reservation ends and never leaks into live scope', async t => {
  const {call,db,env}=setup(t)
  assert.equal((await call()).checkoutUntil,0)
  await call('checkout')
  assert.ok((await call()).checkoutUntil>Date.now()/1000)
  env.WAFFO_MODE='prod'
  assert.equal((await call()).checkoutUntil,0)
  env.WAFFO_MODE='test'
  db.exec('UPDATE solo_subscriptions SET checkout_until=unixepoch()-1')
  assert.equal((await call()).checkoutUntil,0)
})

test('Only verified same-origin sessions, exact owner, explicitly enabled mode and matching test fixture', async t => {
  const { env, db, calls, call } = setup(t)
  assert.equal((await call('checkout', { Cookie: '' })).status, 401)
  assert.equal((await call('checkout', { Origin: 'https://other.example' })).status, 403)
  assert.equal((await call('checkout', { 'X-PaperHarbor-Owner': 'other' })).status, 403)
  assert.equal((await call({ action: 'checkout', buyerIdentity: owner })).status, 400)
  assert.equal((await call({ action: 'checkout', buyerEmail: 'other@example.org' })).status, 400)
  env.WAFFO_TEST_USER_ID = 'someone-else'
  assert.equal((await call()).available, false)
  assert.equal((await call('checkout')).status, 503)
  env.WAFFO_MODE = ''
  assert.equal((await call('checkout')).status, 503)
  db.exec('DELETE FROM account_security')
  assert.equal((await call('checkout')).error, 'unverified')
  assert.equal(calls.length, 0)
})

test('Checkout binds opaque identity, restricts price/plan/trial, resists duplicates and never grants on return', async t => {
  const { calls, call, unlock, row } = setup(t)
  const results = await Promise.all([call('checkout'),call('checkout')])
  assert.deepEqual(results.map(r => r.status).sort(), [200,429])
  const session = calls.find(c => c.path.endsWith('/create-session'))
  const token = calls.find(c => c.path.endsWith('/issue-session-token'))
  assert.equal(token.body.buyerIdentity, row().buyer)
  assert.equal(session.body.orderMerchantExternalId, row().reference)
  assert.equal(session.body.productId, product)
  assert.equal(session.body.currency, 'USD')
  assert.equal(session.body.withTrial, false)
  assert.equal(session.body.successUrl, origin + '/write/?solo=return')
  assert.ok(session.headers['X-Idempotency-Key'])
  assert.ok(calls.every(c => c.headers['X-Merchant-Id'] === merchant && c.headers['X-Signature']))
  assert.doesNotMatch(JSON.stringify(calls), new RegExp(owner))
  assert.equal(session.body.buyerEmail, 'me@example.org')
  assert.equal(session.body.lockBuyerEmail, false)
  assert.doesNotMatch(JSON.stringify(calls.filter(c => c !== session)), /me@example/)
  assert.doesNotMatch(JSON.stringify([results, row(), session.headers]), /me@example/)
  assert.doesNotMatch(JSON.stringify(row()), /fake.jwt/)
  assert.equal((await call()).active, false)
  unlock()
  assert.equal((await call('checkout')).error, 'checkout_pending')
  assert.equal(calls.filter(c => c.path.endsWith('/create-session')).length, 1)
})

test('Gateway key environment, hooks, price and monthly interval are checked before issuing a link', async t => {
  const { calls, call, unlock, remote } = setup(t)
  const hook = remote.store.storeWebhooks[0]
  hook.testMode = false
  assert.equal((await call('checkout')).status, 503)
  hook.testMode = true
  hook.events = []
  unlock()
  assert.equal((await call('checkout')).status, 503)
  hook.events = events
  remote.subscriptionProducts[0].billingPeriod = 'yearly'
  unlock()
  assert.equal((await call('checkout')).status, 503)
  remote.subscriptionProducts[0].billingPeriod = 'monthly'
  remote.subscriptionProducts[0].prices[0].priceInfo.amount = '70.00'
  unlock()
  assert.equal((await call('checkout')).status, 503)
  assert.ok(calls.every(c => c.path === '/v1/graphql'))
})

test('Notification uses raw signatures, pinned mode/store/buyer, stable event IDs and live lookup', async t => {
  const { calls, call, env, activate, notify } = setup(t)
  await call('checkout')
  activate()
  const kind = 'subscription.activated'
  assert.equal(await notify(kind, { suffix: ' ' }), 401)
  assert.equal(await notify(kind, { ts: Date.now() - 3600000 }), 401)
  assert.equal(await notify(kind, { event: { mode: 'prod' } }), 403)
  assert.equal(await notify(kind, { event: { storeId: 'other' } }), 403)
  assert.equal(await notify(kind, { data: { merchantProvidedBuyerIdentity: 'other' } }), 403)
  env.WAFFO_MODE = 'prod'
  assert.equal(await notify(kind), 401)
  env.WAFFO_MODE = 'test'
  assert.equal((await call()).active, false)
  // Editing the receipt address at checkout cannot redirect the entitlement.
  assert.equal(await notify(kind, { data: { buyerEmail: 'receipts@example.org' } }), 200)
  assert.equal((await access(env, user)).until, until)
  const count = calls.length
  assert.equal(await notify(kind), 200)
  assert.equal(calls.length, count)
  env.WAFFO_MODE = 'prod'
  assert.equal((await access(env, user)).active, false)
})

test('Refresh recovers a missed event, portal reuses buyer, cancellation preserves the paid term', async t => {
  const { calls, call, row, unlock, activate, remote, notify } = setup(t)
  await call('checkout')
  const order = activate()
  unlock()
  assert.equal((await call('refresh')).active, true)
  unlock()
  assert.equal((await call('checkout')).error, 'already_subscribed')
  order.status = 'canceling'
  assert.equal(await notify('subscription.canceling'), 200)
  assert.equal((await call()).until, until)
  unlock()
  assert.match((await call('portal')).url, /portal.*#token=/)
  assert.equal(calls.at(-1).body.buyerIdentity, row().buyer)
  assert.doesNotMatch(JSON.stringify(calls.filter(c => !c.path.endsWith('/create-session'))), /me@example/)
  remote.subscriptionOrders = []
  assert.equal(await notify('subscription.canceled'), 200)
  assert.equal(await notify('subscription.activated'), 200)
  assert.equal((await call()).active, false)
  assert.equal((await call()).managed, false)
})

test('Reversals survive reordered events, only a paid new period restores access, manual grant survives', async t => {
  const { call, env, db, activate, notify } = setup(t)
  await call('checkout')
  const order = activate()
  await notify('subscription.activated')
  assert.equal(await notify('refund.succeeded'), 200)
  await notify('subscription.payment_succeeded')
  assert.equal((await call()).active, false)
  order.currentPeriodNumber = 2
  await notify('subscription.renewed')
  assert.equal((await call()).active, false)
  order.payments.push(charge(2))
  order.currentPeriodEnd = new Date((until + 86400) * 1000).toISOString()
  await notify('subscription.recovered')
  assert.equal((await call()).until, until + 86400)
  db.prepare('INSERT INTO solo_access VALUES (?,?)').run(owner, until)
  assert.equal(await notify('chargeback.filed', { data: { paymentId: 'PAY_2' } }), 200)
  assert.equal((await access(env, user)).until, until)
  db.exec('DELETE FROM solo_access')
  assert.equal((await access(env, user)).active, false)
})

test('No grant for wrong product, reference, failed or refunded payment, trial, expired or past-due term', async t => {
  const { call, activate, unlock } = setup(t)
  await call('checkout')
  for (const change of [
    o => { o.subscriptionProduct.id = 'other' }, o => { o.orderMerchantExternalId = 'other' },
    o => { o.payments[0].status = 'failed' }, o => { o.payments[0].refunds = [{ status: 'succeeded', pspAmountDetails: { amount: '7.49', currency: 'USD' } }] },
    o => { o.payments[0].snapshotAmountDetails.phase = 'special' }, o => { o.priceSnapshot.currency = 'EUR' },
    o => { o.currentPeriodEnd = '2020-01-01' }, o => { o.status = 'past_due' }
  ]) {
    change(activate())
    unlock()
    assert.equal((await call('refresh')).active, false)
  }
})

test('Partial refunds retain the paid term until their deduplicated total reaches the charge', async t => {
  const { call, activate, notify } = setup(t)
  await call('checkout')
  const order = activate()
  await notify('subscription.activated')
  const first = { id: 'one', data: { refundedAmount: '4.49' } }
  await notify('refund.succeeded', first)
  await notify('refund.succeeded', first)
  order.payments[0].refunds.push({ status: 'succeeded', pspAmountDetails: { amount: '4.49', currency: 'USD' } })
  await notify('subscription.payment_succeeded')
  assert.equal((await call()).active, true)
  await notify('refund.succeeded', { id: 'two', data: { refundedAmount: '3.00' } })
  await notify('subscription.canceling')
  assert.equal((await call()).active, false)
  assert.equal((await call()).managed, true)
})

test('A notification ahead of the order API stays retryable until the charge is visible', async t => {
  const { call, activate, notify } = setup(t)
  await call('checkout')
  const event = { event: { timestamp: new Date().toISOString() } }
  assert.equal(await notify('subscription.activated', event), 503)
  assert.equal((await call()).active, false)
  activate()
  assert.equal(await notify('subscription.activated', event), 200)
  assert.equal((await call()).active, true)
})

test('Reject oversized chunked input before JSON parsing or verification', async t => {
  const { call, notify, calls } = setup(t)
  assert.equal((await call({ action: 'x'.repeat(257) })).status, 400)
  await call('checkout')
  const count = calls.length
  assert.equal(await notify('subscription.activated', { suffix: ' '.repeat(131072) }), 413)
  assert.equal(calls.length, count)
})
