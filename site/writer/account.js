import {passwordProof} from './proof.js'

const el=id=>document.getElementById(id)
export const qa = new URLSearchParams(location.search).get('qa')==='1'
const endpoint = '/api/account'+(qa?'?qa=1':'')
async function call(body) {
  const response=await fetch(endpoint,{
    method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},
    cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(20000),
    body:body?JSON.stringify({...body,test:qa}):undefined
  })
  const data=await response.json()
  if(!response.ok||!data.ok)throw new Error(data.error||'unavailable')
  return data.user
}

export const session=()=>call()
export const signOut=()=>call({action:'logout'})

export function authDialog(){
  const dialog=el('auth'),form=el('credentials'),email=el('address'),pass=el('pass'),submit=el('submit')
  const error=el('accountError')
  let intent,go,resolve,busy=false,revision=0
  function reset(){
    error.textContent=''
    email.removeAttribute('aria-invalid')
    pass.removeAttribute('aria-invalid')
  }
  function report(msg,field){
    error.textContent=msg
    if(field){
      field.setAttribute('aria-invalid','true')
      field.focus()
    }
  }
  function showPassword(shown){
    pass.type=shown?'text':'password'
    el('reveal').setAttribute('aria-label',shown?'Hide password':'Show password')
  }
  function paint(mode){
    intent=mode
    const login=mode==='login'
    reset()
    el('dialogTitle').textContent=login?'Welcome back':'Create your free account'
    el('subtitle').textContent=login?(go?'Log in to open this paper.':'Open drafts saved in this browser.'):'Your paper is ready. Sign up to start editing.'
    pass.autocomplete=login?'current-password':'new-password'
    pass.placeholder=login?'Your password':'15+ characters'
    pass.minLength=login?1:15
    el('passHint').hidden=login
    submit.querySelector('span').textContent=busy?(login?'Logging in…':'Creating account…'):login?(go?'Log in & open editor':'Log in'):'Create account & open editor'
    el('flip').previousElementSibling.textContent=login?'New to PaperHarbor?':'Already registered?'
    el('flip').textContent=login?'Create account':'Log in'
    for(const field of [submit,el('flip'),email,pass])field.disabled=busy
  }
  function close(){
    revision++
    dialog.close()
    form.reset()
    resolve?.(null)
    resolve=undefined
  }
  el('closeAuth').onclick=close
  dialog.oncancel=e=>{e.preventDefault();close()}
  dialog.onclick=e=>{if(e.target===dialog)close()}
  el('flip').onclick=()=>{paint(intent==='login'?'register':'login');(email.value?pass:email).focus()}
  el('reveal').onclick=()=>showPassword(pass.type==='password')
  form.oninput=reset
  form.onsubmit=async e=>{
    e.preventDefault()
    if(busy)return
    const address=email.value.trim().toLowerCase()
    if(!email.validity.valid||!/^\S+@[^@]+\.[^@]+$/.test(address))return report('Enter a complete email address.',email)
    if(!pass.value)return report('Enter your password.',pass)
    if(intent==='register'&&Array.from(pass.value).length<15)return report('Try a phrase with at least 15 characters.',pass)
    const ticket=revision
    busy=true
    paint(intent)
    try{
      const proof=await passwordProof(address,pass.value)
      if(ticket!==revision)return
      const account=await call({action:intent,email:address,proof})
      if(ticket!==revision)return
      if(!account?.id||(await session())?.id!==account.id)throw new Error('cookies')
      if(ticket!==revision)return
      form.reset()
      dialog.close()
      resolve(account)
      resolve=undefined
    }catch(err){
      if(ticket!==revision)return
      busy=false
      paint(intent)
      const why=err.message
      if(why==='registration_unavailable'||why==='cookies'){
        paint('login')
        report(why==='cookies'?'Allow site cookies, then log in to continue.':'This email may already have an account. Log in to continue.',pass)
      }else if(why==='invalid_credentials')report('Check your email and password and try again.',pass)
      else if(why==='invalid_input')report('Check the email address and try again.',email)
      else if(why==='rate_limited')report('Too many attempts. Try again in 10 minutes. Your paper is still here.')
      else report('Couldn’t reach your account. Your paper is still here. Try again.')
    }
  }
  return (mode,continueToPaper)=>new Promise(done=>{
    go=continueToPaper
    busy=false
    revision++
    resolve=done
    showPassword(false)
    paint(mode)
    dialog.showModal()
    email.focus({preventScroll:true})
  })
}
