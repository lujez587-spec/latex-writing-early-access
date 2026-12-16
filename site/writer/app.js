import {authDialog,session,signOut,qa,accountTools} from './account.js'
import {setupFeedback} from './feedback.js'
import {startJourney} from '../journey.js'
import {editorLayout,setPane} from './workspace.js'
import {safety} from './safety.js'
import {starter,starterView,starterPDF,previewSource} from './starter.js'
let sourceView,createPreview,sourceModule,pdfModule
const editor=()=>sourceModule??=import('./source.js').then(m=>sourceView=m.sourceView).catch(e=>{sourceModule=undefined;throw e})
const pdfTools=()=>pdfModule??=import('./pdf.js').then(m=>createPreview=m.createPreview).catch(e=>{pdfModule=undefined;throw e})
import {prepare,compile,explain} from './compiler.js'
import {importPaper,sourceDownload} from './files.js'
import {listPapers,readPaper,writePaper} from './store.js'

const el=id=>document.getElementById(id)
const all=sel=>Array.from(document.querySelectorAll(sel))
const show=(id,visible=true)=>{el(id).hidden=!visible}
const setText=(node,value)=>{if(node.textContent!==value)node.textContent=value}
const text=(id,value)=>setText(el(id),value)
const label=(id,value)=>setText(el(id).querySelector('span'),value)
const press=(buttons,active)=>buttons.forEach(b=>b.setAttribute('aria-pressed',String(active(b))))
function notice(value=''){text('notice',value);show('notice',!!value)}
const {record,passToPlans,enabled}=startJourney('writer',__PH_EVENTS__,qa)
const feedback=setupFeedback(record,qa,enabled)
for(const a of all('a[data-writer-plans]')){
  a.addEventListener('click',passToPlans)
  a.addEventListener('auxclick',e=>{if(e.button===1)passToPlans()})
}
const auth=authDialog(record)
let editedHere=false
const updateSecurity=accountTools(()=>account,identity,menu)
const copies=safety({owner:()=>account?.id,user:()=>account,qa,current:()=>paper,download,saved:safeToLeave,
  restore:restoreAsCopy,library:openLibrary,refresh:refreshLibrary,menu,record})
const oldAddress=location.hostname==='latex-writing-early-access.pages.dev'&&__PUBLIC_ORIGIN__==='https://paperharbor.org'
if(oldAddress){
  el('moved').hidden=false
  el('moved').querySelector('a').href=__PUBLIC_ORIGIN__+'/write/'+(qa?'?qa=1':'')
}
const params=new URLSearchParams(location.search)
const starters=['article','waves','depth','tides','blank']
const initial=starters.includes(params.get('template'))?params.get('template'):'article'
let template=initial==='blank'?'article':initial
let selection=initial==='blank'?'blank':params.get('from')==='import'?'import':'template'
let account,paper,imported,cm,viewer,editing=false,serial=0,currentPDF,lastPDF,active,debounce
let storeOp=Promise.resolve(), dirty=false, saveNo=0, blocked=false, previousError, warmTimer
const here='/write/'+(qa?'?qa=1':'')
const draftUrl=id=>here+'#paper/'+id
const paperId=()=>location.hash.match(/^#paper\/([0-9a-f-]{36})$/)?.[1]
const nameOf=p=>p.source.match(/^[ \t]*\\title\s*\{([^{}\n]{1,160})\}/m)?.[1]?.trim()||p.name||'Untitled paper'
const titleOf=p=>(p.recovered?'Copy · ':'')+nameOf(p).slice(0,100)
const loggedIn=()=>!!account?.id
function identity(user){
  if(account&&user?.id!==account.id)copies.stop()
  account=user
  updateSecurity(user)
  const signed=loggedIn()
  show('login',!signed)
  document.querySelector('.user-area').hidden=!signed
  text('accountEmail',user?.email||'')
  show('memberHint',!signed)
  text('user',user?.email[0].toUpperCase()||'')
  show('recent',signed&&!editing)
  if(editing)show('resume',false)
}
function menu(open){
  if(el('accountMenu').hidden===!open)return
  if(!open&&el('accountMenu').contains(document.activeElement))el('user').focus({preventScroll:true})
  el('accountMenu').inert=!open
  show('accountMenu',open)
  el('user').setAttribute('aria-expanded',String(open))
}
el('user').onclick=()=>menu(el('accountMenu').hidden)
el('user').onkeydown=e=>{
  if(e.key!=='ArrowDown')return
  e.preventDefault()
  menu(true)
  el('accountMenu').querySelector('button:not([hidden]):enabled')?.focus()
}
document.querySelector('.user-area').addEventListener('focusout',e=>{
  if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))menu(false)
})
document.addEventListener('click',e=>{if(!e.target.closest('.user-area'))menu(false)})
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!el('accountMenu').hidden){menu(false);el('user').focus()}})
for(const dialog of document.querySelectorAll('dialog')) {
  // Selecting text and releasing outside the card is not a backdrop click.
  let startedInside=false
  dialog.addEventListener('pointerdown',e=>{startedInside=e.target!==dialog},true)
  dialog.addEventListener('click',e=>{
    if(startedInside&&e.detail&&e.target===dialog)e.stopImmediatePropagation()
    startedInside=false
  },true)
  dialog.addEventListener('close',()=>{if(!document.querySelector('dialog[open]'))document.body.style.overflow=''})
  new MutationObserver(()=>{if(dialog.open)document.body.style.overflow='hidden'}).observe(dialog,{attributes:true,attributeFilter:['open']})
}
el('login').onclick=async()=>{
  const user=await auth('login',false)
  if(!user)return
  identity(user)
  const rows=await refreshLibrary()
  if(rows)await openLibrary()
}
el('logout').onclick=async()=>{
  if(!await safeToLeave()){menu(false);return}
  el('logout').disabled=true
  try{
    await copies.settle()
    await signOut()
    copies.stop()
    channel?.postMessage("signed-out")
    location.replace(here)
  }catch{text('logoutMessage','Couldn’t log out. Try again.');el('logout').disabled=false}
}

