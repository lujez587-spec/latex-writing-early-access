import {sourceView} from './source.js'
import {createPreview} from './pdf.js'
import {authDialog,session,signOut,qa} from './account.js'
import {prepare,compile,explain} from './compiler.js'
import {importPaper,sourceDownload} from './files.js'
import {listPapers,readPaper,writePaper} from './store.js'

const el=id=>document.getElementById(id)
const all=sel=>Array.from(document.querySelectorAll(sel))
const show=(id,visible=true)=>{el(id).hidden=!visible}
const text=(id,value)=>{el(id).textContent=value}
const label=(id,value)=>{el(id).querySelector('span').textContent=value}
const press=(buttons,active)=>buttons.forEach(b=>b.setAttribute('aria-pressed',String(active(b))))
function notice(value=''){text('notice',value);show('notice',!!value)}
const auth=authDialog()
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
const narrow=()=>matchMedia('(max-width:766px)').matches
const nameOf=p=>p.source.match(/^[ \t]*\\title\s*\{([^{}\n]{1,160})\}/m)?.[1]?.trim()||p.name||'Untitled paper'
const titleOf=p=>nameOf(p).slice(0,100)
const loggedIn=()=>!!account?.id
function identity(user){
  account=user
  const signed=loggedIn()
  show('login',!signed)
  document.querySelector('.user-area').hidden=!signed
  text('accountEmail',user?.email||'')
  show('memberHint',!signed)
  text('user',user?.email[0].toUpperCase()||'')
  show('recent',signed&&!editing)
}
function menu(open){
  show('accountMenu',open)
  el('user').setAttribute('aria-expanded',String(open))
}
el('user').onclick=()=>menu(el('accountMenu').hidden)
document.addEventListener('click',e=>{if(!e.target.closest('.user-area'))menu(false)})
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!el('accountMenu').hidden){menu(false);el('user').focus()}})
for(const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close',()=>{if(!document.querySelector('dialog[open]'))document.body.style.overflow=''})
  new MutationObserver(()=>{if(dialog.open)document.body.style.overflow='hidden'}).observe(dialog,{attributes:true,attributeFilter:['open']})
}
el('login').onclick=async()=>{
  const user=await auth('login',false)
  if(!user)return
  identity(user)
  const rows=await refreshLibrary()
  if(rows?.length)await openLibrary()
}
el('logout').onclick=async()=>{
  if(!await safeToLeave()){menu(false);return}
  el('logout').disabled=true
  try{
    await signOut()
    channel?.postMessage("signed-out")
    location.replace(here)
  }catch{text('logoutMessage','Couldn’t log out. Try again.');el('logout').disabled=false}
}

