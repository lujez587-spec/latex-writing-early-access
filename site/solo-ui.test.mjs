import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {enabledSolo,paymentUrl,soloBilling} from './writer/solo.js'

const origin='https://paperharbor.org'
const config={origin,mode:'test',privacy:'/privacy/',terms:'/terms/',refunds:'/refunds/'}
const url='https://pancake.waffo.ai/example-session'

test('Solo is confined to the configured first-party, non-QA writer',()=>{
  for(const [cfg,host,qa,expected] of [
    [null,origin,false,false],[config,origin,true,false],[config,'https://preview.test',false,false],
    [{...config,origin:'https://preview.test'},'https://preview.test',false,false],
    [{...config,mode:'off'},origin,false,false],[config,origin,false,true],
    [{...config,mode:'prod'},origin,false,true]
  ])assert.equal(enabledSolo(cfg,host,qa),expected)
})
test('accepts only secure provider destinations without embedded credentials',()=>{
  assert.equal(paymentUrl(url),url)
  for(const bad of ['/billing','https://pancake.waffo.ai.example.org/','https://me@pancake.waffo.ai/',
    'blob:https://pancake.waffo.ai/example','javascript:void(0)','http://pancake.waffo.ai/','https://pancake.waffo.ai:999/'])assert.throws(()=>paymentUrl(bad))
})

function fixture(t,{mode='test',replies=[],popup=false}={}){
  const elements=new Map(),requests=[],events=[],opens=[],navigations=[]
  let owner='member-1'
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100000})
  const signals=[]
  const advance=async ms=>{
    t.mock.timers.tick(ms)
    await new Promise(resolve=>setImmediate(resolve))
  }
  const element=id=>{
    if(!elements.has(id))elements.set(id,{hidden:true,hasAttribute(key){return Object.hasOwn(this,key)},removeAttribute(key){delete this[key]}})
    return elements.get(id)
  }
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(path,'/api/subscription')
    assert.equal(options.credentials,'same-origin')
    assert.equal(options.headers['X-PaperHarbor-Owner'],owner)
    assert.equal(options.redirect,'error')
    const body=options.body&&JSON.parse(options.body)
    if(body?.action==='checkout')assert.equal(options.headers['X-PaperHarbor-Billing-Mode'],mode)
    if(body)assert.deepEqual(Object.keys(body),['action'])
    requests.push(body?.action||options.method)
    signals.push(options.signal)
    const result=await replies.shift()
    return {ok:result?.ok!==false,json:async()=>result}
  })
  const oldDoc=globalThis.document,oldWindow=globalThis.window
  t.after(()=>{globalThis.document=oldDoc;globalThis.window=oldWindow})
  globalThis.document=Object.assign(new EventTarget(),{getElementById:element})
  globalThis.window=Object.assign(new EventTarget(),{open(...args){
    opens.push(args)
    if(!popup)return null
    const tab={opener:{},close(){this.closed=true},document:{
      body:{append(){}},createElement(){return {click(){assert.equal(tab.opener,null);navigations.push([this.href,this.rel])}}}
    }}
    return tab
  }})
  element('cloud').open=true
  let updates=0
  const billing=soloBilling({config:{...config,mode},owner:()=>owner,
    record:(...data)=>events.push(data),changed:()=>{updates++}})
  return {advance,signals,element,requests,events,opens,navigations,billing,switchAccount(){owner='member-2'},get updates(){return updates}}
}
const inactive={ok:true,available:true,active:false,managed:false,checkoutUntil:0}
const unavailable={...inactive,available:false,canNotify:true}
const active={...inactive,active:true,managed:true}

