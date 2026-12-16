import {exportLibrary,restoreLibrary} from './backup.js'
import {listVersions} from './store.js'
import {cloudBackup} from './cloud.js'
import {enabledSolo} from './solo.js'
const el=id=>document.getElementById(id)
const set=(node,s)=>{node.textContent=s}
const readable=e=>e?.name==='Error'?e.message:'Couldn’t access the file. Try again or choose another location.'
const stamp=updated=>new Date(updated).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'})
const plural=n=>n===1?'one paper':n+' papers'

export function safety({current,owner,user,qa,download,saved,restore,library,refresh,menu,record}){
  let automatic, timer, queued=false, task, generation=0, pending=false
  const backups=el('backups'),versions=el('versions'),output=el('backupMessage')
  const button=el('showBackup'),folder=el('folderStatus')
  const say=s=>set(output,s)
  const controls=['connectFolder','stopFolder','saveAll','restoreAll','viewRestored']
  const lock=value=>{pending=value;for(const id of controls)el(id).disabled=value}
  el('folderBox').hidden=typeof window.showDirectoryPicker!=='function'
  const stop=()=>{
    automatic=undefined
    clearTimeout(timer);queued=false
    el('connectFolder').hidden=false;el('stopFolder').hidden=true
    set(folder,'Keep two rotating copies in a folder while this tab is open.')
    button.classList.remove('active','failed')
    button.title='Backups'
  }
  stop()
  function failed(){
    if(!automatic)return
    automatic.paused=true
    button.classList.add('failed')
    button.title='Folder backup paused. Select a folder or download a copy.'
    set(folder,'Folder backup paused. Choose a folder again or download a copy.')
    el('connectFolder').hidden=false
    say('Unable to update the file. Your drafts are still saved in this browser.')
  }
  function flush(){
    if(!automatic||automatic.paused||!queued)return task
    if(task)return task
    clearTimeout(timer)
    const active=automatic
    queued=false
    task=(async()=>{
      const data=await exportLibrary(active.owner)
      if(automatic!==active||active.owner!==owner())return
      const part=active.index%2?'B':'A'
      const file=await active.dir.getFileHandle('PaperHarbor-'+active.prefix+'-'+part+'.paperharbor',{create:true})
      if(automatic!==active)return
      const stream=await file.createWritable()
      try{await stream.write(data.blob);await stream.close()}
      catch(err){await stream.abort().catch(()=>{});throw err}
      if(automatic!==active)return
      active.index++
      set(folder,'Backed up '+plural(data.count)+' to '+active.dir.name+' · '+stamp(Date.now())+'. Active while this tab stays open.')
      button.title='Automatic backup is on in this tab'
      button.classList.add('active')
    })().catch(()=>{if(automatic===active)failed()}).finally(()=>{
      task=undefined
      if(queued)void flush()
    })
    return task
  }
  function schedule(){
    if(!automatic||automatic.paused||queued)return
    queued=true
    timer=setTimeout(flush,5000)
  }
  async function settle(){
    if(queued||task)await flush()
    if(task)await task
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)void flush()})
  el('connectFolder').onclick=async()=>{
    lock(true);say('')
    try{
      const dir=await window.showDirectoryPicker({mode:'readwrite',id:'paperharbor-backup'})
      if(!await saved())return say('Wait until your changes are saved.')
      await settle();stop()
      automatic={dir,index:0,prefix:crypto.randomUUID().slice(0,12),owner:owner()}
      el('connectFolder').hidden=true;el('stopFolder').hidden=false
      set(folder,'Writing your first backup…')
      queued=true;await flush()
    }catch(e){if(e.name!=='AbortError')say(readable(e))}
    finally{lock(false)}
  }
  el('stopFolder').onclick=async()=>{await settle();stop();say('Automatic backup stopped. Your existing files were kept.')}
  function open(){
    menu(false);el('library').close()
    if(!pending){say('');el('viewRestored').hidden=true}
    backups.showModal()
  }
  for(const id of ['accountBackups','libraryBackup','showBackup'])el(id).onclick=open
  for(const dialog of [versions,backups]){
    dialog.querySelector('.close').onclick=()=>dialog.close()
    dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
  }
  el('saveAll').onclick=async()=>{
    if(pending)return
    lock(true);say('Preparing your backup…')
    try{
      if(!await saved())return say('The latest changes could not be saved. Download the open source file first.')
      const {blob,filename,count}=await exportLibrary(owner())
      download(blob,filename)
      say('Download requested for '+plural(count)+'. Check your Downloads or Files app for the .paperharbor file.')
    }catch(e){say(readable(e))}
    finally{lock(false)}
  }
  el('restoreAll').onclick=()=>el('restoreFile').click()
  el('restoreFile').onchange=async e=>{
    const file=e.target.files[0];e.target.value=''
    if(!file||pending)return
    lock(true);say('Checking your backup…');el('viewRestored').hidden=true
    try{
      if(!await saved())return say('Save the current draft before restoring a backup.')
      const result=await restoreLibrary(owner(),file)
      await refresh()
      if(result.count){schedule();cloud?.schedule()}
      el('viewRestored').hidden=false
      say(result.count?'Restored '+plural(result.count)+'. Existing papers were kept.':'All papers in this file are already here.')
    }catch(e){say(readable(e))}
    finally{lock(false)}
  }
  el('viewRestored').onclick=()=>{backups.close();library()}
  el('showVersions').onclick=async()=>{
    const ticket=++generation
    const paper=current(),items=el('versionsList'),msg=el('versionMessage')
    items.replaceChildren()
    set(msg,'Loading versions…')
    versions.showModal()
    try{
      if(!await saved())throw Error('Your latest changes need to be saved first.')
      const rows=await listVersions(owner(),paper.id)
      if(ticket!==generation||!versions.open||current()!==paper)return
      set(msg,rows.length?'':'Earlier versions will appear here after your first edit.')
      for(const row of rows){
        const item=document.createElement('details'),title=document.createElement('summary')
        const code=document.createElement('pre'),copy=document.createElement('button')
        item.name='revision'
        set(title,stamp(row.updated)+' · '+row.source.length.toLocaleString()+' characters')
        set(copy,'Open as a copy')
        copy.className='plain'
        item.ontoggle=()=>{code.textContent=item.open?(row.source.slice(0,12000)||'Empty draft')+(row.source.length>12000?'\n…':''):''}
        copy.onclick=async()=>{
          if(current()!==paper||copy.disabled)return
          copy.disabled=true
          try{
            if(!await restore(paper,row))throw Error('Couldn’t save this copy. Your current paper is unchanged.')
            versions.close()
          }catch(e){set(msg,readable(e));copy.disabled=false}
        }
        item.append(title,code,copy);items.append(item)
      }
    }catch(e){set(msg,readable(e))}
  }
  const config=__PH_VAULT__
  const solo=typeof __PH_SOLO__!=='undefined'&&enabledSolo(__PH_SOLO__,location.origin,qa)?__PH_SOLO__:null
  const cloud=config&&location.origin===config.origin&&(qa===(config.mode==='test')||!!solo)
    ? cloudBackup({owner,user,qa,download,saved,library,refresh,folderChanged:schedule,solo,record}) : null
  if(!cloud)return {schedule,settle,stop}
  return {
    openSolo:solo?cloud.open:undefined,
    schedule(){schedule();cloud.schedule()},
    async settle(){await Promise.all([settle(),cloud.settle()])},
    stop(){stop();cloud.stop()}
  }
}
