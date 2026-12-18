import test from 'node:test'
import assert from 'node:assert/strict'
import {pricingCheckout} from './pricing-checkout.js'
import {exportOffer} from './writer/solo.js'

const origin='https://paperharbor.org'
const account={id:'example',emailVerified:true}
const linkToGateway='https://pancake.waffo.ai/store/test/checkout/test#token=fake'

function fixture(t){
  const navigation=[],calls=[],events=[],status={hidden:true}
  const listeners={}
  const link={href:origin+'/write/?solo=start',firstChild:{textContent:'Get Solo '},
    setAttribute(){},removeAttribute(){},addEventListener:(type,fn)=>{listeners[type]=fn}}
  for(const [name,value] of Object.entries({
    document:{getElementById:()=>status},
    location:{origin,assign:url=>navigation.push(url)},
    window:{addEventListener:(type,fn)=>{listeners[type]=fn}}
  })){
    const old=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name])
  }
  t.mock.timers.enable({apis:['setTimeout']})
  const replies=[]
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    calls.push({path,init})
    const body=await replies.shift()
    return {ok:body.ok,json:()=>body}
  })
  const record=(...args)=>events.push(args)
  pricingCheckout(link,record,()=>{})
  const click=(options={})=>listeners.click({isTrusted:true,button:0,preventDefault(){},stopPropagation(){},...options})
  return {calls,replies,navigation,status,events,click,leave:()=>listeners.pagehide()}
}

test('Only deliberate Get Solo clicks start checkout. Double taps and a slow redirect create one session',async t=>{
  const f=fixture(t)
  await f.click({isTrusted:false})
  await f.click({metaKey:true})
  assert.equal(f.calls.length,0)
  f.replies.push({ok:true,user:account},{ok:true,url:linkToGateway})
  await Promise.all([f.click(),f.click()])
  await f.click()
  assert.deepEqual(f.calls.map(c=>c.path),['/api/account','/api/subscription'])
  assert.equal(f.calls[1].init.headers['X-PaperHarbor-Owner'],account.id)
  assert.deepEqual(JSON.parse(f.calls[1].init.body),{action:'checkout'})
  assert.deepEqual(f.navigation,[linkToGateway])
  assert.deepEqual(f.events,[['payment_link_click',{plan:'solo'}]])
  f.leave()
})

test('Unverified and already subscribed users do not enter a second checkout',async t=>{
  const f=fixture(t)
  f.replies.push({ok:true,user:{...account,emailVerified:false}})
  await f.click()
  assert.equal(f.calls.length,1)
  f.leave()
  f.replies.push({ok:true,user:account},{ok:false,error:'already_subscribed'})
  await f.click()
  assert.deepEqual(f.navigation,Array(2).fill(origin+'/write/?solo=start'))
  assert.deepEqual(f.events,[])
})

test('The export upsell skips paid, managed, pending, unknown and non-production accounts',async t=>{
  const f=fixture(t)
  const config={origin,mode:'prod'}
  assert.equal(exportOffer(config,true,()=>account),undefined)
  assert.equal(exportOffer({...config,mode:'test'},false,()=>account),undefined)
  const offer=exportOffer(config,false,()=>account)
  for(const fields of [{active:true},{managed:true},{checkoutUntil:Date.now()/1000+100},{checkoutUntil:null},{available:false},{}]){
    f.replies.push({ok:true,active:false,managed:false,checkoutUntil:0,available:true,...fields})
    assert.equal(await offer.eligible(),!Object.keys(fields).length)
  }
  assert(f.calls.every(c=>c.init.method==='GET'))
})