test('ineligible accounts keep checkout and portal hidden, even on return',async t=>{
  const {billing,element,requests}=fixture(t,{replies:[{...active,available:false}]})
  await billing.load(true)
  assert.equal(element('soloPanel').hidden,false)
  assert.equal(element('soloAction').hidden,true)
  assert.equal(element('soloTest').hidden,true)
  assert.equal(element('soloRefresh').hidden,true)
  assert.equal(element('soloNotify').hidden,true)
  await element('soloAction').onclick()
  assert.deepEqual(requests,['GET'])
})
test('checkout is single-flight, sandbox clicks do not count and only a confirmed refresh activates backup',async t=>{
  let finish
  const result=new Promise(resolve=>{finish=resolve})
  const f=fixture(t,{replies:[inactive,result,active],popup:true})
  await f.billing.load()
  assert.equal(f.element('soloTest').hidden,false)
  assert.equal(f.element('soloRefresh').hidden,true)
  await f.element('soloRefresh').onclick()
  assert.deepEqual(f.requests,['GET'])
  const first=f.element('soloAction').onclick()
  await f.element('soloAction').onclick()
  assert.deepEqual(f.requests,['GET','checkout'])
  finish({ok:true,url})
  await first
  assert.deepEqual(f.opens,[['about:blank','_blank']])
  assert.deepEqual(f.navigations,[[url,'noreferrer noopener']])
  assert.deepEqual(f.events,[])
  assert.equal(f.updates,0)
  assert.equal(f.element('soloAction').hidden,true)
  assert.equal(f.element('soloRefresh').hidden,false)
  await f.advance(5100)
  await f.element('soloRefresh').onclick()
  assert.equal(f.updates,1)
  assert.equal(f.element('soloTitle').textContent,'Solo is active')
  assert.equal(f.element('soloAction').textContent,'Manage subscription')
})
test('blocked popup provides an explicit link; only opening production checkout counts',async t=>{
  const f=fixture(t,{mode:'prod',replies:[inactive,{ok:true,url}]})
  await f.billing.load()
  await f.element('soloAction').onclick()
  assert.equal(f.element('soloLink').href,url)
  assert.deepEqual(f.events,[])
  f.element('soloLink').onclick()
  assert.deepEqual(f.events,[['payment_link_click',{plan:'solo'}]])
  f.billing.reset()
  assert.equal(f.element('soloLink').href,undefined)
  assert.equal(f.element('soloPanel').hidden,true)
})
test('return reconciles first; a managed inactive subscription opens management',async t=>{
  const f=fixture(t,{mode:'prod',replies:[inactive,{...inactive,managed:true},{ok:true,url}],popup:true})
  await f.billing.load(true)
  assert.deepEqual(f.requests,['GET','refresh'])
  assert.equal(f.element('soloTitle').textContent,'Your Solo subscription')
  await f.element('soloAction').onclick()
  assert.equal(f.requests.at(-1),'portal')
  assert.deepEqual(f.events,[])
})
test('late provider responses after dialog close are discarded',async t=>{
  let finish
  const f=fixture(t,{replies:[inactive,new Promise(resolve=>{finish=resolve})],popup:true})
  await f.billing.load()
  const pending=f.element('soloAction').onclick()
  f.element('cloud').open=false
  f.billing.reset()
  finish({ok:true,url})
  await pending
  assert.deepEqual(f.navigations,[])
})

test('a GET retry reveals checkout once available without sending a payment request',async t=>{
  const f=fixture(t,{mode:'prod',replies:[{ok:false,error:'unavailable'},inactive]})
  await f.billing.load()
  assert.equal(f.element('soloDetails').hidden,false)
  assert.equal(f.element('soloNotify').hidden,true)
  assert.equal(f.element('soloRefresh').hidden,false)
  assert.match(f.element('soloMessage').textContent,/contact support/)
  await f.element('soloRefresh').onclick()
  assert.deepEqual(f.requests,['GET','GET'])
  assert.equal(f.element('soloTest').hidden,true)
  assert.equal(f.element('soloAction').hidden,false)
})
test('a failed account lookup keeps the offer and a retry for a returning subscriber',async t=>{
  const f=fixture(t,{mode:'prod',replies:[{ok:false,error:'unavailable'},inactive,active]})
  await f.billing.load(true)
  assert.equal(f.element('soloPanel').hidden,false)
  assert.equal(f.element('soloAction').hidden,true)
  assert.equal(f.element('soloRefresh').disabled,false)
  await f.element('soloRefresh').onclick()
  assert.deepEqual(f.requests,['GET','GET','refresh'])
  assert.equal(f.element('soloAction').textContent,'Manage subscription')
  assert.equal(f.updates,1)
})
test('failed checkout keeps the price panel and a retry without recording payment intent',async t=>{
  const f=fixture(t,{mode:'prod',replies:[inactive,{ok:false,error:'unavailable'},{ok:true,url}],popup:true})
  await f.billing.load()
  await f.element('soloAction').onclick()
  assert.equal(f.element('soloAction').textContent,'Retry checkout')
  assert.equal(f.element('soloAction').disabled,false)
  assert.equal(f.element('soloPanel').hidden,false)
  assert.match(f.element('soloMessage').textContent,/contact support/)
  assert.deepEqual(f.events,[])
  await f.element('soloAction').onclick()
  assert.deepEqual(f.requests,['GET','checkout','checkout'])
  assert.equal(f.navigations.length,1)
})
test('changing accounts invalidates previous checkout controls and blocked-popup links',async t=>{
  const f=fixture(t,{mode:'prod',replies:[inactive,{ok:true,url},{...inactive,available:false}]})
  await f.billing.load()
  await f.element('soloAction').onclick()
  f.switchAccount()
  let prevented=false
  f.element('soloLink').onclick({preventDefault(){prevented=true}})
  assert.equal(prevented,true)
  assert.equal(f.element('soloLink').href,undefined)
  await f.element('soloRefresh').onclick()
  await f.billing.load()
  assert.equal(f.element('soloTest').hidden,true)
  assert.equal(f.element('soloAction').hidden,true)
  assert.deepEqual(f.requests,['GET','checkout','GET'])
})