function job(msg='',busy=false){
  text('job',msg)
  el('job').classList.toggle('busy',busy)
  const running=busy&&!!active
  el('build').classList.toggle('running',running)
  label('build',running?'Stop':'Compile')
  el('build').title=(running?'Stop':'Compile')+' (Ctrl or ⌘ + Enter)'
  el('paperView').setAttribute('aria-busy',String(busy))
}
function info({number,count,zoom,trim}){
  show('pages',count>1);text('pageNo',number+' / '+count)
  el('prev').disabled=number===1
  el('next').disabled=number===count
  text('zoom',zoom===100?(trim?'Fit':'Page'):zoom+'%')
  el('zoom').title=trim&&zoom===100?'Show full page':'Fit content'
  el('zoom').setAttribute('aria-label',el('zoom').title)
  show('magnify')
  el('minus').disabled=zoom<=50
  el('plus').disabled=zoom>=200
}
for(const [id,fn] of Object.entries({prev:()=>viewer.page(-1),next:()=>viewer.page(1),
  minus:()=>viewer.zoom(-1),plus:()=>viewer.zoom(1),zoom:()=>viewer.fit()})){
  el(id).onclick=()=>fn().catch(()=>notice('Couldn’t display this page. Try opening the downloaded PDF.'))
}
function resetProblem(){
  if(!previousError)return
  previousError=undefined
  show('alert',false)
  cm?.mark(0)
}
function problem(message,line=0,sourceError=true){
  if(!editing&&selection==='import')record('import_error')
  if(editing&&editedHere)record('compile_error')
  previousError={message,line}
  cm?.mark(line)
  label('alert',(line?'Line '+line+' · ':'')+message+(lastPDF?' Showing the last good PDF.':''))
  show('jump',!!line&&editing)
  text('jump','Jump to line')
  show('alert')
  show('placeholder',!lastPDF)
  text('placeholder',!sourceError?'Retry to compile your paper.':editing?'Edit the source to update your PDF.':'You can fix this in the editor.')
  job(sourceError?'Check the source':'Compile failed')
}
el('jump').onclick=()=>{setPane('source');cm?.jump(previousError?.line)}
const resetPreview=()=>{
  viewer?.destroy()
  viewer=undefined
  el('paperView').replaceChildren()
  el('paperView').scrollTop=0
  lastPDF=currentPDF=null
  el('downloadPDF').disabled=true
  show('pages',false);show('magnify',false)
  show('placeholder')
  text('placeholder','Preparing preview…')
  job('Preparing preview…',true)
}
async function present(pdf,id){
  if(id!==serial)return
  currentPDF=lastPDF=pdf
  el('downloadPDF').disabled=false
  active=undefined
  job('Opening PDF…',true)
  try{
    if(!viewer){
      await pdfTools()
      if(id!==serial)return
      viewer=createPreview(el('paperView'),info)
    }
    await viewer.show(pdf)
    if(id===serial){
      el('paperView').querySelector('.seedSheet')?.remove()
      if(!editing&&selection==='import'&&paper===imported)record('import_preview')
      show('placeholder',false)
      job(editing?'PDF up to date':'Preview ready')
    }
  }catch{
    if(id!==serial)return
    text('placeholder',editing?'Preview unavailable. You can still download your PDF.':'Preview unavailable. Open the editor to download your PDF.')
    show('placeholder');job('PDF ready')
    show('pages',false);show('magnify',false)
  }
}
function stop(){
  clearTimeout(debounce);clearTimeout(warmTimer)
  serial++
  active?.abort()
  active=undefined
}
function preheat(){
  clearTimeout(warmTimer)
  if(navigator.connection?.saveData)return
  warmTimer=setTimeout(()=>prepare().catch(()=>{}),editing?700:1450)
}
async function run(){
  if(!paper)return
  stop()
  const id=serial,ctrl=active=new AbortController()
  resetProblem()
  currentPDF=null
  el('downloadPDF').disabled=true
  if(!lastPDF)text('placeholder','Preparing preview…')
  job('Loading LaTeX…',true)
  try{
    const result=await compile(paper,ctrl.signal,value=>{if(id===serial)job(value,true)})
    if(id!==serial)return
    if(result.pdf){
      if(editing&&editedHere)record('pdf_ready')
      await present(result.pdf,id)
    }
    else{
      const {message,line}=explain(result.log)
      problem(message,line)
    }
  }catch(err){
    if(id===serial&&err.name!=='AbortError')problem(err.message,0,false)
  }finally{if(id===serial)active=undefined}
}
function buildAction(){
  if(active){
    stop();job('Compilation stopped')
    if(!lastPDF)text('placeholder','Press Compile to try again.')
  }else run()
}
el('retry').onclick=()=>{
  if(editing)el('build').focus({preventScroll:true})
  else el('open').focus({preventScroll:true})
  run()
}
el('build').onclick=buildAction

