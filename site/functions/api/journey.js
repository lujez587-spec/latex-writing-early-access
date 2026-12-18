import {channels, validCampaign, plans, offers, uuid} from '../../growth-config.js'
import {rawBody} from '../raw-body.js'
import {isSiteLabel} from '../../referral.js'

const plain = new Set(['start_writing','chooser_view','import_attempt','import_error','import_preview','signup_view','signup_complete','login_complete',
  'editor_ready','first_edit','compile_error','pdf_ready','pdf_download','source_download','pricing_view'])
const allowed = new Set(['session','seq','entry','device','channel','campaign','step','plan','value','test'])
const digest = async value => {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
}

async function visitSite({env,data,url,reply,waitUntil}){
  const {visitor,site}=data
  if(Object.keys(data).length!==2 || !uuid(visitor) || !isSiteLabel(site))return reply(400)
  const cohort=url.origin===env.SITE_ORIGIN && !url.searchParams.getAll('qa').includes('1')?'live':'test'
  const hash=await digest('solo-v1/'+cohort+'/'+visitor)
  // One label per rotating visitor even across concurrent tabs and days.
  await env.METRICS.prepare(
    "INSERT OR IGNORE INTO referral_visits(day,cohort,visitor_hash,site) VALUES(date('now'),?,?,"+
    "COALESCE((SELECT site FROM referral_visits WHERE cohort=? AND visitor_hash=? ORDER BY day LIMIT 1),?))"
  ).bind(cohort,hash,cohort,hash,site).run()
  if(waitUntil)waitUntil(env.METRICS.prepare(
    "DELETE FROM referral_visits WHERE (day,cohort,visitor_hash) IN "+
    "(SELECT day,cohort,visitor_hash FROM referral_visits WHERE day < date('now','-34 days') LIMIT 250)"
  ).run().catch(()=>{}))
  return reply(204)
}

async function reach({env,data,url,reply}){
  const {source,visitor,stage}=data
  if(Object.keys(data).length!==3 || !uuid(visitor) || !['pricing','export'].includes(source) ||
     !['view','click','checkout'].includes(stage) || env.WAFFO_MODE!=='prod')return reply(400)
  const cohort=url.origin===env.SITE_ORIGIN && !url.searchParams.getAll('qa').includes('1')?'live':'test'
  const hash=await digest('solo-v1/'+cohort+'/'+visitor)
  // A rapid click also implies exposure. Simultaneous keepalive requests may
  // arrive in reverse order and must never downgrade a recorded step.
  await env.METRICS.prepare(
    "INSERT INTO solo_reach(day,cohort,source,visitor_hash,clicked,opened) VALUES(date('now'),?,?,?,?,?) "+
    "ON CONFLICT(day,cohort,source,visitor_hash) DO UPDATE SET clicked=MAX(clicked,excluded.clicked),"+
    "opened=MAX(opened,excluded.opened)"
  ).bind(cohort,source,hash,Number(stage!=='view'),Number(stage==='checkout')).run()
  return reply(204)
}

function acceptable(data, env) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).some(k => !allowed.has(k))) return false
  const {session,seq,entry,device,channel,campaign,step,plan,value,test}=data
  if (!uuid(session) || !Number.isSafeInteger(seq) || seq < 1 || seq > 512 || typeof test !== 'boolean' ||
      !['homepage','guide','writer'].includes(entry) || !['desktop','tablet','phone'].includes(device) ||
      !channels.has(channel) || !validCampaign(campaign) || (plan !== '' && !plans.has(plan))) return false
  if (step === 'visit') return seq === 1 && !plan && value === ''
  if (seq === 1) return false
  if (step === 'open_editor') return !plan && ['blank','template','import'].includes(value)
  if (step === 'feedback') return !plan && ['useful','compile','import','layout','other'].includes(value)
  if (value !== '') return false
  if (step === 'plan_click') return !!plan
  if (step === 'payment_link_click') return !!plan && ['hosted-free','solo','team'].includes(plan)
    && (env.CHECKOUT_PLANS || '').split(',').includes(plan)
  if (env.SIGNUPS === 'open') {
    if (step === 'waitlist_submit') return plan !== 'private'
    if (step === 'paid_intent') return Object.hasOwn(offers,plan)
    if (step === 'private_inquiry') return plan === 'private'
  }
  return !plan && plain.has(step)
}

export async function onRequest({request,env,waitUntil}) {
  const reply=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}})
  if(request.method !== 'POST')return reply(405)
  if(!env.METRICS)return reply(404)
  const url=new URL(request.url)
  if(request.headers.get('Origin') !== url.origin)return reply(403)
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return reply(415)
  const body=await rawBody(request,512).catch(()=>null)
  if(!body)return reply(413)
  let data
  try{data=JSON.parse(body)}catch{return reply(400)}
  if(request.headers.get('DNT')==='1'||request.headers.get('Sec-GPC')==='1')return reply(204)
  if(data && Object.hasOwn(data,'site')){
    try{return await visitSite({env,data,url,reply,waitUntil})}catch{return reply(503)}
  }
  if(data?.source){
    try{return await reach({env,data,url,reply})}catch{return reply(503)}
  }
  if(!acceptable(data,env))return reply(400)
  const {session,seq,entry,device,channel,campaign,step,plan,value,test}=data
  const cohort=test || url.origin!==env.SITE_ORIGIN || url.searchParams.get('qa')==='1' ? 'test':'live'
  try{
    const hash=await digest('ph-v1/'+cohort+'/'+session)
    await env.METRICS.prepare(
      "INSERT INTO journey_events(day,cohort,session_hash,seq,entry,device,channel,campaign,step,plan,value) "+
      "VALUES(date('now'),?,?,?,?,?,?,?,?,?,?) ON CONFLICT(cohort,session_hash,step,plan) DO NOTHING"
    ).bind(cohort,hash,seq,entry,device,channel,campaign,step,plan,value).run()
    if(step==='visit' && waitUntil) {
      // Bound work per visit even after a long pause in traffic.
      if(env.WAFFO_MODE==='prod')waitUntil(env.METRICS.prepare(
        "DELETE FROM solo_reach WHERE (day,cohort,source,visitor_hash) IN "+
        "(SELECT day,cohort,source,visitor_hash FROM solo_reach WHERE day < date('now','-34 days') LIMIT 250)"
      ).run().catch(()=>{}))
      waitUntil(env.METRICS.prepare(
        "DELETE FROM journey_events WHERE (cohort,session_hash,step,plan) IN "+
        "(SELECT cohort,session_hash,step,plan FROM journey_events WHERE cohort IN ('live','test') "+
        "AND day < date('now','-34 days') LIMIT 250)"
      ).run().catch(()=>{}))
    }
    return reply(204)
  }catch{return reply(503)}
}
