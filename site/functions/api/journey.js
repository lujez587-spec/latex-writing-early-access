import {channels, validCampaign, plans, offers, uuid} from '../../growth-config.js'

const plain = new Set(['start_writing','chooser_view','import_attempt','import_error','import_preview','signup_view','signup_complete','login_complete',
  'editor_ready','first_edit','compile_error','pdf_ready','pdf_download','source_download','pricing_view'])
const allowed = new Set(['session','seq','entry','device','channel','campaign','step','plan','value','test'])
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
  const length=Number(request.headers.get('Content-Length'))
  if(!Number.isInteger(length)||length<1||length>512)return reply(413)
  const data=await request.json().catch(()=>null)
  if(!acceptable(data,env))return reply(400)
  const {session,seq,entry,device,channel,campaign,step,plan,value,test}=data
  const cohort=test || url.origin!==env.SITE_ORIGIN || url.searchParams.get('qa')==='1' ? 'test':'live'
  try{
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('ph-v1/'+cohort+'/'+session))
    const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')
    await env.METRICS.prepare(
      "INSERT INTO journey_events(day,cohort,session_hash,seq,entry,device,channel,campaign,step,plan,value) "+
      "VALUES(date('now'),?,?,?,?,?,?,?,?,?,?) ON CONFLICT(cohort,session_hash,step,plan) DO NOTHING"
    ).bind(cohort,hash,seq,entry,device,channel,campaign,step,plan,value).run()
    if(step==='visit' && waitUntil) {
      // Bound work per visit even after a long pause in traffic.
      waitUntil(env.METRICS.prepare(
        "DELETE FROM journey_events WHERE (cohort,session_hash,step,plan) IN "+
        "(SELECT cohort,session_hash,step,plan FROM journey_events WHERE cohort IN ('live','test') "+
        "AND day < date('now','-34 days') LIMIT 250)"
      ).run().catch(()=>{}))
    }
    return reply(204)
  }catch{return reply(503)}
}
