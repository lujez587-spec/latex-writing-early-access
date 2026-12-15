import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {onRequest as journey} from './functions/api/journey.js'
import {onRequest as signup} from './functions/api/waitlist.js'
import {attribution,startJourney} from './journey.js'
import {offers} from './growth-config.js'

const host='https://example.org'
function database(name){
  const db=new DatabaseSync(':memory:')
  const migration=readFileSync(new URL('./analytics/'+name+'.sql',import.meta.url),'utf8')
  db.exec(migration)
  db.exec(migration)
  function prepare(sql){
    const st=db.prepare(sql)
    return {run:async()=>st.run(),bind:(...values)=>({run:()=>st.run(...values)})}
  }
  function batch(statements){
    db.exec('BEGIN')
    try{
      const result=statements.map(st=>st.run())
      db.exec('COMMIT')
      return result
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  return {db,prepare,batch,rows:sql=>db.prepare(sql).all()}
}
const config=()=>({SITE_ORIGIN:host,METRICS:database('schema'),LIST:database('waitlist'),SIGNUPS:'open'})
const baseline={session:crypto.randomUUID(),seq:1,entry:'guide',device:'tablet',channel:'github',
  campaign:'camp09',step:'visit',plan:'',value:'',test:false}
async function send(env,props,origin=host,qa='',ref=origin,fn=journey){
  const json=fn===journey
  const body=json?JSON.stringify({...baseline,...props}):new URLSearchParams(props).toString()
  const request=new Request(origin+'/api/'+(json?'journey':'waitlist')+qa,{method:'POST',body,
    headers:{Origin:ref,'Content-Type':json?'application/json':'application/x-www-form-urlencoded',
      'Content-Length':String(Buffer.byteLength(body))}})
  const promises=[]
  const reply=await fn({env,request,waitUntil:p=>promises.push(p)})
  await Promise.all(promises)
  return reply.status
}

test('Step records keep a hash, deduplicate steps and isolate preview, QA and live',async()=>{
  const env=config()
  const call=props=>send(env,props)
  for (const [seq,step,plan,value] of [[4,'first_edit'],[1,'visit'],[1,'visit'],[2,'chooser_view'],
    [3,'open_editor','','import'],[8,'plan_click','solo'],[9,'plan_click','team'],
    [10,'plan_click','solo'],[11,'paid_intent','solo'],[12,'feedback','','useful'],
    [13,'import_attempt'],[14,'import_preview'],[15,'import_error']]){
    assert.equal(await call({step,seq,plan:plan||'',value:value||''}),204)
  }
  assert.equal(await send(env,{},'https://other.example.org'),204)
  assert.equal(await send(env,{step:'first_edit',seq:4},host,'?qa=1'),204)
  assert.equal(await call({seq:5,step:'pdf_ready',test:true}),204)
  const rows=env.METRICS.rows('SELECT * FROM journey_events')
  assert.equal(rows.filter(x=>x.cohort==='live').length,11)
  assert.equal(rows.filter(x=>x.cohort==='test').length,3)
  assert.equal(new Set(rows.map(x=>x.session_hash)).size,2)
  assert(!JSON.stringify(rows).includes(baseline.session))
  assert(rows.every(x=>/^[a-f0-9]{64}$/.test(x.session_hash)))
  assert.equal(env.LIST.rows('SELECT * FROM lead_signals').length,0)
  env.METRICS.db.exec("UPDATE journey_events SET day=date('now','-35 days')")
  await call({session:crypto.randomUUID()})
  assert.equal(env.METRICS.rows('SELECT * FROM journey_events').length,1)
})

test('No raw content, arbitrary UTM tags, cross-origin posts or unconfigured payment events',async()=>{
  const env=config()
  for(const props of [{email:'qa@example.org'},{file:'paper.tex'},{campaign:'group@school.edu'},{campaign:'camp00'},
    {session:'username'},{step:'novel'},{entry:'paper.tex'},{channel:'custom'},{step:'feedback',value:'file.tex',seq:3},
    {step:'pdf_ready',value:'file.tex',seq:3},{step:'plan_click',seq:2},{step:'paid_intent',seq:3,plan:'private'},
    {step:'private_inquiry',seq:2,plan:'team'},{test:'false'},{device:'iPadOS'},{seq:-1},{seq:1,step:'editor_ready'},
    {step:'open_editor',seq:2,value:'doi'},{step:'waitlist_submit',seq:4,plan:'private'}])
    assert.equal(await send(env,props),400,JSON.stringify(props))
  assert.equal(await send(env,{value:'x'.repeat(515)}),413)
  assert.equal(await send(env,{},host,'','https://example.net'),403)
  const payment={seq:8,step:'payment_link_click',plan:'solo'}
  assert.equal(await send(env,payment),400)
  assert.equal(env.METRICS.rows('SELECT * FROM journey_events').length,0)
  env.CHECKOUT_PLANS='solo'
  assert.equal(await send(env,payment),204)
  assert.equal(await send(env,{...payment,plan:'team'}),400)
  env.METRICS.prepare=()=>{throw Error('offline')}
  assert.equal(await send(env,{}),503)
})

test('Only the exact opt-in counts, and a prior waitlist signup can later show willingness to pay',async()=>{
  const env=config()
  const apply=data=>send(env,{email:'QA@EXAMPLE.ORG',plan:'solo',...data},host,'',host,signup)
  const base={channel:'github',campaign:'launch'}
  for(const data of [{intent:'yes'},{plan:'team',intent:offers.solo},{plan:'hosted-free',intent:offers.team},
    {heard_from:'custom@address.net'},{channel:'my URL'},{campaign:'someone'}])assert.equal(await apply(data),422)
  assert.equal(await apply({...base,plan:'hosted-free'}),200)
  assert.equal(await apply(base),200)
  assert.equal(env.LIST.rows("SELECT * FROM lead_signals WHERE signal='paid-intent'").length,0)
  assert.equal(await apply({...base,intent:offers.solo}),200)
  assert.equal(await apply({channel:'x',heard_from:'friend',intent:offers.solo}),200)
  assert.equal(await apply({plan:'team',heard_from:'community',intent:offers.team}),200)
  assert.equal(await apply({plan:'private',heard_from:'other'}),200)
  assert.equal(env.LIST.rows('SELECT * FROM requests').length,2)
  const confirmed=env.LIST.rows("SELECT * FROM lead_signals WHERE signal='paid-intent' ORDER BY plan")
  assert.equal(confirmed.length,2)
  assert.equal(confirmed[0].offer,offers.solo)
  assert.equal(confirmed[0].heard_from,'friend')
  assert.equal(confirmed[0].channel,'github')
  assert.equal(confirmed[0].campaign,'launch')
  assert.equal(env.METRICS.rows('SELECT * FROM journey_events').length,0)
  env.LIST.db.exec("DELETE FROM requests WHERE kind='waitlist'")
  assert.equal(env.LIST.rows('SELECT * FROM lead_signals').length,1)
  env.LIST.db.exec('DROP TABLE lead_signals')
  assert.equal(await apply(base),503)
  assert.equal(env.LIST.rows("SELECT * FROM requests WHERE kind='waitlist'").length,0)
})

test('Tags and referrers reduce to categories, never full URLs',()=>{
  const source=(q,url='')=>attribution(new URLSearchParams(q),url,host)
  assert.deepEqual(source('utm_source=HN&utm_campaign=camp01'),{channel:'hackernews',campaign:'camp01'})
  assert.deepEqual(source('utm_source=MyPaper&utm_campaign=abc@example.com'),{channel:'other',campaign:''})
  assert.equal(source('','https://gemini.google.com/myquery').channel,'ai')
  assert.equal(source('','https://www.google.com/?q=research').channel,'google')
  assert.equal(source('','https://notgithub.com').channel,'other')
  assert.equal(source('',host+'/write/?qa=1').channel,'direct')
})

test('A blocked collector never blocks writing. Explicit feedback can retry. GPC suppresses collection.',async t=>{
  const old=new Map()
  const replace=(key,value)=>{
    if(!old.has(key))old.set(key,Object.getOwnPropertyDescriptor(globalThis,key))
    Object.defineProperty(globalThis,key,{configurable:true,value})
  }
  t.after(()=>{for(const [k,v] of old)v?Object.defineProperty(globalThis,k,v):delete globalThis[k]})
  const sent=[]
  replace('navigator',{globalPrivacyControl:true})
  replace('fetch',async(url,init)=>{sent.push(JSON.parse(init.body));return {status:sent.length===2?503:204}})
  assert.equal(startJourney('writer',true,false).enabled,false)
  replace('navigator',{doNotTrack:'1'})
  assert.equal(startJourney('writer',true,false).enabled,false)
  assert.equal(sent.length,0)
  replace('navigator',{})
  replace('location',{search:'?utm_source=reddit&utm_campaign=untrusted',origin:host})
  replace('document',{referrer:''})
  replace('screen',{width:1194,height:834})
  replace('matchMedia',()=>({matches:true}))
  const j=startJourney('writer',true,true)
  assert.equal(await j.record('feedback',{value:'useful'}),false)
  assert.equal(await j.record('feedback',{value:'useful'}),true)
  assert.equal(await j.record('feedback',{value:'useful'}),true)
  assert.equal(sent.length,3)
  assert(sent.every(e=>e.test&&e.device==='tablet'&&e.channel==='reddit'&&!e.campaign))
  assert.equal(sent[0].step,'visit')
  assert.equal(sent[1].seq,2)
  assert.equal(sent[2].seq,3)
})