let savingTimer
function storeLabel(value,problem=false){
  clearTimeout(savingTimer)
  savingTimer=undefined
  text('saved',value)
  el('saved').classList.toggle('failed',problem)
  el('saved').classList.toggle('pending',value==='Saving…')
}
function caption(){
  const name=titleOf(paper)
  text('paperName',name)
  const title=name+' | PaperHarbor'
  if(document.title!==title)document.title=title
}
function persist(){
  if(!editing||!paper)return
  dirty=true
  if(!el('saved').textContent||blocked)storeLabel('Saving…')
  else if(!savingTimer&&el('saved').textContent!=='Saving…')savingTimer=setTimeout(()=>storeLabel('Saving…'),250)
  const no=++saveNo
  const draft=paper
  const body=draft.source
  storeOp=storeOp.then(async()=>{
    const result=await writePaper({...draft,source:body})
    if(result.fork&&draft===paper){
      history.replaceState(null,'',draftUrl(result.id))
      notice('This paper changed in another tab. Your version was saved as a separate copy.')
    }
    draft.id=result.id
    draft.version=result.version
    if(draft!==paper||no!==saveNo)return
    if(blocked){notice();show('retrySave',false)}
    dirty=blocked=false
    storeLabel('Saved locally')
    copies.schedule()
  }).catch(err=>{
    if(draft!==paper||no!==saveNo)return
    blocked=true
    storeLabel('Not saved',true)
    notice(err.message?.startsWith('Close older')?err.message:'Local storage is unavailable. Download your source before leaving this page.')
    show('retrySave')
  })
}
el('retrySave').onclick=()=>persist()
async function safeToLeave(){
  await storeOp
  if(!dirty)return true
  notice('This draft hasn’t been saved. Download the source before leaving.')
  return false
}
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=true}})
function changed(source){
  if(!editing)return
  if(!editedHere){editedHere=true;record('first_edit')}
  paper.source=source
  caption();persist()
  stop();resetProblem()
  currentPDF=null
  el('downloadPDF').disabled=true
  if(el('job').textContent!=='Updating PDF…')job('Updating PDF…')
  debounce=setTimeout(run,1050)
}
function showSource(){
  cm?.destroy()
  clearTimeout(el('downloadSource').resetLabel)
  el('downloadSource').classList.remove('requested')
  cm=!editing&&paper.source.length<70000?previewSource(paper.source):sourceView(paper.source,editing?'edit':'preview',changed,action=>{
    if(action==='build')buildAction()
    else persist()
  })
  text('mainName',paper.main)
  label('downloadSource',paper.assets.size?'ZIP':'.tex')
  el('downloadSource').title=paper.assets.size?'Download ZIP project':'Download LaTeX source'
  el('downloadSource').setAttribute('aria-label',el('downloadSource').title)
}
function viewMode(edit){
  editing=edit
  editedHere=false
  feedback.reset()
  if(!edit&&!paperId())record('chooser_view')
  document.documentElement.classList.toggle('editing',edit)
  for(const id of ['safety','paperName','back','divider','saved','downloadSource','downloadPDF','build','editTools']) show(id,edit)
  show('recent',loggedIn()&&!edit)
  show('local',!edit)
  show('readonly',!edit)
  show('resume',false)
  show('drop',false);show('panes');show('exampleLabel',false)
  show('choose',!edit)
  editorLayout(edit)
  if(!edit) document.title='Start writing | PaperHarbor LaTeX editor'
  window.scrollTo(0,0)
}
function example(key,id){
  const img=starterView(key,el('paperView'))
  img.decode().then(()=>{
    if(id===serial){show('placeholder',false);job('Preview ready')}
  }).catch(async()=>{
    if(id!==serial)return
    try{await present(await starterPDF(key),id)}
    catch{if(id===serial){text('placeholder','Preview unavailable. Open the editor to compile.');job('Preview unavailable')}}
  })
}
async function choose(kind){
  if(editing)return
  stop();resetProblem();notice()
  selection=kind
  el('open').removeAttribute('aria-busy')
  const id=serial
  const isFile=kind==='import'
  const empty=isFile&&!imported
  paper=null
  el('open').disabled=true
  press(all('[data-kind]'),b=>b.dataset.kind===kind)
  show('exampleLabel',false);show('drop',empty);show('choose',!empty);show('panes',!empty)
  show('pickTemplate',kind==='template');show('blankName',kind==='blank');show('replace',isFile)
  el('template').value=template
  cm?.destroy();cm=undefined
  resetPreview()
  if(empty){
    show('panes')
    show('exampleLabel')
    setPane('pdf')
    try{
      cm=previewSource(starter('article').source)
      text('mainName','main.tex')
      example('article',id)
    }catch{if(id===serial)show('panes',false)}
    return
  }
  try{
    if(isFile){
      if(imported.source.length>=70000)await editor()
      if(id!==serial)return
      paper=imported
      label('replace',paper.main)
    }else{
      paper=starter(kind==='blank'?'blank':template)
    }
    showSource()
    el('open').disabled=false
    if(isFile)await run()
    else example(kind==='blank'?'blank':template,id)
  }catch{
    if(id===serial){
      notice('Couldn’t load the paper. Choose it again or check your connection.')
      text('placeholder','Preview unavailable')
      job('Preview unavailable')
    }
  }
}
all('[data-kind]').forEach(b=>b.onclick=()=>{
  if(selection===b.dataset.kind&&(paper||importing||selection==='import'&&!imported))return
  choose(b.dataset.kind)
})
el('template').onchange=e=>{template=e.target.value;choose('template')}
el('browse').onclick=el('replace').onclick=()=>el('upload').click()
let importing=false
async function accept(file){
  if(!file||editing||importing)return
  record('import_attempt')
  if(selection!=='import')void choose('import')
  importing=true
  const ticket=serial
  text('browse','Opening…')
  el('drop').setAttribute('aria-busy','true')
  el('replace').setAttribute('aria-busy','true')
  el('replace').disabled=el('browse').disabled=el('open').disabled=true
  try{
    const next=await importPaper(file)
    if(ticket!==serial||editing)return
    imported=next
    void choose('import')
  }catch(err){if(ticket===serial){record('import_error');notice(err.message)}}
  finally{
    importing=false;el('upload').value=''
    text('browse','Choose a file')
    el('drop').removeAttribute('aria-busy')
    el('replace').removeAttribute('aria-busy')
    el('replace').disabled=el('browse').disabled=false
    if(paper)el('open').disabled=false
  }
}
el('upload').onchange=e=>accept(e.target.files[0])
document.addEventListener('dragover',e=>{
  if(!e.dataTransfer.types.includes('Files'))return
  e.preventDefault()
  if(!editing&&!document.querySelector('dialog[open]'))document.body.classList.add('drag')
})
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag')})
document.addEventListener('drop',e=>{
  if(!e.dataTransfer.types.includes('Files'))return
  e.preventDefault()
  document.body.classList.remove('drag')
  if(editing||document.querySelector('dialog[open]'))return
  if(e.dataTransfer.files.length!==1)return notice('Choose one .tex file or one ZIP project.')
  accept(e.dataTransfer.files[0])
})