test('the visible billing panel includes the US-dollar price, renewal, refund policy and support address',async()=>{
  const markup=await readFile(new URL('./writer/cloud.html',import.meta.url),'utf8')
  const panel=markup.split('<section id="soloPanel"')[1].split('</section>')[0]
  assert.match(panel,/US\$7<span> \/ month/)
  assert.match(panel,/Renews automatically\. Cancel anytime\./)
  assert.match(panel,/id="soloRefunds".*>Request a refund</)
  assert.match(panel,/mailto:hello@paperharbor\.org/)
  assert.match(panel,/id="soloNotify" hidden>Notify me by email</)
  assert.match(panel,/id="soloTerms"/)
  assert.match(panel,/id="soloPrivacy"/)
  assert.match(markup,/Encrypted cloud backup/)
  assert.match(panel,/manually or turn on automatic backups/i)
  assert.match(panel,/while this tab is open/)
  assert.match(panel,/last 5 backups/)
  assert.match(panel,/whole library, including attachments, up to 16 MiB/i)
  assert.match(panel,/Recover a paper on another device/)
  assert.match(panel,/Save your backup key/)
  assert.doesNotMatch(markup,/waffo|pancake|guaranteed refund/i)
})

test('return to a checkout tab coalesces browser events and waits out the provider cooldown',async t=>{
  const f=fixture(t,{mode:'prod',popup:true,replies:[inactive,{ok:true,url},active]})
  await f.billing.load()
  window.dispatchEvent(new Event('focus'))
  await f.advance(10)
  assert.deepEqual(f.requests,['GET'])
  await f.element('soloAction').onclick()
  assert.deepEqual(f.events,[['payment_link_click',{plan:'solo'}]])
  window.dispatchEvent(new Event('focus'))
  document.dispatchEvent(new Event('visibilitychange'))
  await f.advance(4100)
  assert.deepEqual(f.requests,['GET','checkout'])
  await f.advance(900)
  assert.deepEqual(f.requests,['GET','checkout','refresh'])
  assert.equal(f.updates,1)
  assert.equal(f.element('soloRefresh').hidden,true)
  assert.equal(f.element('soloOffer').hidden,true)
  window.dispatchEvent(new Event('focus'))
  await f.advance(5000)
  assert.equal(f.requests.length,3)
})

test('a return without payment keeps a manual check and never grants access',async t=>{
  const f=fixture(t,{replies:[inactive,{...inactive,checkoutUntil:180},active]})
  await f.billing.load(true)
  assert.equal(f.updates,0)
  assert.equal(f.element('soloRefresh').hidden,false)
  assert.equal(f.element('soloAction').hidden,true)
  assert.match(f.element('soloMessage').textContent,/hasn’t been confirmed/)
  await f.element('soloRefresh').onclick()
  await f.advance(5100)
  assert.deepEqual(f.requests,['GET','refresh','refresh'])
  assert.equal(f.updates,1)
})

