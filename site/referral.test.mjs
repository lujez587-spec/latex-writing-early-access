import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {onRequest} from './functions/api/journey.js'
import {firstTouch,registrationHeaders,browserKey} from './first-touch.js'
import {isSiteLabel} from './referral.js'
import {landingSite} from './site-label.js'
import {eventFor} from './pvuv.js'
import {attribution} from './journey.js'

const origin='https://paperharbor.org'
const pick=(tag,ref='')=>landingSite(new URLSearchParams({utm_source:tag}),ref,origin)
const url='https://www.AlternativeTo.net/software/demo?title=secret#canary'

test('Sources reduce to a public site. No query, file, private host or raw tag enters PVUV',()=>{
  assert.equal(pick('ProductHunt.com',url),'producthunt.com')
  assert.equal(pick('directory',url),'alternativeto.net')
  assert.equal(pick('','https://personal.tools.co.uk/name'),'tools.co.uk')
  assert.equal(pick('','https://www.sites.com.cn/start'),'sites.com.cn')
  assert.equal(pick('','https://alice.id.me/start'),'id.me')
  assert.equal(pick('ph'),'producthunt.com')
  assert.equal(pick('','https://t.co/abc'),'x.com')
  assert.equal(pick('','https://sub.paperharbor.org/'),'direct')
  assert.equal(pick(''),'direct')
  assert.equal(pick('someone@private.com',url),'alternativeto.net')
  assert.equal(attribution(new URLSearchParams('utm_source=reddit.com'),'',origin).channel,'reddit')
  const base={step:'signup_complete',session:crypto.randomUUID(),visitor:crypto.randomUUID(),channel:'other',device:'tablet',campaign:''}
  const event=site=>eventFor({site:'demo',origin,checkout:['solo']},'guide',{...base,site})
  for(const v of ['192.168.1.1','my-paper.docx','alice.id.me','paper.tex','secret.zip','user@example.org','a.b.local','private.internal','secret#name.io','co.uk','https://secret.com','abc0123456789abcdef.com',url]){
    assert(!isSiteLabel(v),v)
    assert(!event(v).p.first_site,v)
  }
  const safe=event(pick('',url))
  assert.equal(safe.p.first_site,'alternativeto.net')
  assert.equal(new URL(safe.u).searchParams.get('utm_source'),'alternativeto.net')
  assert(!JSON.stringify(safe).match(/secret|canary|software/))
})

function setup(t){
  const store=new Map(),requests=[]
  const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}
  const globals={document:{referrer:url},navigator:{},location:{origin,search:''},localStorage:storage,
    fetch:async(path,init)=>{requests.push({path,init});return {status:204}}}
  for(const [k,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,k)
    Object.defineProperty(globalThis,k,{configurable:true,value})
    t.after(()=>old?Object.defineProperty(globalThis,k,old):delete globalThis[k])
  }
  return {store,requests,...globals}
}