async function refreshLibrary(){
  if(!loggedIn())return []
  try{
    const rows=await listPapers(account.id)
    show('resume',!!rows.length&&!editing)
    if(!editing)show('recent',true)
    if(rows.length){
      text('latest',titleOf(rows[0]))
      el('latest').onclick=()=>reopen(rows[0].id)
    }
    return rows
  }catch(e){notice(e.message?.startsWith('Close older')?e.message:'Local storage is unavailable. Keep a downloaded copy of your source.');return []}
}
function enter(draft,{reuse=false,fresh=false,prepared}={}){
  const interrupted=!!active
  stop();paper=draft
  viewMode(true)
  if(!reuse){resetPreview();resetProblem()}
  showSource()
  clearTimeout(el('downloadPDF').resetLabel)
  el('downloadPDF').classList.remove('requested')
  label('downloadPDF','Download PDF')
  record('editor_ready')
  caption()
  if(previousError?.line){cm.mark(previousError.line);show('jump')}
  if(fresh){storeLabel('Saving…');persist()}
  else storeLabel('Saved locally')
  if(prepared){
    const id=serial
    job('Opening PDF…',true)
    prepared.then(pdf=>{
      if(id!==serial)return
      if(pdf)present(pdf,id)
      else run()
    })
    preheat()
  }else if(!currentPDF&&(!previousError||interrupted))run()
  else {
    if(currentPDF&&el('paperView').getAttribute('aria-busy')==='true')void present(currentPDF,serial)
    else if(currentPDF)job('PDF up to date')
    preheat()
  }
  if(fresh&&selection!=='import')cm.focusTitle()
}

