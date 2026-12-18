import {registrationHeaders} from '../first-touch.js'

// Leave the editor, selected file and subscription route mounted throughout
// sign-in. Only the popup navigates away. Never store credentials in web storage.
async function call(body, signal) {
  const res = await fetch('/api/account', {
    method:'POST', credentials:'same-origin', redirect:'error', cache:'no-store',
    headers:{'Content-Type':'application/json',...registrationHeaders(body.action)}, body:JSON.stringify(body),
    signal:AbortSignal.any([signal, AbortSignal.timeout(20000)])
  })
  const data = await res.json()
  if(!res.ok || !data.ok)throw Error(data.error || 'unavailable')
  return data
}

function waitForCode(popup,url,state,signal){
  return new Promise((resolve,reject)=>{
    const channel = new BroadcastChannel('ph-google-'+state)
    let closedSince=0
    const check=setInterval(()=>{
      if(popup.closed && document.hasFocus()){
        closedSince ||= Date.now()
        if(Date.now()-closedSince>1000) cancel()
      }else closedSince=0
    },400)
    const deadline=setTimeout(cancel,600000)
    function clear(){
      clearInterval(check)
      clearTimeout(deadline)
      signal.removeEventListener('abort',cancel)
      channel.close()
    }
    function cancel(){clear();reject(Error('cancelled'))}
    channel.onmessage=({data})=>{
      if(data?.state!==state)return
      channel.postMessage('received')
      clear()
      if(data.code)resolve(data.code)
      else reject(Error(data.cancelled?'cancelled':'unavailable'))
    }
    signal.addEventListener('abort',cancel,{once:true})
    try{popup.location.replace(url)}catch{clear();reject(Error('popup_blocked'))}
  })
}

export async function googleSignIn(signal,committing){
  if(typeof BroadcastChannel==='undefined')throw Error('unavailable')
  const popup=window.open('about:blank','_blank','popup,width=510,height=680')
  if(!popup)throw Error('popup_blocked')
  try{
    popup.opener=null
    popup.document.title='PaperHarbor'
    popup.document.body.textContent='Connecting to Google…'
    const {url}=await call({action:'googleStart'},signal)
    const target=new URL(url)
    const state=target.searchParams.get('state')
    if(target.origin!=='https://accounts.google.com'||!state)throw Error('unavailable')
    if(signal.aborted || popup.closed)throw Error('cancelled')
    const code=await waitForCode(popup,url,state,signal)
    if(signal.aborted)throw Error('cancelled')
    committing()
    return await call({action:'googleFinish',state,code},signal)
  }finally{if(!popup.closed)popup.close()}
}
