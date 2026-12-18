import { authDialog, session } from './account.js'

// Embedded only when an anonymous visitor chooses Solo on the pricing card.
// Credentials and authorization codes never travel through the parent page.
const send=(type,detail={})=>parent.postMessage({type,...detail},location.origin)
async function signIn(){
  if(parent===window){location.replace('/#pricing');return}
  if(await session()){send('retry');return}
  const auth=authDialog(step=>send('event',{step}))
  const result=auth('login',false,{route:'checkout'})
  send('ready')
  const user=await result
  if(user)send('signed-in',{id:user.id})
  else send('cancel')
}
signIn().catch(()=>send('retry'))