el('open').onclick=async()=>{
  if(!paper||editing||el('open').disabled)return
  record('open_editor',{value:selection})
  el('open').disabled=true
  el('open').setAttribute('aria-busy','true')
  const chosen=paper
  try{
    const bundle=editor().then(()=>true,()=>false)
    if(!navigator.connection?.saveData)prepare().catch(()=>{})
    const prepared=selection==='import'?null:starterPDF(selection==='blank'?'blank':template).catch(()=>null)
    pdfTools().catch(()=>{})
    await initialSession
    if(chosen!==paper||editing)return
    if(!loggedIn()){
      const user=await auth('register',true)
      if(!user)return
      identity(user)
    }
    if(!await bundle)throw Error('Could not load editor')
    if(chosen!==paper||editing)return
    const draft={...paper,owner:account.id,id:crypto.randomUUID(),version:0}
    history.pushState({writer:true},'',draftUrl(draft.id))
    enter(draft,{reuse:true,fresh:true,prepared})
  }catch{notice('Couldn’t start the editor. Your selection is still here. Try again.')}
  finally{
    if(chosen===paper||editing){
      el('open').disabled=!paper
      el('open').removeAttribute('aria-busy')
      if(!editing&&document.activeElement===document.body)el('open').focus({preventScroll:true})
    }
  }
}

