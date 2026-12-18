import {channels, validCampaign, plans, uuid} from './growth-config.js'
import {siteSyntax} from './site-label.js'

// First-party implementation of PVUV's browser event format. Never serialize DOM
// fields, paths from location, error messages, contact information or document IDs.
// https://github.com/qiayue/pvuv.ai/blob/c303062eef722e188facf229f2d4a6a124ec1ef5/shared/events.ts
const pages = {homepage:'/', guide:'/overleaf-alternatives/', writer:'/write/'}
const actions = new Set(['pageview','start_writing','chooser_view','import_attempt','import_error',
  'import_preview','open_editor','signup_view','signup_complete','login_complete','editor_ready',
  'first_edit','compile_error','pdf_ready','pdf_download','source_download','pricing_view',
  'plan_click','paid_plan_click','paid_intent','waitlist_submit','private_inquiry',
  'payment_link_click','article_read',
  'solo_pricing_view','solo_pricing_click','solo_pricing_checkout',
  'solo_export_view','solo_export_click','solo_export_checkout'])
const commercial = new Set(['plan_click','paid_plan_click','paid_intent','waitlist_submit','private_inquiry','payment_link_click'])

export function eventFor(config, page, input) {
  const {step,plan,method,channel,campaign,device,visitor,session,alias} = input
  if (!Object.hasOwn(pages,page) || !actions.has(step) || !uuid(visitor) || !uuid(session) ||
      !channels.has(channel) || !validCampaign(campaign) || !['phone','tablet','desktop'].includes(device)) return
  const props={channel,device}
  const solo=step.startsWith('solo_')
  if (solo) {
    const placement=step.split('_')[1]
    if (!uuid(alias) || !config.checkout.includes('solo') || page!==(placement==='pricing'?'homepage':'writer')) return
    Object.assign(props,{plan:'solo',placement})
  }
  if (campaign) props.campaign=campaign
  if (step==='open_editor') {
    if (!['blank','import','template'].includes(method)) return
    props.method=method
  }
  if (commercial.has(step)) {
    if (!plans.has(plan) && !(step==='waitlist_submit' && plan==='')) return
    if (['paid_intent','paid_plan_click'].includes(step) && !['solo','team'].includes(plan)) return
    if (step==='payment_link_click' && !config.checkout.includes(plan)) return
    if (plan) props.plan=plan
  }
  if (step==='article_read' && page!=='guide') return
  const url=new URL(pages[page],config.origin)
  // Only the first site's coarse label is shared, never the referring URL.
  // Keep the current short session's channel as an independent property.
  if (siteSyntax(input.site)) {
    props.first_site=input.site
    url.searchParams.set('utm_source',input.site)
  } else if (channel!=='direct' && input.site!=='direct') url.searchParams.set('utm_source',channel)
  if (campaign) url.searchParams.set('utm_campaign',campaign)
  return {s:config.site,e:step,u:url.href,vid:'cl-'+visitor,sid:session,cl:1,
    // Ephemeral alias for server-side attribution, never an account ID.
    ...(solo?{uid:'ph-'+alias}:{}),
    p:props,ts:Date.now(),ceid:crypto.randomUUID().replaceAll('-','')}
}

export function emit(config,page,input) {
  try {
    const event=eventFor(config,page,input)
    if (!event) return
    void fetch('https://in.pvuv.ai/in',{
      method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(event),
      credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',keepalive:true,
      signal:AbortSignal.timeout(8000)
    }).catch(()=>{})
  } catch {} // A failed report never blocks an action or causes a submission retry.
}

export function reporter(page,test,config,site) {
  const off=()=>{}
  if (!config || test || location.origin!==config.origin ||
      !Object.hasOwn(pages,page) || location.pathname!==pages[page] ||
      navigator.doNotTrack==='1' || navigator.globalPrivacyControl===true ||
      new URLSearchParams(location.search).getAll('qa').includes('1')) return off
  let worker, current
  if (page==='writer') {
    try {
      worker=new Worker('/assets/pvuv-worker.js')
      worker.onerror=event=>event.preventDefault()
    } catch { return off }
  }
  const send = data => worker ? worker.postMessage(data) : emit(config,page,data)
  return (state,step,plan='',method='')=>{
    try {
      if (state.test!==false || navigator.doNotTrack==='1' || navigator.globalPrivacyControl===true) return
      // Rotate both identifiers with the existing short session. Never reuse the
      // local analytics ID or set an account ID, cookie or long-lived visitor ID.
      if (!uuid(state.pvVisitor) || !uuid(state.pvSession)) {
        state.pvVisitor=crypto.randomUUID()
        state.pvSession=crypto.randomUUID()
      }
      const {channel,campaign,device,pvVisitor:visitor,pvSession:session}=state
      const base={channel,campaign,device,visitor,session,site}
      if (current!==session) {
        current=session
        send({...base,step:'pageview'})
      }
      if (!actions.has(step) || step==='pageview') return
      if(step.startsWith('solo_')&&!uuid(state.pvAlias))state.pvAlias=crypto.randomUUID()
      send({...base,step,plan,method,alias:state.pvAlias})
      if (step==='plan_click' && ['solo','team'].includes(plan)) send({...base,step:'paid_plan_click',plan})
    } catch {}
  }
}