test('Direct returns and later links do not steal first touch. Old CTA keys, QA and PVUV stay separate',async t=>{
  const {store,requests,document,location,navigator}=setup(t)
  const old=crypto.randomUUID()
  store.set('ph-solo-reach',JSON.stringify({id:old,since:Date.now()}))
  const start=(tag='',test=false)=>firstTouch(new URLSearchParams({utm_source:tag}),test)
  assert.equal(start(),'alternativeto.net')
  await Promise.resolve()
  const {visitor,site}=JSON.parse(requests[0].init.body)
  assert.equal(site,'alternativeto.net')
  assert.notEqual(visitor,old)
  assert.equal(browserKey().id,visitor)
  assert.equal(requests[0].init.credentials,'omit')
  assert.equal(requests[0].init.referrerPolicy,'no-referrer')
  document.referrer=''
  assert.equal(start(),'alternativeto.net')
  assert.equal(start('reddit.com'),'alternativeto.net')
  assert.equal(requests.length,1)
  assert.equal(start('producthunt.com',true),'producthunt.com')
  assert.notEqual(browserKey(true).id,visitor)
  assert.equal(requests[1].path,'/api/journey?qa=1')
  const fields={'X-PaperHarbor-Source':site}
  assert.deepEqual(registrationHeaders('register'),fields)
  assert.deepEqual(registrationHeaders('googleFinish'),fields)
  assert.deepEqual(registrationHeaders('login'),{})
  location.search='?qa=0&qa=1'
  assert.deepEqual(registrationHeaders('register'),{})
  location.search=''
  navigator.globalPrivacyControl=true
  assert.equal(start(),undefined)
  assert.deepEqual(registrationHeaders('register'),{})
  navigator.globalPrivacyControl=false
  navigator.doNotTrack='1'
  assert.deepEqual(registrationHeaders('googleFinish'),{})
  navigator.doNotTrack='0'
  store.set('ph-reach-v2',JSON.stringify({id:visitor,site,since:Date.now()-28*86400000}))
  assert.deepEqual(registrationHeaders('register'),{})
  assert.equal(start('github.com'),'github.com')
  assert.notEqual(browserKey().id,visitor)
})

test('Referral visits share the anonymous reach hash only, with immutable first site and bounded retention',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  for(const name of ['solo-reach','referral-visits','referral-visits'])db.exec(readFileSync(new URL('./analytics/'+name+'.sql',import.meta.url),'utf8'))
  const metrics={prepare(sql){const run=async(...args)=>db.prepare(sql).run(...args);return {run:()=>run(),bind:(...args)=>({run:()=>run(...args)})}}}
  const env={METRICS:metrics,SITE_ORIGIN:origin,WAFFO_MODE:'prod'}
  const visitor=crypto.randomUUID()
  const send=async(params,headers={},query='')=>{
    const body=JSON.stringify({visitor,...params}),pending=[]
    const request=new Request(origin+'/api/journey'+query,{method:'POST',body,
      headers:{Origin:origin,'Content-Type':'application/json','Content-Length':String(body.length),...headers}})
    const response=await onRequest({request,env,waitUntil:p=>pending.push(p)})
    await Promise.all(pending)
    return response.status
  }
  const site='alternativeto.net'
  for(const bad of [{site:'person@org.com'},{site:'example.docx'},{site:'user.id.me'},{site,source:'pricing'},{site,stage:'paid'},{site,email:'a@b.com'}]){
    assert.equal(await send(bad),400)
  }
  assert.equal(await send({site},{DNT:'1'}),204)
  assert.equal(await send({site},{'Sec-GPC':'1'}),204)
  assert.equal(db.prepare('SELECT count(*) n FROM referral_visits').get().n,0)
  assert.equal(await send({site},{Origin:'https://github.com'}),403)
  assert.equal(await send({site}),204)
  assert.equal(await send({site:'github.com'}),204)
  assert.equal(await send({site:'github.com'},{},'?qa=1'),204)
  db.exec("UPDATE referral_visits SET day=date('now','-1 day') WHERE cohort='live'")
  assert.equal(await send({site:'reddit.com'}),204)
  for(const source of ['pricing','export'])assert.equal(await send({source,stage:'click'}),204)
  const rows=db.prepare('SELECT * FROM referral_visits').all()
  assert.equal(rows.length,3)
  assert.equal(new Set(rows.map(r=>r.visitor_hash)).size,2)
  assert(!JSON.stringify(rows).includes(visitor))
  assert(rows.filter(r=>r.cohort==='live').every(r=>r.site===site))
  assert.equal(db.prepare('SELECT count(*) n FROM solo_reach JOIN referral_visits USING(day,cohort,visitor_hash) WHERE site=?').get(site).n,2)
  db.exec("UPDATE referral_visits SET day=date('now','-35 days') WHERE cohort='test'")
  assert.equal(await send({site}),204)
  assert.equal(db.prepare('SELECT count(*) n FROM referral_visits').get().n,2)
})
