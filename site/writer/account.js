import {passwordProof} from './proof.js'
import {googleSignIn} from './google.js'
import {registrationHeaders} from '../first-touch.js'

const el=id=>document.getElementById(id)
export const qa=new URLSearchParams(location.search).get('qa')==='1'
const endpoint='/api/account'+(qa?'?qa=1':'')
const preview=new URLSearchParams(location.search).get('preview')==='google'&&!qa
let mail=false
let googleAvailable=false
const providers=new EventTarget()
async function call(body){
  const r=await fetch(endpoint,{
    method:body?'POST':'GET',headers:body?{'Content-Type':'application/json',...registrationHeaders(body.action)}:preview?{'X-PaperHarbor-Preview':'google'}:{},
    cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(20000),
    body:body?JSON.stringify({...body,test:qa}):undefined
  })
  const data=await r.json()
  if(typeof data.mailAvailable==='boolean')mail=data.mailAvailable
  if(!r.ok||!data.ok)throw new Error(data.error||'unavailable')
  if(!body&&googleAvailable!==(data.googleAvailable===true)){
    googleAvailable=data.googleAvailable===true
    providers.dispatchEvent(new Event('change'))
  }
  return data
}
export const session=async()=>(await call()).user
export const signOut=()=>call({action:'logout'})
const messages={
  invalid_credentials:'Check the email and password, then try again.',
  rate_limited:'Too many attempts. Try again in 10 minutes.',
  invalid_code:'This code or key is invalid or has expired. Check it and try again.',
  mail_unavailable:'Email is unavailable. Use a recovery key instead.',
  sign_in_required:'Your session expired. Save a backup, then log in again.',
  invalid_input:'Check your details and try again.',
  cookies:'Allow site cookies, then log in to continue.',
  registration_unavailable:'This email may already have an account. Log in or reset your password.'
}
const label=(id,value)=>{el(id).textContent=value}
const toggle=(id,when)=>{el(id).hidden=!when}
const focus=field=>field.focus({preventScroll:true})
const problem=e=>messages[e.message]||'Couldn’t reach your account. Your paper is still here. Try again.'
const cleanCode=value=>value.replace(/[\s-]/g,'')
const validCode=value=>/^\d{8}$/.test(value)
const minPassword=8
const googleMessages={
  popup_blocked:'Allow pop-ups for PaperHarbor, then try Google again.',
  link_required:'Log in with your existing password first. Check your email verification in Account.',
  account_conflict:'This Google account could not be matched. Try the sign-in method you used before.',
  unavailable:'Google sign-in is unavailable. Try again or continue with email.'
}
function reveal(input,shown){
  input.type=shown?'text':'password'
  el('reveal').setAttribute('aria-label',shown?'Hide password':'Show password')
}