async function reopen(id,fromHistory=false){
  if(!await safeToLeave())return
  if(!loggedIn()){
    const user=await auth('login',true)
    if(!user)return returnToStart()
    identity(user)
  }
  try{
    const [draft]=await Promise.all([readPaper(account.id,id),editor()])
    if(!draft){
      await returnToStart()
      notice('This draft isn’t in this browser for this account. Open it on the original device or import a copy.')
      return
    }
    el('library').close()
    if(!fromHistory)history.pushState({writer:true},'',draftUrl(id))
    notice()
    enter(draft)
  }catch{notice('Couldn’t reopen this draft. Check storage permissions and try again.')}
}
async function restoreAsCopy(original,row){
  if(!await safeToLeave()||paper!==original)return false
  const copy={...original,source:row.source,id:crypto.randomUUID(),version:0,recovered:true}
  const result=await writePaper(copy)
  if(original!==paper)return false
  copy.version=result.version
  history.pushState({writer:true},'',draftUrl(copy.id))
  enter(copy)
  copies.schedule()
  return true
}
async function returnToStart(){
  if(!await safeToLeave()){
    history.replaceState(null,'',draftUrl(paper.id));return
  }
  history.replaceState(null,'',here)
  viewMode(false)
  await Promise.all([choose(selection),refreshLibrary()])
}
async function openLibrary(){
  if(!await safeToLeave())return
  const rows=await refreshLibrary()
  el('items').replaceChildren()
  if(!rows.length)el('items').textContent='No papers here yet.'
  for(const row of rows){
    const item=document.createElement('button'),stamp=document.createElement('small')
    item.textContent=titleOf(row)
    stamp.textContent=row.main+' · '+new Date(row.updated).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})
    item.append(stamp)
    item.onclick=()=>reopen(row.id)
    el('items').append(item)
  }
  el('library').showModal()
}
el('back').onclick=el('recent').onclick=openLibrary
el('newPaper').onclick=()=>{
  el('library').close()
  selection='blank'
  returnToStart()
}
const library=el('library')
library.querySelector('.close').onclick=()=>library.close()
library.onclick=e=>{if(e.target===library)library.close()}
window.addEventListener('popstate',()=>{
  const id=paperId()
  if(el('auth').open)el('closeAuth').click()
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()
  if(id)reopen(id,true)
  else if(editing)returnToStart()
})
function download(blob,filename){
  const url=URL.createObjectURL(blob)
  const a=document.createElement('a')
  a.download=filename;a.href=url
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),45000)
}
function flash(id,value,original){
  const btn=el(id)
  clearTimeout(btn.resetLabel)
  label(id,value)
  btn.classList.add('requested')
  btn.resetLabel=setTimeout(()=>{label(id,original);btn.classList.remove('requested')},1700)
}
el('downloadSource').onclick=()=>{
  try{
    const {blob,filename}=sourceDownload({...paper,name:titleOf(paper)})
    download(blob,filename)
    record('source_download')
    flash('downloadSource','Saving…',paper.assets.size?'ZIP':'.tex')
    if(blocked) notice('Check your downloaded file before leaving. Local saving is still paused.')
  }catch{notice('Couldn’t export the project. Copy your LaTeX source before leaving.')}
}
el('downloadPDF').onclick=()=>{
  if(!currentPDF)return
  const name=titleOf(paper).replace(/[^\p{L}\p{N} ._-]/gu,'').trim()||'paper'
  download(new Blob([currentPDF],{type:'application/pdf'}),name+'.pdf')
  flash('downloadPDF','Downloading…','Download PDF')
  if(editedHere){
    record('pdf_download')
    feedback.afterDownload()
  }
}
const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('ph-account-'+(qa?'test':'live')):null
channel?.addEventListener('message',async e=>{
  if(e.data==='signed-out'&&await safeToLeave())location.replace(here)
})
window.addEventListener('pageshow',async e=>{
  if(e.persisted&&loggedIn()&&(await session().catch(()=>null))?.id!==account.id&&await safeToLeave())location.replace(here)
})
const initialSession=session().catch(()=>null)
const soloOffer=copies.openSolo&&params.get('solo')==='start'
  ?fetch('/api/subscription?availability=1',{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(2400)})
    .then(r=>r.ok?r.json():null).catch(()=>null)
  :null
async function init(){
  const id=paperId()
  viewMode(false)
  // Avoid blocking the preview on an account lookup.
  if(id)editor().catch(()=>{})
  const loading=id?Promise.resolve():choose(selection)
  const user=await initialSession
  identity(user)
  await loading
  if(id)await reopen(id,true)
  else if(copies.openSolo&&['start','return'].includes(params.get('solo'))){
    const route=params.get('solo')
    const url=new URL(location.href)
    url.searchParams.delete('solo')
    history.replaceState(history.state,'',url.pathname+url.search+url.hash)
    if(!loggedIn()){
      const intro=document.createElement('p')
      intro.textContent=route==='return'?'Log in with the account used at checkout to check your Solo subscription.':
        'Solo encrypted backup · US$7 per month. Log in or create an account to continue.'
      soloOffer?.then(info=>{
        if(info?.checkout===false)intro.textContent=info.canNotify?
          'Solo · US$7 per month. Sign in to request an email when checkout opens. No charge.':
          'Questions about Solo? Contact hello@paperharbor.org.'
      })
      el('subtitle').after(intro)
      try{
        const result=await auth('login',false)
        if(!result)return
        identity(result)
      }finally{intro.remove()}
    }
    await refreshLibrary()
    await copies.openSolo(route)
  }
  else if(params.get('login')==='1'){
    history.replaceState(null,'',here)
    if(!loggedIn())el('login').click()
    else await openLibrary()
  }
  else if(user)await refreshLibrary()
}
init().catch(()=>notice('Couldn’t start your workspace. Reload the page to try again.'))
