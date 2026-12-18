'use strict'
// No analytics, no opener, no account data. Only the initiating editor can
// finish the exchange with its Strict, HttpOnly, short-lived PKCE cookie.
const params = new URLSearchParams(location.search)
history.replaceState(null,'',location.pathname)
const state = params.get('state')
const closed = () => {
  document.querySelector('p').textContent='Return to the PaperHarbor tab where you started signing in. You can close this window.'
}
if (/^[0-9a-f]{64}$/.test(state) && typeof BroadcastChannel!=='undefined') {
  const channel = new BroadcastChannel('ph-google-'+state)
  channel.onmessage=({data})=>{
    if(data!=='received')return
    channel.close()
    closed()
    window.close()
  }
  channel.postMessage({state,code:params.get('code'),cancelled:params.get('error')==='access_denied'})
  setTimeout(()=>{channel.close();closed()},4000)
} else closed()