export function authDialog(record=()=>{}){
  const dialog=el('auth'),form=el('credentials'),email=el('address'),pass=el('pass')
  const token=el('token'),submit=el('submit'),error=el('accountError')
  const googleButton=el('googleSignIn'),googleError=el('googleError')
  let googleAttempt,committing=false
  let intent,go,resolve,solo,busy=false,revision=0
  function soloIntro(){
    if(solo.route==='checkout')return intent==='register'?'Create an account to continue to checkout.':'Log in to continue to checkout.'
    if(solo.route==='return')return 'Log in with the account you used at checkout.'
    if(solo.info?.checkout===false){
      if(!solo.info.canNotify)return 'Questions about Solo? Contact hello@paperharbor.org.'
      return 'Solo checkout isn’t available yet.'
    }
    return intent==='register'?'Create your account to review Solo before paying.':'Log in to add encrypted cloud backup.'
  }
  function showSoloIntro(){
    label('subtitle',soloIntro())
    if(solo.route==='start'&&solo.info?.checkout===false&&solo.info.canNotify){
      const link=document.createElement('a')
      link.href='/?plan=solo#waitlist'
      link.textContent='Email me when it opens'
      el('subtitle').append(document.createElement('br'),link)
    }
  }
  function reset(){
    error.textContent=''
    googleError.textContent=''
    for(const field of [email,pass,token])field.removeAttribute('aria-invalid')
  }
  function showProviders(){
    const show=googleAvailable&&!qa&&(intent==='login'||intent==='register')
    toggle('googleOption',show)
    toggle('authRules',intent==='register'||show)
    dialog.classList.toggle('withGoogle',show)
  }
  providers.addEventListener('change',showProviders)
  function lockControls(){
    for(const field of form.elements)field.disabled=busy
    googleButton.disabled=el('flip').disabled=busy
  }
  function report(msg,field){
    error.textContent=msg
    if(field){field.setAttribute('aria-invalid','true');focus(field)}
  }
  function paint(mode){
    if(mode==='register'&&dialog.open)record('signup_view')
    intent=mode
    const login=mode==='login',create=mode==='register',ask=mode==='request',key=mode==='key',code=mode==='code'
    reset()
    const forSolo=solo&&(login||create)
    label('dialogTitle',forSolo&&login?'PaperHarbor Solo':login?'Welcome back':create?'Create your free account':ask?'Reset your password':'Set a new password')
    if(forSolo)showSoloIntro()
    else label('subtitle',login?(go?'Log in to open this paper.':'Open drafts saved in this browser.'):
      create?(go?'Your paper is ready. Sign up to start editing.':'Sign up to start writing in this browser.'):
      ask?'We’ll email a code if this address has an account.':
      key?'Use the recovery key you saved for this account.':
      'If this account exists, enter the latest email code here within 10 minutes.')
    showProviders()
    toggle('draftHint',!solo&&(login||create))
    toggle('soloHint',forSolo)
    toggle('authSwitch',!(login&&solo?.route==='return'))
    toggle('tokenField',key||code)
    toggle('passwordGroup',!ask)
    toggle('forgot',login)
    toggle('passHint',!ask&&!login)
    label('passLabel',key||code?'New password':'Password')
    label('tokenLabel',key?'Recovery key':'Email code')
    token.type=key?'password':'text'
    token.inputMode=key?'text':'numeric'
    token.placeholder=key?'Paste your key':'8 digits'
    token.autocomplete=key?'off':'one-time-code'
    pass.autocomplete=login?'current-password':'new-password'
    pass.placeholder=login?'Your password':''
    pass.minLength=login?1:minPassword
    email.readOnly=code
    toggle('resetMethod',ask||code||(key&&mail))
    label('resetMethod',key?'Use an email code':'Use a recovery key')
    toggle('resendReset',code)
    submit.querySelector('span').textContent=busy?(login?'Logging in…':ask?'Requesting code…':create?'Creating account…':'Updating password…'):
      forSolo&&solo.route==='checkout'?(login?'Log in & continue':'Create account & continue'):
      login?(go?'Log in & open editor':'Log in'):create?(go?'Create account & open editor':'Create free account'):ask?'Email me a code':'Reset password & log in'
    el('flip').previousElementSibling.textContent=login?'New to PaperHarbor?':create?'Already registered?':''
    label('flip',login?'Create account':create?'Log in':'Back to login')
    lockControls()
  }
  function switchTo(mode){
    pass.value='';token.value=''
    reveal(pass,false)
    paint(mode)
    if(dialog.animate&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
      const heading=el('dialogTitle')
      heading.getAnimations().forEach(animation=>animation.cancel())
      heading.animate([{opacity:.55,transform:'translateY(3px)'},{opacity:1,transform:'none'}],
        {duration:parseFloat(getComputedStyle(dialog).getPropertyValue('--ph-mid'))||180,easing:'ease-out'})
    }
    focus(!el('googleOption').hidden?googleButton:!email.value||mode==='request'?email:mode==='key'||mode==='code'?token:pass)
  }
  function close(result=null){
    if(committing&&!result)return
    revision++
    googleAttempt?.abort()
    googleAttempt=undefined
    dialog.close()
    form.reset()
    resolve?.(result)
    resolve=undefined
  }
  el('closeAuth').onclick=()=>close()
  dialog.oncancel=e=>{e.preventDefault();close()}
  dialog.onclick=e=>{if(e.target===dialog)close()}
  el('flip').onclick=()=>switchTo(intent==='login'?'register':'login')
  el('forgot').onclick=()=>switchTo(mail?'request':'key')
  el('resetMethod').onclick=()=>switchTo(intent==='key'?'request':'key')
  el('resendReset').onclick=()=>{switchTo('request');form.requestSubmit()}
  el('reveal').onclick=()=>reveal(pass,pass.type==='password')
  googleButton.onclick=async()=>{
    if(busy||el('googleOption').hidden)return
    const ticket=revision
    googleAttempt=new AbortController()
    busy=true
    reset()
    lockControls()
    googleButton.setAttribute('aria-busy','true')
    try{
      const {created,userId}=await googleSignIn(googleAttempt.signal,()=>{
        committing=el('closeAuth').disabled=true
      })
      if(ticket!==revision)return
      const user=await session()
      if(ticket!==revision)return
      if(!user?.id||user.id!==userId)throw new Error('cookies')
      record(created?'signup_complete':'login_complete')
      committing=el('closeAuth').disabled=false
      close(user)
    }catch(err){
      if(ticket!==revision)return
      if(err.message!=='cancelled')googleError.textContent=googleMessages[err.message]||problem(err)
    }finally{
      if(ticket===revision){
        committing=el('closeAuth').disabled=false
        busy=false
        googleAttempt=undefined
        lockControls()
        googleButton.removeAttribute('aria-busy')
        focus(el('googleOption').hidden?email:googleButton)
      }
    }
  }
  form.oninput=reset
  form.onsubmit=async e=>{
    e.preventDefault()
    if(busy)return
    const address=email.value.trim().toLowerCase(),mode=intent
    const key=mode==='key',code=mode==='code',claim=key||code
    const secret=cleanCode(token.value)
    if(!email.validity.valid||!/^\S+@[^@]+\.[^@]+$/.test(address))return report('Enter a complete email address.',email)
    if(key&&!/^[a-f0-9]{64}$/i.test(secret))return report('Paste the full recovery key.',token)
    if(code&&!validCode(secret))return report('Enter the 8 digits from the email.',token)
    if(mode!=='request'&&!pass.value)return report('Enter your password.',pass)
    if((claim||mode==='register')&&Array.from(pass.value).length<minPassword){
      reset()
      pass.setAttribute('aria-invalid','true')
      focus(pass)
      return
    }
    const ticket=revision
    busy=true
    paint(mode)
    let resetDone=false
    try{
      if(mode==='request'){
        await call({action:'requestReset',email:address})
        if(ticket===revision){busy=false;switchTo('code')}
        return
      }
      const proof=await passwordProof(address,pass.value)
      if(ticket!==revision)return
      if(claim){
        await call({action:'resetPassword',email:address,proof,...(key?{recoveryKey:secret}:{code:secret})})
        resetDone=true
        if(ticket!==revision)return
      }
      const {user}=await call({action:claim?'login':mode,email:address,proof})
      if(ticket!==revision)return
      if(!user?.id||(await session())?.id!==user.id)throw new Error('cookies')
      if(!claim)record(mode==='register'?'signup_complete':'login_complete')
      if(ticket===revision)close(user)
    }catch(err){
      if(ticket!==revision)return
      busy=false
      if(resetDone||['registration_unavailable','cookies'].includes(err.message))switchTo('login')
      else paint(mode)
      report(resetDone?'Password changed. Log in with your new password.':problem(err),
        err.message==='invalid_code'?token:intent==='request'?email:pass)
    }
  }
  return (mode,continueToPaper,context=null)=>new Promise(done=>{
    go=continueToPaper;busy=false;revision++;resolve=done
    solo=context
    context?.offer?.then(info=>{
      if(solo!==context||!dialog.open)return
      solo.info=info
      if(intent==='login'||intent==='register')showSoloIntro()
    })
    reveal(pass,false)
    googleButton.removeAttribute('aria-busy')
    paint(mode)
    dialog.showModal()
    if(mode==='register')record('signup_view')
    focus(el('googleOption').hidden?email:googleButton)
  })
}

