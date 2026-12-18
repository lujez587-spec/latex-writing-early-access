import {uuid} from '../growth-config.js'

// Analytics is subordinate to billing. No click/return, client identifier,
// account invitation, test order or failed report can change entitlements.
const prod=env=>env.WAFFO_MODE==='prod' && env.SITE_ORIGIN==='https://paperharbor.org'
const sourceOK=value=>value==='pricing'||value==='export'

export async function checkoutAttempt(env,request,reference,waitUntil){
  try{
    const source=request.headers.get('X-PaperHarbor-Entry')
    if(!prod(env)||!sourceOK(source)||request.headers.get('DNT')==='1'||
        request.headers.get('Sec-GPC')==='1'||new URL(request.url).searchParams.getAll('qa').includes('1'))return
    const key=request.headers.get('X-PaperHarbor-Visit')
    const attempt=crypto.randomUUID()
    const writing=env.LIST.prepare(
      'INSERT INTO solo_attempts(attempt,reference,source,pv_key) VALUES(?,?,?,?)'
    ).bind(attempt,reference,source,uuid(key)?key:null).run()
    // Let the storage round-trip run alongside checkout creation. The
    // opaque ID is inert if storage fails, and cannot be used to claim access.
    if(waitUntil)waitUntil(Promise.resolve(writing).catch(()=>console.warn('Solo analytics: write failed')))
    else await writing
    return attempt
  }catch{console.warn('Solo analytics: attribution unavailable')}
}

// The caller has already verified the signed payment lookup and committed
// its normal access decision. A manual refresh can beat the signed callback;
// retain the confirmed order even when its precise entry is not known yet.
export async function confirmedPayment(env,row,plan){
  if(!prod(env)||!plan?.firstOrder||!plan.payment)return
  try{
    await env.LIST.prepare(
      'INSERT OR IGNORE INTO solo_first_payments(reference,payment_id,order_id,reversed) '+
      'SELECT s.reference,?,?,(? OR EXISTS(SELECT 1 FROM solo_events WHERE reference=s.reference AND held_payment=?)) '+
      'FROM solo_subscriptions s JOIN account_users u ON u.id=s.user_id '+
      "WHERE s.reference=? AND s.scope LIKE 'prod/%' AND u.cohort='live'"
    ).bind(plan.payment,plan.firstOrder,Number(!!plan.reversed),plan.payment,row.reference).run()
  }catch{console.warn('Solo analytics: could not save payment')}
}

export async function recordReversal(env,row,event,readOriginal){
  if(!prod(env))return
  const {reference}=row,payment=event.data.paymentId
  try{
    if(event.data.orderId && !await env.LIST.prepare(
      'SELECT 1 FROM solo_first_payments WHERE reference=?'
    ).bind(reference).first()){
      await confirmedPayment(env,row,await readOriginal(env,row,event.data))
    }
    await env.LIST.prepare(
      'UPDATE solo_first_payments SET reversed=1 WHERE reference=? AND payment_id=? AND '+
      'EXISTS(SELECT 1 FROM solo_events WHERE reference=? AND held_payment=?)'
    ).bind(reference,payment,reference,payment).run()
    await matchAttempt(env,reference,event)
  }catch{console.warn('Solo analytics: could not flag reversal')}
}

// Only a verified callback can bind the order to an attempt. The same buyer
// may abandon checkout on one surface, then pay from the other a day later.
export async function matchAttempt(env,reference,{eventType,data}){
  const attempt=data?.orderMetadata?.attemptId
  if(!prod(env)||!data?.orderId)return
  try{
    const stamp=eventType==='subscription.activated'?data.currentPeriodStart:
      eventType==='subscription.payment_succeeded' && data.paymentId?data.paymentTimestamp:null
    const time=Math.floor(Date.parse(stamp)/1000)
    if(Number.isSafeInteger(time)&&time>0&&time<=Date.now()/1000+60){
      await env.LIST.prepare(
        'UPDATE solo_first_payments SET paid_at=? WHERE reference=? AND order_id=? AND (? IS NULL OR payment_id=?)'
      ).bind(time,reference,data.orderId,data.paymentId??null,data.paymentId??null).run()
    }
    if(!uuid(attempt)||!['subscription.activated','subscription.payment_succeeded','refund.succeeded',
      'chargeback.filed','chargeback.updated'].includes(eventType))return
    await env.LIST.prepare(
      'UPDATE solo_first_payments AS p SET source=a.source,attempt=a.attempt,'+
      "delivery=CASE WHEN a.pv_key IS NOT NULL AND p.reversed=0 THEN 'pending' ELSE 'skipped' END "+
      'FROM solo_attempts AS a WHERE a.reference=p.reference AND p.reference=? AND a.attempt=? '+
      "AND p.order_id=? AND p.source='unknown' AND a.created_at>=unixepoch()-604800 "+
      "AND (? IS NULL OR p.payment_id=?)"
    ).bind(reference,attempt,data.orderId,data.paymentId??null,data.paymentId??null).run()
  }catch{console.warn('Solo analytics: unmatched payment')}
}

// Short-lived alias joins just this PVUV visit. The provider, subscription,
// account, email, document and first-party browser key never leave via PVUV.
async function transmit(env,item){
  const {source,attempt,pv_key,paid_at}=item
  if(!sourceOK(source)||!uuid(pv_key)||!uuid(attempt))return 'skipped'
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('ph-event/'+attempt))
  const id=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
  const event={name:'solo_'+source+'_paid',user_id:'ph-'+pv_key,id,ts:paid_at*1000,
    props:{plan:'solo',placement:source}}
  for(let retry=0;retry<2;retry++){
    try{
      const result=await fetch('https://api.pvuv.ai/v1/sites/'+env.PVUV_SITE_ID+'/events',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.PVUV_INGEST_TOKEN},
        body:JSON.stringify({events:[event]})
      })
      if(result.ok){
        const r=await result.json()
        if(r.duplicate===1)return 'sent'
        if(r.accepted===1)return r.linked===1?'linked':r.unlinked===1?'unlinked':'sent'
      }
      if(result.status<500 && result.status!==429)break
    }catch{}
    if(retry===0)await new Promise(done=>setTimeout(done,350))
  }
  return 'failed'
}

// Run in waitUntil after a webhook or authenticated checkout/refresh. Replays
// can repair transient delivery failures. Provider idempotency handles races.
export async function flushPayments(env){
  if(!prod(env))return
  const db=env.LIST
  try{
    await db.prepare('DELETE FROM solo_attempts WHERE created_at<unixepoch()-?').bind(604800).run()
    if(!env.PVUV_INGEST_TOKEN || env.PVUV_SITE_ID!=='DCxjLczS')return
    const {results}=await db.prepare(
      'SELECT p.attempt,p.source,a.pv_key,p.paid_at FROM solo_first_payments p '+
      'JOIN solo_attempts a ON a.attempt=p.attempt AND a.reference=p.reference '+
      "WHERE p.delivery IN ('pending','failed') AND p.reversed=0 AND p.paid_at>=unixepoch()-604800 "+
      "ORDER BY p.delivery='pending' DESC,p.paid_at DESC LIMIT ?"
    ).bind(5).all()
    await Promise.all(results.map(async item=>{
      const state=await transmit(env,item)
      await db.prepare("UPDATE solo_first_payments SET delivery=? WHERE attempt=? AND delivery IN ('pending','failed')")
        .bind(state,item.attempt).run()
      if(state==='failed'||state==='unlinked')console.warn('Solo analytics: '+state)
    }))
  }catch{console.warn('Solo analytics: reporting deferred')}
}
