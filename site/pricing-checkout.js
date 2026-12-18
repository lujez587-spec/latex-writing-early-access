import { checkoutUrl } from './writer/solo.js'
import { continuePricing } from './solo-funnel.js'

// Mount the same login dialog as the editor, without navigating away from pricing.
function signIn(record, signal) {
  return new Promise((resolve,reject) => {
    const modal = document.createElement('dialog')
    modal.className = 'solo-auth'
    modal.setAttribute('aria-label','Sign in for PaperHarbor Solo')
    const frame = document.createElement('iframe')
    frame.title = 'PaperHarbor Solo login'
    frame.src = '/auth/solo/'
    modal.append(frame)
    const cancel = () => finish(null)
    const timeout = setTimeout(() => finish(null,true),20000)
    function finish(id,failed=false) {
      clearTimeout(timeout)
      window.removeEventListener('message',receive)
      signal.removeEventListener('abort',cancel)
      modal.close()
      modal.remove()
      if(failed)reject(Error('auth'))
      else resolve(id)
    }
    function receive({origin,source,data}) {
      if(origin!==location.origin || source!==frame.contentWindow || !data)return
      if(data.type==='ready'){
        clearTimeout(timeout)
        modal.showModal()
        frame.focus()
      }else if(data.type==='event' && ['signup_view','signup_complete','login_complete'].includes(data.step)){
        record(data.step)
      }else if(data.type==='signed-in' && modal.open && data.id)finish(data.id)
      else if(data.type==='cancel')cancel()
      else if(data.type==='retry')finish(null,true)
    }
    modal.addEventListener('cancel',cancel)
    signal.addEventListener('abort',cancel,{once:true})
    window.addEventListener('message',receive)
    document.body.append(modal)
  })
}

export function pricingCheckout(link,record,onAccount,funnel) {
  funnel?.observe(link)
  const status = document.getElementById('solo-status')
  const label = link.firstChild
  const original = label.textContent
  let pending
  link.addEventListener('auxclick',event=>{
    if(event.isTrusted && event.button===1 && !pending)funnel?.click()
  })
  function reset() {
    label.textContent = original
    link.removeAttribute('aria-busy')
    link.removeAttribute('aria-disabled')
    pending = undefined
  }
  window.addEventListener('pagehide',()=>{pending?.abort();reset()})
  // A direct visit, crawler, link preview or browser history restore must never
  // create a checkout session. Only this deliberate pricing click can do so.
  link.addEventListener('click',async event=>{
    if(!event.isTrusted || event.button || event.altKey)return
    if(event.ctrlKey || event.metaKey || event.shiftKey){
      if(!pending)funnel?.click()
      return
    }
    event.preventDefault()
    if(pending){event.stopPropagation();return}
    const attribution=funnel?.click()
    pending=new AbortController()
    const {signal}=pending
    status.hidden=true
    link.setAttribute('aria-busy','true')
    link.setAttribute('aria-disabled','true')
    label.textContent='Checking account…'
    let leaving=false
    const go=url=>{
      if(url===link.href)continuePricing(attribution)
      location.assign(url)
      leaving=true
      // Keep clicks disabled until pagehide, even on a slow gateway navigation.
      // Recover if the browser cancels the navigation without leaving the page.
      setTimeout(()=>{if(pending?.signal===signal)reset()},15000)
    }
    async function account(){
      const res=await fetch('/api/account',{cache:'no-store',redirect:'error',
        signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])})
      const data=await res.json()
      if(!res.ok || !data.ok)throw Error('auth')
      return data.user
    }
    try {
      let user=await account()
      if(signal.aborted)return
      if(!user){
        label.textContent='Sign in to continue'
        const id=await signIn(record,signal)
        if(!id||signal.aborted)return
        user=await account()
        if(user?.id!==id)throw Error('owner_mismatch')
        onAccount(user)
      }
      if(signal.aborted)return
      if(!user.emailVerified){go(link.href);return}
      label.textContent='Opening checkout…'
      const url=await checkoutUrl(user.id,signal,attribution)
      if(signal.aborted)return
      funnel?.checkout()
      record('payment_link_click',{plan:'solo'})
      go(url)
    }catch(error){
      if(signal.aborted)return
      if(['already_subscribed','unverified','billing_changed','unavailable'].includes(error.message)){
        go(link.href)
        return
      }
      status.textContent = ({
        checkout_pending:'Checkout is already open. Finish there or retry in a few minutes.',
        rate_limited:'Wait a few seconds before trying again.',
        auth:'Couldn’t load sign-in. Try again.',
        owner_mismatch:'Your account changed. Try again.'
      })[error.message] || 'Couldn’t open checkout. Please try again.'
      status.hidden=false
    }finally{if(!leaving && pending?.signal===signal)reset()}
  })
}