function setPane(which){
  el('panes').dataset.view=which
  press(all('[data-pane]'),b=>b.dataset.pane===which)
}
all('[data-pane]').forEach(b=>b.onclick=()=>setPane(b.dataset.pane))
function job(msg='',busy=false){
  text('job',msg)
  el('job').classList.toggle('busy',busy)
  label('build',busy?'Stop':'Compile')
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
  previousError=undefined
  show('alert',false)
  cm?.mark(0)
}
function problem(message,line=0){
  previousError={message,line}
  cm?.mark(line)
  label('alert',(line?'Line '+line+' · ':'')+message+(lastPDF?' Showing the last good PDF.':''))
  show('jump',!!line)
  text('jump','Jump to line')
  show('alert')
  show('placeholder',!lastPDF)
  text('placeholder',editing?'Edit the source to update your PDF.':'You can fix this in the editor.')
  job('Check the source')
}
el('jump').onclick=()=>{setPane('source');cm?.jump(previousError?.line)}
const resetPreview=()=>{
  viewer?.destroy()
  viewer=createPreview(el('paperView'),info)
  lastPDF=currentPDF=null
  el('downloadPDF').disabled=true
  show('pages',false);show('magnify',false)
  show('placeholder')
  text('placeholder','Preparing preview…')
  job()
}
async function present(pdf,id){
  if(id!==serial)return
  currentPDF=lastPDF=pdf
  el('downloadPDF').disabled=false
  try{
    await viewer.show(pdf)
    if(id===serial){
      show('placeholder',false)
      job(editing?'PDF up to date':'Preview ready')
    }
  }catch{
    if(id!==serial)return
    text('placeholder','Preview unavailable. You can still download your PDF.')
    show('placeholder');job('PDF ready')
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
  warmTimer=setTimeout(()=>prepare().catch(()=>{}),450)
}
async function run(){
  if(!paper)return
  stop()
  const id=serial,ctrl=active=new AbortController()
  resetProblem()
  currentPDF=null
  el('downloadPDF').disabled=true
  job('Loading LaTeX…',true)
  try{
    const result=await compile(paper,ctrl.signal,()=>job('Compiling…',true))
    if(id!==serial)return
    if(result.pdf)await present(result.pdf,id)
    else{
      const {message,line}=explain(result.log)
      problem(message,line)
    }
  }catch(err){
    if(id===serial&&err.name!=='AbortError')problem(err.message)
  }finally{if(id===serial)active=undefined}
}
function buildAction(){
  if(active){
    stop();job('Compilation stopped')
    if(!lastPDF)text('placeholder','Press Compile to try again.')
  }else run()
}
el('retry').onclick=run
el('build').onclick=buildAction

function storeLabel(value,problem=false){
  text('saved',value)
  el('saved').classList.toggle('failed',problem)
}
function caption(){
  const name=titleOf(paper)
  text('paperName',name)
  document.title=name+' | PaperHarbor'
}
function persist(){
  if(!editing||!paper)return
  dirty=true
  if(el('saved').textContent!=='Saving…')storeLabel('Saving…')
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
    if(blocked)notice()
    dirty=blocked=false
    storeLabel('Saved locally')
  }).catch(()=>{
    if(draft!==paper||no!==saveNo)return
    blocked=true
    storeLabel('Not saved',true)
    notice('Local storage is unavailable. Download your source before leaving this page.')
  })
}
async function safeToLeave(){
  await storeOp
  if(!dirty)return true
  notice('This draft hasn’t been saved. Download the source before leaving.')
  return false
}
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=true}})
function changed(source){
  if(!editing)return
  paper.source=source
  caption();persist()
  stop();resetProblem()
  currentPDF=null
  el('downloadPDF').disabled=true
  job('Updating PDF…')
  debounce=setTimeout(run,1050)
}
function showSource(){
  cm?.destroy()
  cm=sourceView(paper.source,editing?'edit':'preview',changed,action=>{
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
  document.documentElement.classList.toggle('editing',edit)
  for(const id of ['paperName','back','divider','saved','downloadSource','downloadPDF','build','editTools']) show(id,edit)
  show('recent',loggedIn()&&!edit)
  el('local').querySelector('span').textContent=edit?'Download your source for a backup':'Files stay in this browser'
  show('readonly',!edit)
  show('resume',false)
  show('drop',false);show('panes');show('exampleLabel',false)
  show('choose',!edit)
  setPane(edit?'source':'pdf')
  if(!edit) document.title='Start writing | PaperHarbor LaTeX editor'
  window.scrollTo(0,0)
}
async function loadStarter(key){
  const path=['blank','article'].includes(key)?'/write/papers/':'/assets/'
  const [source,pdf]=await Promise.all([fetch(path+key+'.tex'),fetch(path+key+'.pdf')])
  if(!source.ok||!pdf.ok)throw Error()
  return {source:await source.text(),main:'main.tex',name:key==='blank'?'Untitled paper':key,assets:new Map(),pdf:new Uint8Array(await pdf.arrayBuffer())}
}
async function choose(kind){
  if(editing)return
  stop();resetProblem();notice()
  selection=kind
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
    el('browse').focus({preventScroll:true})
    show('panes')
    show('exampleLabel')
    setPane('pdf')
    try{
      const {pdf,...starter}=await loadStarter('article')
      if(id!==serial)return
      cm=sourceView(starter.source,'preview')
      text('mainName','main.tex')
      await present(pdf,id)
    }catch{if(id===serial)show('panes',false)}
    return
  }
  try{
    if(isFile){
      paper=imported
      label('replace',paper.main)
    }else{
      const {pdf,...starter}=await loadStarter(kind==='blank'?'blank':template)
      if(id!==serial)return
      paper=starter
      currentPDF=pdf
    }
    setPane('pdf')
    showSource()
    el('open').disabled=false
    if(isFile)await run()
    else await present(currentPDF,id)
  }catch{
    if(id===serial){
      notice('Couldn’t load the paper. Choose it again or check your connection.')
      text('placeholder','Preview unavailable')
    }
  }
}
all('[data-kind]').forEach(b=>b.onclick=()=>choose(b.dataset.kind))
el('template').onchange=e=>{template=e.target.value;choose('template')}
el('browse').onclick=el('replace').onclick=()=>el('upload').click()
let importing=false
async function accept(file){
  if(!file||editing||importing)return
  if(selection!=='import')void choose('import')
  importing=true
  const ticket=serial
  text('browse','Opening…')
  el('replace').disabled=el('browse').disabled=el('open').disabled=true
  try{
    const next=await importPaper(file)
    if(ticket!==serial||editing)return
    imported=next
    void choose('import')
  }catch(err){if(ticket===serial)notice(err.message)}
  finally{
    importing=false;el('upload').value=''
    text('browse','Choose a file')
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
    if(!editing)show('recent',!!rows.length)
    if(rows.length){
      text('latest',titleOf(rows[0]))
      el('latest').onclick=()=>reopen(rows[0].id)
    }
    return rows
  }catch{notice('Local storage is unavailable. Keep a downloaded copy of your source.');return []}
}
function enter(draft,{reuse=false,fresh=false}={}){
  const interrupted=!!active
  stop();paper=draft
  viewMode(true)
  if(!reuse){resetPreview();resetProblem()}
  showSource()
  caption()
  if(previousError?.line)cm.mark(previousError.line)
  if(fresh)persist()
  else storeLabel('Saved locally')
  if(!currentPDF&&(!previousError||interrupted))run()
  else {
    if(currentPDF)job('PDF up to date')
    preheat()
  }
  if(fresh&&selection!=='import')cm.focusTitle()
}

el('open').onclick=async()=>{
  if(!paper||editing||el('open').disabled)return
  el('open').disabled=true
  const chosen=paper
  try{
    preheat()
    if(!loggedIn()){
      const user=await auth('register',true)
      if(!user)return
      identity(user)
    }
    if(chosen!==paper)return
    const draft={...paper,owner:account.id,id:crypto.randomUUID(),version:0}
    history.pushState({writer:true},'',draftUrl(draft.id))
    enter(draft,{reuse:true,fresh:true})
  }finally{el('open').disabled=!paper}
}

async function reopen(id,fromHistory=false){
  if(!await safeToLeave())return
  if(!loggedIn()){
    const user=await auth('login',true)
    if(!user)return returnToStart()
    identity(user)
  }
  try{
    const draft=await readPaper(account.id,id)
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
  library.close()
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
  btn.resetLabel=setTimeout(()=>label(id,original),1700)
}
el('downloadSource').onclick=()=>{
  try{
    const {blob,filename}=sourceDownload({...paper,name:titleOf(paper)})
    download(blob,filename)
    flash('downloadSource','Saving…',paper.assets.size?'ZIP':'.tex')
    if(blocked) dirty=false
  }catch{notice('Couldn’t export the project. Copy your LaTeX source before leaving.')}
}
el('downloadPDF').onclick=()=>{
  if(!currentPDF)return
  const name=titleOf(paper).replace(/[^\p{L}\p{N} ._-]/gu,'').trim()||'paper'
  download(new Blob([currentPDF],{type:'application/pdf'}),name+'.pdf')
  flash('downloadPDF','Downloading…','Download PDF')
}
const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('ph-account-'+(qa?'test':'live')):null
channel?.addEventListener('message',async e=>{
  if(e.data==='signed-out'&&await safeToLeave())location.replace(here)
})
window.addEventListener('pageshow',async e=>{
  if(e.persisted&&loggedIn()&&(await session().catch(()=>null))?.id!==account.id&&await safeToLeave())location.replace(here)
})
async function init(){
  const id=paperId()
  viewMode(false)
  // Avoid blocking the preview on an account lookup.
  const loading=id?Promise.resolve():choose(selection)
  const user=await session().catch(()=>null)
  identity(user)
  await loading
  if(id)await reopen(id,true)
  else if(params.get('login')==='1'){
    history.replaceState(null,'',here)
    if(!loggedIn())el('login').click()
    else await openLibrary()
  }
  else if(user)await refreshLibrary()
}
init().catch(()=>notice('Couldn’t start your workspace. Reload the page to try again.'))
