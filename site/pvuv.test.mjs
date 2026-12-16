import test from 'node:test'
import assert from 'node:assert/strict'
import {eventFor,reporter} from './pvuv.js'

const config={origin:'https://example.org',site:'demoSite',checkout:[]}
const base={visitor:crypto.randomUUID(),session:crypto.randomUUID(),channel:'github',campaign:'camp09',device:'tablet'}
const event=(step,params={},page='writer')=>eventFor(config,page,{...base,step,...params})

test('PVUV events use a fixed route and strict categories without free text, account or paper data',()=>{
  const sample=event('open_editor',{method:'import',email:'canary@example.org',id:'canary',paper:'canary.tex',
    title:'canary study',referrer:'https://private.example.org/?canary',hash:'#paper/canary'})
  assert.equal(sample.u,'https://example.org/write/?utm_source=github&utm_campaign=camp09')
  assert.deepEqual(sample.p,{channel:'github',campaign:'camp09',device:'tablet',method:'import'})
  assert.equal(sample.cl,1)
  assert(!JSON.stringify(sample).includes('canary'))
  assert.equal(event('pageview',{channel:'direct',campaign:''},'guide').u,'https://example.org/overleaf-alternatives/')
  assert.equal(event('pageview',{},'some-paper.tex'),undefined)
  for(const extra of [{method:'canary.tex'},{channel:'user@mail'},{campaign:'doi=12'},{visitor:'id'},
    {session:'user@mail'},{device:'iPhone of X'},{step:'toString'}])
    assert.equal(event('open_editor',{method:'blank',...extra}),undefined)
})

test('Paid intent is limited to known proposed prices, and payment clicks require an active link',()=>{
  for(const step of ['paid_plan_click','paid_intent']){
    for(const plan of ['hosted-free','private','unknown','self-hosted']) assert.equal(event(step,{plan}),undefined)
    assert.equal(event(step,{plan:'solo'}).p.plan,'solo')
  }
  assert.equal(event('payment_link_click',{plan:'solo'}),undefined)
  for(const step of ['purchase','payment_success','subscription','revenue','identify']) assert.equal(event(step),undefined)
  const paid=eventFor({...config,checkout:['team']},'homepage',{...base,step:'payment_link_click',plan:'team',revenue:12})
  assert.equal(paid.p.plan,'team')
  assert.equal(paid.p.revenue,undefined)
})

test('Anonymous PVUV page views and steps stay separate from D1, QA, previews and privacy signals',async t=>{
  const saved=new Map()
  function set(name,value){
    if(!saved.has(name))saved.set(name,Object.getOwnPropertyDescriptor(globalThis,name))
    Object.defineProperty(globalThis,name,{value,configurable:true})
  }
  t.after(()=>{for(const [key,desc] of saved)desc?Object.defineProperty(globalThis,key,desc):delete globalThis[key]})
  const calls=[]
  set('fetch',async(url,opts)=>{calls.push({url,opts,body:JSON.parse(opts.body)});throw Error('offline')})
  set('navigator',{})
  set('location',{origin:config.origin,pathname:'/',search:'?comment=canary',hash:'#paper/canary'})
  const state={...base,test:false}
  const create=()=>reporter('homepage',false,config)
  reporter('homepage',true,config)(state,'visit')
  location.origin='https://preview.example.org';create()(state,'visit')
  location.origin=config.origin;location.search='?qa=0&qa=1';create()(state,'visit')
  location.search='';navigator.doNotTrack='1';create()(state,'visit')
  navigator.doNotTrack='0';navigator.globalPrivacyControl=true;create()(state,'visit')
  navigator.globalPrivacyControl=false
  assert.equal(calls.length,0)
  const send=create()
  send(state,'visit')
  send(state,'pricing_view')
  send(state,'plan_click','solo')
  send(state,'paid_intent','solo')
  send(state,'feedback','','private note')
  assert.deepEqual(calls.map(r=>r.body.e),['pageview','pricing_view','plan_click','paid_plan_click','paid_intent'])
  assert.equal(new Set(calls.map(r=>r.body.sid)).size,1)
  for (const {url,opts,body} of calls){
    assert.equal(url,'https://in.pvuv.ai/in')
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.referrerPolicy,'no-referrer')
    assert.equal(opts.redirect,'error')
    assert.notEqual(body.sid,state.session)
    assert(!/canary|private note/.test(opts.body))
  }
  create()(state,'visit')
  assert.equal(calls.at(-1).body.sid,calls[0].body.sid)
  send({...base,test:false},'start_writing')
  assert.notEqual(calls.at(-1).body.sid,calls[0].body.sid)
  assert.equal(calls.at(-2).body.e,'pageview')
})