// Account tools open only on explicit request. Editing stays mounted underneath.
export function accountTools(getUser,identify,closeMenu){
  const dialog=el('security'),form=el('securityForm'),input=el('securityValue')
  const submit=el('securitySubmit'),other=el('securityOther')
  let mode,serial=0,busy=false
  const message=(value='')=>label('securityMessage',value)
  function paint(next){
    mode=next
    dialog.dataset.step=next
    const user=getUser(),verify=next==='verify',result=next==='result',remove=next==='remove',done=next==='done'
    message()
    input.value=''
    input.type=verify?'text':'password'
    input.inputMode=verify?'numeric':'text'
    input.autocomplete=verify?'one-time-code':'current-password'
    input.placeholder=verify?'8 digits':'Current password'
    label('securityTitle',verify?'Verify your email':result?'Save your key':done?'Email verified':remove?'Disable your key?':'Recovery key')
    label('securityIntro',verify?'Enter the code for '+user.email+' here. It expires in 10 minutes.':
      done?user.email+' is verified. You can return to your paper.':
      result?'Save this single-use key in your password manager. You won’t see it again.':
      remove?'You won’t be able to use the old key to reset your password.':
      user.hasRecoveryKey?'A key is active. Creating a new key will disable the previous one.':
      'Save a single-use key to reset your password without email. It only restores access to your account.')
    toggle('recoveryOutput',result)
    toggle('securityField',!result&&!done)
    input.disabled=result||done
    label('securityLabel',verify?'Email code':'Current password')
    submit.textContent=verify?'Verify email':result?'Done':done?'Back to my paper':remove?'Disable recovery key':user.hasRecoveryKey?'Replace recovery key':'Create recovery key'
    toggle('securityOther',verify||remove||(!result&&!done&&user.hasRecoveryKey))
    other.textContent=verify?'Send a new code':remove?'Keep my key':'Disable recovery key'
    label('copyKey','Copy key')
  }
  async function execute(task){
    if(busy)return
    const ticket=serial
    const before=submit.textContent
    busy=true;submit.disabled=other.disabled=true
    submit.textContent='Please wait…'
    message()
    try{
      const r=await task()
      if(ticket===serial)return r
    }catch(e){
      if(ticket===serial)message(e.message==='mail_unavailable'?'We couldn’t send the code. Try again later. You can keep writing.':
        e.message==='invalid_credentials'?'Check your current password and try again.':problem(e))
    }finally{
      if(ticket===serial){
        busy=false;submit.disabled=other.disabled=false;submit.textContent=before
      }
    }
  }
  async function send(){
    const r=await execute(()=>call({action:'requestVerification'}))
    if(r){message('Code sent. Check your inbox or spam folder.');focus(input)}
  }
  function open(next){
    closeMenu(false)
    serial++; busy=false
    submit.disabled=other.disabled=false
    paint(next)
    dialog.showModal()
    if(next==='verify')void send()
    focus(input)
  }
  dialog.querySelector('.close').onclick=()=>dialog.close()
  dialog.onclose=()=>{serial++;input.value='';label('keyValue','');message()}
  other.onclick=()=>{if(mode==='verify')return send();paint(mode==='remove'?'key':'remove');focus(input)}
  el('copyKey').onclick=async()=>{
    try{await navigator.clipboard.writeText(el('keyValue').textContent);label('copyKey','Copied')}
    catch{message('Select the key and copy it to your password manager.')}
  }
  form.onsubmit=async e=>{
    e.preventDefault()
    if(busy)return
    if(mode==='done'||mode==='result'){dialog.close();return}
    const user=getUser(),value=input.value
    if(mode==='verify'?!validCode(cleanCode(value)):!value){
      message(mode==='verify'?'Enter the 8 digits from the email.':'Enter your current password.');focus(input);return
    }
    const next=mode
    const answer=await execute(async()=>{
      if(next==='verify')return call({action:'verifyEmail',code:cleanCode(value)})
      const proof=await passwordProof(user.email,value)
      if(!dialog.open||getUser()?.id!==user.id)throw Error('sign_in_required')
      return call({action:next==='remove'?'revokeRecoveryKey':'generateRecoveryKey',proof})
    })
    if(!answer)return
    identify(answer.user)
    if(next==='verify')paint('done')
    else if(next==='remove'){paint('key');message('Recovery key disabled.')}
    else {paint('result');label('keyValue',answer.recoveryKey)}
  }
  el('keySettings').onclick=()=>open('key')
  const connect=el('connectGoogle')
  connect.onclick=async()=>{
    const current=getUser()
    if(!current?.emailVerified||connect.disabled)return
    connect.disabled=true
    connect.textContent='Connecting…'
    const status=el('logoutMessage')
    status.textContent=''
    try{
      const {userId}=await googleSignIn(new AbortController().signal,()=>{})
      const user=await session()
      if(!user||user.id!==userId||user.id!==current.id||getUser()?.id!==current.id)throw Error('account_conflict')
      identify(user)
      status.textContent='Google connected.'
    }catch(err){
      if(err.message!=='cancelled')status.textContent=err.message==='link_required'?'Use a Google Workspace account with the same email.':googleMessages[err.message]||problem(err)
    }finally{connect.disabled=false;connect.textContent='Connect Google'}
  }
  el('emailSettings').onclick=()=>open('verify')
  el('protect').onclick=()=>open(mail?'verify':'key')
  return user=>{
    toggle('keySettings',!user?.googleOnly)
    toggle('connectGoogle',googleAvailable&&!qa&&user?.emailVerified&&user.googleLinked===false&&!user.email.endsWith('@gmail.com'))
    toggle('emailSettings',!!user&&(mail||user.emailVerified))
    el('emailSettings').disabled=!!user?.emailVerified
    el('emailSettings').firstChild.nodeValue=user?.emailVerified?'Email verified':'Verify email'
    el('protect').textContent=mail?'Verify email':'Save recovery key'
    toggle('protect',!!user&&!user.emailVerified&&(mail||!user.hasRecoveryKey))
  }
}
