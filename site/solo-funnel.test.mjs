import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {onRequest} from './functions/api/journey.js'
import {continuePricing,onExposure,resumePricing,soloFunnel} from './solo-funnel.js'
import {eventFor} from './pvuv.js'

const origin='https://paperharbor.org'
function install(t,values){
  for(const [name,value] of Object.entries(values)){
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{configurable:true,value})
    t.after(()=>descriptor?Object.defineProperty(globalThis,name,descriptor):delete globalThis[name])
  }
}

test('Reach accepts only anonymous action enums, handles out-of-order duplicate requests and excludes QA and opt-outs',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync(new URL('./analytics/solo-reach.sql',import.meta.url),'utf8'))
  const env={SITE_ORIGIN:origin,WAFFO_MODE:'prod',METRICS:{prepare(sql){
    const stmt=db.prepare(sql)
    return {bind:(...a)=>({run:()=>stmt.run(...a)})}
  }}}
  const visitor=crypto.randomUUID()
  const send=async(stage,props={},headers={},suffix='')=>{
    const body=JSON.stringify({stage,visitor,source:'pricing',...props})
    const request=new Request(origin+'/api/journey'+suffix,{method:'POST',body,
      headers:{Origin:origin,'Content-Type':'application/json','Content-Length':String(body.length),...headers}})
    return (await onRequest({request,env})).status
  }
  for(const stage of ['checkout','click','view','click'])assert.equal(await send(stage),204)
  for(const v of [{source:'backups'},{email:'user@example.org'},{stage:'paid'},{visitor:'private'}]){
    assert.equal(await send('click',v),400)
  }
  assert.equal(await send('view',{source:'export'},{DNT:'1'}),204)
  assert.equal(await send('view',{source:'export'},{'Sec-GPC':'1'}),204)
  assert.equal(await send('view',{source:'export'},{},'?qa=1'),204)
  assert.equal(await send('view',{},{Origin:'https://another.example'}),403)
  assert.equal(await send('view',{visitor:'x'.repeat(513)},{'Content-Length':'12'}),413)
  const records=db.prepare('SELECT * FROM solo_reach ORDER BY cohort').all()
  assert.equal(records.length,2)
  assert.equal(records[1].cohort,'test')
  assert.equal(records[0].opened,1)
  assert.equal(records[0].clicked,1)
  assert.equal(records[1].clicked,0)
  assert(!JSON.stringify(records).includes(visitor))
})

test('One second of uninterrupted, unobstructed foreground visibility or a fast click. No downloads inferred',t=>{
  let callback,visible=true,seen=0
  const events={}
  const target={addEventListener:(type,listener)=>{events[type]=listener}}
  const button={getBoundingClientRect:()=>({x:5,y:5,width:120,height:44}),contains:el=>el===button}
  const doc={...target,visibilityState:'visible',elementFromPoint:()=>visible?button:null}
  install(t,{window:target,document:doc,IntersectionObserver:class{
    constructor(fn){callback=fn}
    observe(el){assert.equal(el,button)}
  }})
  t.mock.timers.enable({apis:['setTimeout']})
  const tick=n=>t.mock.timers.tick(n)
  const ratio=intersectionRatio=>callback([{isIntersecting:true,intersectionRatio}])
  onExposure(button,()=>seen++)
  ratio(.49);tick(1200);ratio(.5);tick(980)
  doc.visibilityState='hidden';events.visibilitychange();tick(2000)
  doc.visibilityState='visible';events.visibilitychange();tick(999)
  visible=false;tick(100)
  assert.equal(seen,0)
  visible=true;events.close();tick(1000)
  assert.equal(seen,1)
})

test('Only the matching surface reports Solo events. No browser event can claim payment',()=>{
  const config={site:'demo',checkout:['solo'],origin}
  const params={channel:'direct',device:'desktop',campaign:'',visitor:crypto.randomUUID(),
    session:crypto.randomUUID(),alias:crypto.randomUUID()}
  for(const [page,source] of [['homepage','pricing'],['writer','export']]){
    for(const stage of ['view','click','checkout']){
      const input={...params,step:'solo_'+source+'_'+stage}
      const event=eventFor(config,page,input)
      assert.equal(event.uid,'ph-'+params.alias)
      assert.equal(event.p.placement,source)
      assert.equal(eventFor(config,page==='writer'?'homepage':'writer',input),undefined)
      assert.equal(eventFor({...config,checkout:[]},page,input),undefined)
    }
    assert.equal(eventFor(config,page,{...params,step:'solo_'+source+'_paid'}),undefined)
  }
})

test('Fast clicks imply one view. Billing aliases last one verification handoff, browser keys rotate independently',async t=>{
  const map=new Map(),reaches=[],actions=[]
  const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
  install(t,{sessionStorage:storage,localStorage:storage,navigator:{},
    fetch:async(_url,init)=>{reaches.push(JSON.parse(init.body));return {ok:true}}})
  let state={seen:[],pvAlias:crypto.randomUUID()},allowed=true
  const f=soloFunnel('pricing',()=>state,(_,action)=>actions.push(action),()=>{},()=>allowed)
  const entry=f.click()
  f.click()
  assert.deepEqual(actions,['solo_pricing_view','solo_pricing_click'])
  assert.equal(reaches[0].visitor,reaches[1].visitor)
  assert.notEqual(reaches[0].visitor,entry.pv)
  continuePricing(entry)
  assert.deepEqual(resumePricing(),entry)
  assert.equal(resumePricing(),undefined)
  state={seen:[],pvAlias:crypto.randomUUID()}
  f.click()
  assert.equal(reaches[0].visitor,reaches[2].visitor)
  storage.setItem('ph-solo-reach',JSON.stringify({since:Date.now()-29*86400000,id:reaches[0].visitor}))
  state={seen:[]}
  f.click()
  assert.notEqual(reaches[0].visitor,reaches[4].visitor)
  allowed=false
  assert.equal(f.click(),undefined)
  f.checkout()
  assert.equal(reaches.length,6)
})
