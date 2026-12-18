import {uuid} from './growth-config.js'
import {landingSite,siteSyntax} from './site-label.js'

const lifetime=28*86400000
// A new namespace prevents retroactive attribution of pre-launch CTA events.
const keyFor=test=>'ph-reach-v2'+(test?'-qa':'')
const fallback=new Map()
const origin='https://paperharbor.org'
const usable=site=>site==='direct'||site==='other'||siteSyntax(site)
const permitted=()=>navigator.doNotTrack!=='1' && navigator.globalPrivacyControl!==true

function read(key){
  let value=fallback.get(key)
  try{value=JSON.parse(localStorage.getItem(key))||value}catch{}
  const age=Date.now()-value?.since
  if(uuid(value?.id)&&age>=0&&age<lifetime)return value
}
function save(key,value){
  fallback.set(key,value)
  try{localStorage.setItem(key,JSON.stringify(value))}catch{}
}

// The same 28-day anonymous ID counts visitors and Solo reach. Neither the ID
// nor the local timestamp goes to the account API, checkout or PVUV.
export function browserKey(test=false){
  const key=keyFor(test)
  let value=read(key)
  if(!value){
    value={id:crypto.randomUUID(),since:Date.now()}
    save(key,value)
  }
  return value
}

// Count at most once per UTC day. An absent receipt can retry on the next
// navigation. Never block a render, registration or purchase on measurement.
export function firstTouch(params,test){
  try{
    if(!permitted() || location.origin!==origin || (!test && params.getAll('qa').includes('1')))return
    const key=keyFor(test)
    const value=browserKey(test)
    if(!usable(value.site)){
      value.site=landingSite(params,document.referrer,location.origin)
      save(key,value)
    }
    const today=new Date().toISOString().slice(0,10)
    if(value.day!==today){
      void fetch('/api/journey'+(test?'?qa=1':''),{
        method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',
        body:JSON.stringify({visitor:value.id,site:value.site}),keepalive:true,
        signal:AbortSignal.timeout(8000),referrerPolicy:'no-referrer'
      }).then(response=>{
        if(response.status===204 && permitted() && read(key)?.id===value.id) save(key,{...value,day:today})
      }).catch(()=>{})
    }
    return value.site
  }catch{}
}

// Same-origin account creation can happen in the editor or the pricing iframe.
// Only read the existing label. A login, disabled storage or an expired visit
// must never manufacture a new acquisition source.
export function registrationHeaders(action){
  try{
    if(!['register','googleFinish'].includes(action)||!permitted()||location.origin!==origin||
       new URLSearchParams(location.search).getAll('qa').includes('1'))return {}
    const site=read(keyFor(false))?.site
    if(usable(site))return {'X-PaperHarbor-Source':site}
  }catch{}
  return {}
}
