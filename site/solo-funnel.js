import {uuid} from './growth-config.js'

const lifetime=28*86400000
const browserKey='ph-solo-reach'
let fallback
// This value goes only to the anonymous reach counter. It is never a checkout,
// PVUV, account or journey identifier, and its lifetime does not slide on use.
function browser(){
  let key=fallback
  try{key=JSON.parse(localStorage.getItem(browserKey))||fallback}catch{}
  const age=Date.now()-key?.since
  if(!uuid(key?.id) || !(age>=0 && age<lifetime)){
    key={id:crypto.randomUUID(),since:Date.now()}
    try{localStorage.setItem(browserKey,JSON.stringify(key))}catch{}
  }
  fallback=key
  return key.id
}

// Observe the actual offer button, never the surrounding price grid, a PDF
// download, or a successful eligibility check. Hidden tabs cannot accrue time.
export function onExposure(button,seen){
  if(!button || !globalThis.IntersectionObserver)return
  let inView=false,timer
  function visible(){
    if(!inView||document.visibilityState!=='visible')return false
    const rect=button.getBoundingClientRect()
    if(!rect.width||!rect.height)return false
    return button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))
  }
  function arm(){
    clearTimeout(timer)
    if(visible())timer=setTimeout(()=>{ if(visible())seen() },1000)
  }
  // The sticky site navigation covers the top of the window on pricing.
  // The writer has no such overlay. Exclude covered pixels in the ratio.
  const header=document.querySelector?.('.site-header')
  const top=header?Math.ceil(header.getBoundingClientRect().height):0
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      inView=entry.isIntersecting && entry.intersectionRatio>=.5
      arm()
    }
  },{threshold:[0,.5],rootMargin:'-'+top+'px 0px 0px 0px'})
  observer.observe(button)
  document.addEventListener('visibilitychange',arm)
  window.addEventListener('pageshow',arm)
  window.addEventListener('pagehide',()=>clearTimeout(timer))
  document.addEventListener('close',arm,true)
}

function reach(source,stage){
  return fetch('/api/journey',{method:'POST',credentials:'omit',keepalive:true,
    headers:{'Content-Type':'application/json'},referrerPolicy:'origin',
    body:JSON.stringify({source,stage,visitor:browser()}),signal:AbortSignal.timeout(8000)
  }).then(res=>{if(!res.ok)throw Error()})
}

// Keep the pricing click through email verification in this tab. Consumed on
// entry only. Manually opening Backups later must not inherit a price click.
const continuation='ph-solo-resume'
export function continuePricing(attribution){
  try{
    if(attribution?.source==='pricing')sessionStorage.setItem(continuation,
      JSON.stringify({pv:attribution.pv,at:Date.now()}))
  }catch{}
}
export function resumePricing(){
  try{
    const saved=JSON.parse(sessionStorage.getItem(continuation))
    sessionStorage.removeItem(continuation)
    if(!saved || !Number.isFinite(saved.at) || saved.at>Date.now() || Date.now()-saved.at>600000 ||
       navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true)return
    return {source:'pricing',pv:uuid(saved.pv)?saved.pv:undefined}
  }catch{}
}
export function resumedCheckout(){
  try{
    if(navigator.doNotTrack!=='1'&&navigator.globalPrivacyControl!==true)
      void reach('pricing','checkout').catch(()=>{})
  }catch{}
}

export function soloFunnel(source,current,report,persist,allowed){
  function step(stage){
    try{
      if(!allowed())return
      const state=current()
      // A fast click proves exposure. Capture the same short visit for login,
      // even when checkout continues after the user comes back from Google.
      const name='solo_'+source+'_'+stage
      const stamp=name+'/'+new Date().toISOString().slice(0,10)
      if(!state.seen.includes(stamp)){
        report(state,name)
        state.seen.push(stamp)
        persist()
        void reach(source,stage).catch(()=>{
          state.seen=state.seen.filter(item=>item!==stamp)
          try{if(current()===state)persist()}catch{}
        })
      }
      return {source,pv:state.pvAlias}
    }catch{} // Measurement must never block paying or writing.
  }
  return {
    observe:button=>onExposure(button,()=>step('view')),
    click(){step('view');return step('click')},
    checkout:()=>step('checkout')
  }
}