test('a blocked popup starts checking only once the secure link has been opened',async t=>{
  const f=fixture(t,{replies:[inactive,{ok:true,url},active]})
  await f.billing.load()
  await f.element('soloAction').onclick()
  window.dispatchEvent(new Event('focus'))
  await f.advance(5100)
  assert.equal(f.requests.length,2)
  f.element('soloLink').onclick()
  document.hidden=true
  document.dispatchEvent(new Event('visibilitychange'))
  await f.advance(500)
  assert.equal(f.requests.length,2)
  document.hidden=false
  document.dispatchEvent(new Event('visibilitychange'))
  await f.advance(10)
  assert.deepEqual(f.requests,['GET','checkout','refresh'])
  assert.equal(f.updates,1)
})

test('closing the dialog aborts an in-flight automatic check and discards late success',async t=>{
  let finish
  const f=fixture(t,{popup:true,replies:[inactive,{ok:true,url},new Promise(resolve=>{finish=resolve})]})
  await f.billing.load()
  await f.element('soloAction').onclick()
  window.dispatchEvent(new Event('focus'))
  await f.advance(5500)
  assert.equal(f.requests.at(-1),'refresh')
  f.element('cloud').open=false
  f.billing.reset()
  assert.equal(f.signals.at(-1).aborted,true)
  finish(active)
  await f.advance(100)
  assert.equal(f.updates,0)
  assert.equal(f.element('soloPanel').hidden,true)
  assert.equal(f.element('soloTest').hidden,true)
})

test('an account switch cancels a scheduled check before it reaches the network',async t=>{
  const f=fixture(t,{popup:true,replies:[inactive,{ok:true,url}]})
  await f.billing.load()
  await f.element('soloAction').onclick()
  window.dispatchEvent(new Event('focus'))
  f.switchAccount()
  await f.advance(5100)
  assert.deepEqual(f.requests,['GET','checkout'])
  assert.equal(f.element('soloPanel').hidden,true)
  assert.equal(f.updates,0)
})

test('returning from management can end access and keeps the portal available',async t=>{
  const f=fixture(t,{mode:'prod',popup:true,replies:[active,{ok:true,url},{...inactive,managed:true}]})
  await f.billing.load()
  assert.equal(f.element('soloTest').hidden,true)
  await f.element('soloAction').onclick()
  window.dispatchEvent(new Event('focus'))
  await f.advance(5500)
  assert.deepEqual(f.requests,['GET','portal','refresh'])
  assert.equal(f.updates,1)
  assert.equal(f.element('soloAction').hidden,false)
  assert.equal(f.element('soloAction').textContent,'Manage subscription')
  assert.equal(f.element('soloOffer').hidden,true)
  assert.deepEqual(f.events,[])
})

test('closed registrations show support instead of an unusable notification button',async t=>{
  const f=fixture(t,{replies:[{...unavailable,canNotify:false}]})
  await f.billing.load()
  assert.equal(f.element('soloNotify').hidden,true)
  assert.match(f.element('soloMessage').textContent,/support/)
  await f.element('soloNotify').onclick()
  assert.deepEqual(f.requests,['GET'])
})

test('unavailable checkout offers one explicit account email opt-in, never an automatic submission',async t=>{
  let finish
  const f=fixture(t,{replies:[unavailable,new Promise(resolve=>{finish=resolve}),inactive]})
  await f.billing.load(true)
  assert.equal(f.element('soloNotify').hidden,false)
  assert.equal(f.element('soloTest').hidden,true)
  assert.equal(f.element('soloRefresh').hidden,true)
  assert.equal(f.element('soloAction').hidden,true)
  assert.match(f.element('soloMessage').textContent,/No charge/)
  window.dispatchEvent(new Event('focus'))
  await f.advance(5000)
  assert.deepEqual(f.requests,['GET'])
  const first=f.element('soloNotify').onclick()
  await f.element('soloNotify').onclick()
  assert.equal(f.element('soloNotify').disabled,true)
  finish({ok:true,notified:true})
  await first
  assert.equal(f.element('soloNotify').hidden,true)
  assert.match(f.element('soloMessage').textContent,/We’ll email you/)
  await f.element('soloNotify').onclick()
  assert.deepEqual(f.requests,['GET','notify'])
  assert.deepEqual(f.events,[])
  assert.deepEqual(f.opens,[])
  assert.equal(f.updates,0)
  await f.billing.load()
  assert.equal(f.element('soloNotify').hidden,true)
  assert.equal(f.element('soloAction').hidden,false)
  await f.element('soloNotify').onclick()
  assert.deepEqual(f.requests,['GET','notify','GET'])
})

