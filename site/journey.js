import {channels,validCampaign,uuid} from './growth-config.js'
import {reporter} from './pvuv.js'
import {soloFunnel} from './solo-funnel.js'
import {firstTouch} from './first-touch.js'
import {landingSite,siteSyntax} from './site-label.js'

// Discard raw input here. Even a mistakenly tagged URL never becomes an analytics field.
export function attribution(params, referrer, origin) {
  const tag=(params.get('utm_source')||'').trim().toLowerCase()
  const raw=(params.get('utm_campaign')||'').trim().toLowerCase()
  const campaign=validCampaign(raw)?raw:''
  const aliases=new Map([['twitter','x'],['hn','hackernews'],['ph','producthunt'],['newsletter','email'],
    ['chatgpt.com','chatgpt'],['perplexity','ai'],['claude','ai'],['gemini','ai'],['weixin','wechat']])
  if(tag && !tag.includes('.'))return {channel:channels.has(tag)?tag:aliases.get(tag)||'other',campaign}
  if(tag){
    const site=landingSite(params,'',origin)
    if(!siteSyntax(site))return {channel:'other',campaign}
    referrer='https://'+(site==='ycombinator.com'?'news.ycombinator.com':site)
  }
  let channel='direct'
  try{
    const url=new URL(referrer)
    if(url.origin!==origin){
      const h=url.hostname.toLowerCase()
      const sites={
        google:['google.com','google.co.uk','google.ca','google.de','google.co.jp','google.fr','google.com.hk'],
        bing:['bing.com'],search:['duckduckgo.com','baidu.com','search.yahoo.com','ecosia.org'],
        reddit:['reddit.com','redd.it'],github:['github.com'],producthunt:['producthunt.com'],
        hackernews:['news.ycombinator.com'],x:['x.com','twitter.com','t.co'],linkedin:['linkedin.com','lnkd.in'],
        youtube:['youtube.com','youtu.be'],wechat:['weixin.qq.com'],zhihu:['zhihu.com'],
        xiaohongshu:['xiaohongshu.com','xhslink.com'],bilibili:['bilibili.com'],
        chatgpt:['chatgpt.com','chat.openai.com'],ai:['claude.ai','perplexity.ai','gemini.google.com','deepseek.com'],
        community:['stackexchange.com','stackoverflow.com','discord.com','discord.gg']
      }
      channel=Object.keys(sites).reverse().find(k=>sites[k].some(d=>h===d||h.endsWith('.'+d)))||'other'
    }
  }catch{}
  return {channel,campaign}
}

function deviceType(){
  // The device class is a rough layout hint, never a raw screen size or user agent.
  const short=Math.min(screen.width,screen.height)
  const touch=navigator.maxTouchPoints>0 || globalThis.matchMedia?.('(pointer: coarse)').matches
  if(touch && short>=600 && short<=1100)return 'tablet'
  return short<600?'phone':'desktop'
}

const idle=30*60*1000
const maxAge=24*60*60*1000
export function allowsMetrics(){
  return navigator.doNotTrack!=='1' && navigator.globalPrivacyControl!==true
}

export function startJourney(entry,configured,test){
  const off={enabled:false,record:async()=>false,fields:()=>({}),passToPlans:()=>{}}
  if(!configured || !allowsMetrics() || !globalThis.crypto?.randomUUID)return off
  const params=new URLSearchParams(location.search)
  const initialSite=firstTouch(params,test)
  const report=reporter(entry,test,typeof __PH_PVUV__==='undefined'?null:__PH_PVUV__,initialSite)
  const key='ph-steps-1-'+(test?'qa':'live')
  const transfer=key+'-to-plans'
  const isFresh=s=>s && uuid(s.session) && s.test===test && Array.isArray(s.seen)
    && channels.has(s.channel) && validCampaign(s.campaign) && Number.isInteger(s.seq)
    && Date.now()-s.last<idle && Date.now()-s.started<maxAge
  let state
  try{
    if(entry==='homepage' && params.get('from')==='writer'){
      const copy=JSON.parse(localStorage.getItem(transfer))
      localStorage.removeItem(transfer)
      if(isFresh(copy)&&Date.now()-copy.last<60000)state=copy
    }
  }catch{}
  try{ state??=JSON.parse(sessionStorage.getItem(key)) }catch{}
  function persist(){
    try{sessionStorage.setItem(key,JSON.stringify(state))}catch{}
  }
  function current(){
    // Handle a page restored from the browser's back/forward cache.
    try{
      const stored=JSON.parse(sessionStorage.getItem(key))
      if(isFresh(stored)&&(!state || stored.last>state.last || (stored.session===state.session&&stored.seq>state.seq)))state=stored
    }catch{}
    if(!isFresh(state)){
      const first=!state
      state={...attribution(first?params:new URLSearchParams(),first?document.referrer:'',location.origin),
        session:crypto.randomUUID(),test,device:deviceType(),entry,started:Date.now(),seq:0,seen:[]}
    }
    state.last=Date.now()
    persist()
    return state
  }

  async function send(s,step,plan,value){
    const id=step+'/'+plan
    // Count a page load even when the session's first visit was on another page.
    if (step==='visit') report(s,step)
    if(s.seen.includes(id))return true
    s.seen.push(id)
    if(step!=='visit') report(s,step,plan,step==='open_editor'?value:'')
    const seq=step==='visit'?1:s.seq+1
    s.seq=Math.max(seq,s.seq)
    persist()
    try{
      const {session,entry,device,channel,campaign}=s
      const response=await fetch('/api/journey'+(test?'?qa=1':''),{
        method:'POST',headers:{'Content-Type':'application/json'},keepalive:true,
        referrerPolicy:'no-referrer',credentials:'omit',signal:AbortSignal.timeout(12000),
        body:JSON.stringify({session,entry,device,channel,campaign,step,plan,value,test,seq})
      })
      if(response.status===204)return true
    }catch{}
    // Allow a retry without letting a late network error roll back a newer session.
    if(s===state){
      s.seen=s.seen.filter(x=>x!==id)
      persist()
    }
    return false
  }
  function record(step,{plan='',value=''}={}){
    try{
      const s=current()
      if(!s.seen.includes('visit/')&&step!=='visit')void send(s,'visit','','')
      return send(s,step,plan,value)
    }catch{return Promise.resolve(false)}
  }
  function fields(){
    try{
      const {channel,campaign}=current()
      return {channel,campaign}
    }catch{return {}}
  }
  // A new tab keeps the draft safe. Hand over just the short session state,
  // never a paper ID, referrer or account, and never via a URL.
  function passToPlans(){
    try{
      const copy=JSON.stringify(current())
      localStorage.setItem(transfer,copy)
      setTimeout(()=>{try{if(localStorage.getItem(transfer)===copy)localStorage.removeItem(transfer)}catch{}},60000)
    }catch{}
  }
  void record('visit')
  const solo= !test && location.origin==='https://paperharbor.org' &&
    !params.getAll('qa').includes('1') && ['homepage','writer'].includes(entry)
    ? soloFunnel(entry==='homepage'?'pricing':'export',current,report,persist,allowsMetrics) : undefined
  return {enabled:true,record,fields,passToPlans,solo,readGuide:()=>report(current(),'article_read')}
}
