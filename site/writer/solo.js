import {resumePricing,resumedCheckout} from '../solo-funnel.js'
const provider='https://pancake.waffo.ai'
export function enabledSolo(config,origin,qa){
  return !!config&&!qa&&origin==='https://paperharbor.org'&&config.origin===origin&&['test','prod'].includes(config.mode)
}
export function paymentUrl(value){
  const url=new URL(value)
  if(url.protocol!=='https:'||url.origin!==provider||url.username||url.password)throw Error('unavailable')
  return url.href
}
export async function subscription(owner,action,signal,mode,attribution){
  const timeout=AbortSignal.timeout(25000)
  const headers={'X-PaperHarbor-Owner':owner}
  if(action==='checkout')headers['X-PaperHarbor-Billing-Mode']=mode
  if(action==='checkout' && mode==='prod' && attribution &&
    navigator.doNotTrack!=='1' && navigator.globalPrivacyControl!==true){
    headers['X-PaperHarbor-Entry']=attribution.source
    if(attribution.pv)headers['X-PaperHarbor-Visit']=attribution.pv
  }
  if(action)headers['Content-Type']='application/json'
  const res=await fetch('/api/subscription',{method:action?'POST':'GET',headers,
    body:action?JSON.stringify({action}):undefined,credentials:'same-origin',redirect:'error',
    cache:'no-store',signal:signal?AbortSignal.any([signal,timeout]):timeout})
  const data=await res.json()
  if(!res.ok||!data?.ok)throw Error(data?.error||'unavailable')
  return data
}
const errors={
  billing_changed:'Billing settings have changed. Save your work and reload before checking out.',
  checkout_pending:'A recent checkout is still pending. Use the billing tab if it opened, or try again in a few minutes.',
  already_subscribed:'This account already has a subscription. Check your status below.',
  rate_limited:'Wait a few seconds, then try again.',
  unauthorized:'Your session has expired. Log in again to check your subscription.',
  unverified:'Verify your email before opening billing.',
  owner_mismatch:'The signed-in account changed. Reopen Backups from the account menu.',
  no_subscription:'No managed subscription was found. Check your status below.'
}
// Only run after a purchase CTA. Visiting an editor URL never creates a session.
export async function checkoutUrl(id, signal, attribution){
  const data=await subscription(id,'checkout',signal,'prod',attribution)
  return paymentUrl(data.url)
}
export function exportOffer(config,qa,user,record,funnel){
  if(!enabledSolo(config,location.origin,qa)||config.mode!=='prod')return
  return {
    observe:funnel?.observe,
    async eligible(){
      const current=user()
      if(!current?.emailVerified)return false
      const info=await subscription(current.id)
      return user()?.id===current.id&&info.available===true&&info.active===false&&
        info.managed===false&&Number.isFinite(info.checkoutUntil)&&info.checkoutUntil<=Date.now()/1000
    },
    async checkout(){
      const attribution=funnel?.click()
      const current=user()
      if(!current?.emailVerified)return false
      const tab=window.open('about:blank','_blank')
      if(!tab)return false
      try{
        tab.opener=null
        tab.document.title='PaperHarbor Solo'
        tab.document.body.textContent='Opening secure checkout…'
        record('plan_click',{plan:'solo'})
        const url=await checkoutUrl(current.id,undefined,attribution)
        if(tab.closed||user()?.id!==current.id){tab.close();return false}
        funnel?.checkout()
        tab.location.replace(url)
        record('payment_link_click',{plan:'solo'})
        return true
      }catch{tab.close();return false}
    }
  }
}
const el=id=>document.getElementById(id)
export function soloBilling({config,owner,record,changed}){
  const panel=el('soloPanel'),action=el('soloAction'),refresh=el('soloRefresh'),link=el('soloLink')
  const notify=el('soloNotify')
  let state,loadedFor,fromPricing,revision=0,busy=false,session,waiting,checkTimer,expiryTimer,checkAfter=0
  const valid=(ticket,id)=>revision===ticket&&owner()===id&&el('cloud').open
  function say(value,error=false){
    const message=el('soloMessage')
    message.textContent=value
    message.className=error?'error':''
  }
  function clearLink(){
    link.hidden=true
    link.removeAttribute('href')
  }
  function disabled(value){
    busy=value
    notify.disabled=refresh.disabled=action.disabled=value
  }
  function stopWatching(){
    waiting=undefined
    clearTimeout(expiryTimer)
    clearTimeout(checkTimer)
    checkTimer=undefined
    window.removeEventListener('focus',onReturn)
    document.removeEventListener('visibilitychange',onReturn)
  }
  function reset(){
    revision++
    session?.abort()
    stopWatching()
    state=loadedFor=fromPricing=undefined
    checkAfter=0
    disabled(false)
    panel.hidden=el('soloTest').hidden=action.hidden=refresh.hidden=notify.hidden=true
    clearLink()
    say('')
  }
  function paint(next){
    state=next
    const available=next.available===true
    panel.hidden=false
    el('soloTest').hidden=config.mode!=='test'||!available
    el('soloOffer').hidden=el('soloDetails').hidden=!!(next.active||next.managed)
    const until=Number(next.until)>0?new Date(next.until*1000).toLocaleDateString(undefined,{dateStyle:'medium'}):''
    const title=el('soloTitle')
    title.hidden=!next.active&&!next.managed
    title.textContent=next.active?(until?'Solo active through '+until:'Solo is active'):next.managed?'Your Solo subscription':''
    action.hidden=!available||next.active&&!next.managed
    action.className=next.managed?'plain':'primary'
    action.textContent=next.managed?'Manage subscription':'Continue to secure checkout'
    notify.hidden=next.canNotify!==true||next.available!==false||next.active!==false||!!next.managed
    refresh.hidden=true
    refresh.textContent=available?'Check status':'Try again'
    say(!notify.hidden?'No charge. Get an email when you can check out.':
      next.available===false&&!next.active&&!next.managed?'Contact support for help with Solo.':'')
  }
  // A foreground event means the user may have finished billing. Only the
  // server can grant access. Coalesce focus + visibility and respect its 4s limit.
  function onReturn(){
    if(!waiting||busy||document.hidden||checkTimer!==undefined)return
    if(!valid(revision,loadedFor)){reset();return}
    checkTimer=setTimeout(()=>{
      checkTimer=undefined
      if(!document.hidden)void check()
    },Math.max(0,checkAfter-Date.now()))
  }
  function watch(kind){
    waiting=kind
    action.hidden=true
    refresh.hidden=false
    refresh.textContent='Check status'
    window.addEventListener('focus',onReturn)
    document.addEventListener('visibilitychange',onReturn)
  }
  async function check(initial=false){
    if(busy||!loadedFor)return
    const id=loadedFor,ticket=revision,active=state?.active
    if(!valid(ticket,id)){reset();return}
    if(waiting&&Date.now()<checkAfter){
      say('Checking again in a few seconds…')
      onReturn()
      return
    }
    clearTimeout(checkTimer)
    checkTimer=undefined
    disabled(true)
    say(waiting?'Checking your subscription…':'Checking your account…')
    if(initial)el('soloMessage').className='checking'
    try{
      let data=state
      if(data?.available!==true){
        data=await subscription(id,undefined,session.signal)
        if(!valid(ticket,id))return
      }
      if(data.available===true&&(waiting||state?.available===true)){
        // A return URL alone never implies eligibility or successful payment.
        el('soloTest').hidden=config.mode!=='test'
        checkAfter=Date.now()+5000
        data=await subscription(id,'refresh',session.signal)
        if(!valid(ticket,id))return
      }
      const kind=waiting
      stopWatching()
      clearLink()
      paint(data)
      if(data.available===true&&!data.active&&!data.managed){
        const expiry=Number(data.checkoutUntil)*1000
        if(expiry>Date.now()){
          watch('checkout')
          const time=new Date(expiry).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})
          say('Payment hasn’t been confirmed yet. Finish checkout in the other tab or wait until '+time+' to try again.')
          // Reconcile once at expiry, even if the checkout tab was abandoned.
          expiryTimer=setTimeout(()=>{if(!document.hidden)void check()},Math.max(expiry,checkAfter)-Date.now())
        }else if(kind==='portal')say('Your subscription is no longer active.')
        else if(kind==='checkout')say('No active subscription found. You can start a new checkout.')
      }
      if(!initial&&!!data.active!==!!active)await changed()
      return true
    }catch(err){
      if(!valid(ticket,id))return
      if(waiting)watch(waiting)
      refresh.hidden=false
      say(errors[err.message]||'Couldn’t check billing. Try again or contact support.',true)
      return false
    }finally{if(valid(ticket,id))disabled(false)}
  }
  function load(returning=false,starting=false){
    reset()
    if(starting && config.mode==='prod')fromPricing=resumePricing()
    loadedFor=owner()
    if(!loadedFor)return
    session=new AbortController()
    paint({})
    if(returning)waiting='checkout'
    return check(true)
  }
  for(const [id,path] of [['soloTerms','terms'],['soloPrivacy','privacy'],['soloRefunds','refunds']])el(id).href=config[path]
  function opened(kind){
    watch(kind)
    if(kind==='checkout'&&config.mode==='prod')record('payment_link_click',{plan:'solo'})
    say((kind==='checkout'?'Checkout':'Subscription settings')+' opened in a new tab. We’ll check your status when you return.')
  }
  notify.onclick=async()=>{
    const id=loadedFor,ticket=revision
    if(busy||notify.hidden||!valid(ticket,id)||state?.available!==false||state.active!==false||state.managed)return
    disabled(true)
    say('Saving your email preference…')
    try{
      const data=await subscription(id,'notify',session.signal)
      if(!valid(ticket,id))return
      if(data.notified!==true)throw Error('unavailable')
      notify.hidden=true
      say('We’ll email you when Solo is available. You haven’t been charged.')
    }catch(err){
      if(valid(ticket,id))say(errors[err.message]||'Couldn’t save your request. Try again or contact support.',true)
    }finally{if(valid(ticket,id))disabled(false)}
  }
  action.onclick=async()=>{
    if(busy||action.hidden||!valid(revision,loadedFor)||state?.available!==true||state.active&&!state.managed)return
    const id=loadedFor,ticket=revision,kind=state.managed?'portal':'checkout'
    disabled(true)
    clearLink()
    say(kind==='portal'?'Opening subscription settings…':'Opening secure checkout…')
    let tab
    try{
      tab=window.open('about:blank','_blank')
      if(tab){tab.opener=null;tab.document.title='PaperHarbor';tab.document.body.textContent=el('soloMessage').textContent}
      checkAfter=Date.now()+5000
      const data=await subscription(id,kind,session.signal,config.mode,fromPricing)
      if(!valid(ticket,id)){tab?.close();return}
      const href=paymentUrl(data.url)
      if(kind==='checkout'&&fromPricing)resumedCheckout()
      if(!tab||tab.closed){
        link.href=href
        link.textContent=kind==='portal'?'Open subscription management':'Open secure checkout'
        link.hidden=false
        say('Your browser blocked the new tab. Use the link below.')
        action.hidden=true
      }else{
        const go=tab.document.createElement('a')
        go.href=href;go.rel='noreferrer noopener';go.target='_self'
        tab.document.body.append(go)
        go.click()
        opened(kind)
      }
    }catch(err){
      tab?.close()
      if(valid(ticket,id)){
        if(['already_subscribed','checkout_pending','no_subscription'].includes(err.message)){
          watch(kind)
          expiryTimer=setTimeout(()=>{if(!document.hidden)void check()},Math.max(0,checkAfter-Date.now()))
        }
        if(err.message==='unavailable'){
          action.textContent=kind==='portal'?'Retry subscription management':'Retry checkout'
        }
        say(errors[err.message]||'Couldn’t open billing. Try again or contact support.',true)
      }
    }finally{if(valid(ticket,id))disabled(false)}
  }
  link.onclick=event=>{
    if(!link.hasAttribute('href')||link.hidden||!valid(revision,loadedFor)){event.preventDefault();clearLink();return}
    link.hidden=true
    opened(state.managed?'portal':'checkout')
  }
  refresh.onclick=()=>{if(!refresh.hidden)return check()}
  return {load,reset}
}