test('failed notification requests remain retryable and require an explicit success receipt',async t=>{
  const f=fixture(t,{replies:[unavailable,{ok:true,notified:false},{ok:false,error:'unavailable'},{ok:true,notified:true}]})
  await f.billing.load()
  for(let i=0;i<2;i++){
    await f.element('soloNotify').onclick()
    assert.equal(f.element('soloNotify').disabled,false)
    assert.equal(f.element('soloNotify').hidden,false)
    assert.match(f.element('soloMessage').textContent,/Couldn’t save/)
  }
  await f.element('soloNotify').onclick()
  assert.equal(f.element('soloNotify').hidden,true)
  assert.deepEqual(f.requests,['GET','notify','notify','notify'])
})

test('another account cannot use the previous email opt-in or see a late confirmation',async t=>{
  let finish
  const f=fixture(t,{replies:[unavailable,new Promise(resolve=>{finish=resolve}),inactive]})
  await f.billing.load()
  const request=f.element('soloNotify').onclick()
  f.switchAccount()
  await f.billing.load()
  finish({ok:true,notified:true})
  await request
  assert.equal(f.element('soloNotify').hidden,true)
  assert.equal(f.element('soloMessage').textContent,'')
  assert.equal(f.element('soloAction').hidden,false)
})

test('unpaid return without reservation can immediately start a new checkout',async t=>{
  const f=fixture(t,{popup:true,replies:[inactive,inactive,{ok:true,url}]})
  await f.billing.load(true)
  assert.equal(f.element('soloRefresh').hidden,true)
  assert.equal(f.element('soloAction').hidden,false)
  await f.element('soloAction').onclick()
  assert.deepEqual(f.requests,['GET','refresh','checkout'])
  assert.equal(f.updates,0)
})

test('abandoned checkout triggers one reconciliation at expiry and restores the action',async t=>{
  const f=fixture(t,{popup:true,replies:[inactive,{ok:true,url},{...inactive,checkoutUntil:125},inactive]})
  await f.billing.load()
  await f.element('soloAction').onclick()
  window.dispatchEvent(new Event('focus'))
  await f.advance(5100)
  assert.equal(f.element('soloAction').hidden,true)
  assert.equal(f.element('soloRefresh').hidden,false)
  await f.advance(19899)
  assert.deepEqual(f.requests,['GET','checkout','refresh'])
  await f.advance(1)
  assert.equal(f.element('soloAction').hidden,false)
  assert.equal(f.element('soloRefresh').hidden,true)
  assert.equal(f.updates,0)
  await f.advance(100000)
  assert.deepEqual(f.requests,['GET','checkout','refresh','refresh'])
})

test('a reservation discovered on initial GET can reconcile to active access at expiry',async t=>{
  const f=fixture(t,{replies:[{...inactive,checkoutUntil:112},active]})
  await f.billing.load()
  assert.equal(f.element('soloAction').hidden,true)
  await f.advance(12000)
  assert.deepEqual(f.requests,['GET','refresh'])
  assert.equal(f.element('soloAction').textContent,'Manage subscription')
  assert.equal(f.updates,1)
})

test('reservation expiry is canceled on close, account switch, and early payment confirmation',async t=>{
  const f=fixture(t,{replies:[{...inactive,checkoutUntil:105},{...inactive,checkoutUntil:109},{...inactive,checkoutUntil:115},active]})
  await f.billing.load()
  f.element('cloud').open=false
  f.billing.reset()
  await f.advance(6000)
  assert.deepEqual(f.requests,['GET'])
  f.element('cloud').open=true
  await f.billing.load()
  f.switchAccount()
  await f.advance(4000)
  assert.deepEqual(f.requests,['GET','GET'])
  assert.equal(f.element('soloPanel').hidden,true)
  await f.billing.load()
  await f.element('soloRefresh').onclick()
  await f.advance(8000)
  assert.deepEqual(f.requests,['GET','GET','GET','refresh'])
  assert.equal(f.updates,1)
})
