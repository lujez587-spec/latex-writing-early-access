import { exportLibrary, readBackup } from './backup.js'
import { addMissingPapers, listPapers } from './store.js'
import {soloBilling} from './solo.js'
import { createKey, loadKey, seal, unseal } from './vault-crypto.js'

const el = id => document.getElementById(id)
const show = (id, value=true) => { el(id).hidden = !value }
const text = (id, value) => { el(id).textContent = value }
const stamp = row => new Date(row.created*1000).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'})
const size = bytes => bytes < 1024*1024 ? Math.ceil(bytes/1024)+' KiB' : (bytes/1024/1024).toFixed(1)+' MiB'
const messages = {
  unauthorized:'Log in again to access your backups.',
  owner_mismatch:'The signed-in account changed. Reload before continuing.',
  unverified:'Verify your email to use cloud backup.',
  conflict:'Another tab or device changed your backups. Refresh and review the latest copy first.',
  inactive:'Solo access has ended. You can still restore and delete your backups.',
  rate_limited:'Too many backups in a short time. Try again in 10 minutes.',
  too_large:'Your library exceeds 16 MiB. Download a local copy instead.',
  not_found:'This backup is no longer available. Refresh the list.',
  corrupt:'This backup is damaged. Try another copy.',
  unavailable:'Cloud backup is unavailable. Your local papers are unchanged. Try again later.'
}
function node(tag, label, css=''){
  const item=document.createElement(tag)
  if(css)item.className=css
  if(label)item.textContent=label
  return item
}

export function cloudBackup({owner,user,qa,download,saved,library,refresh,folderChanged,solo,record}){
  const dialog=el('cloud'), entry=el('cloudOpen')
  let account, key, draftKey, plan, rows=[], preview, pending, timer, dirty=false, automatic=false
  let epoch=0, lastUpload=0, paused='', head
  async function updateAccess(){
    const ticket=epoch
    if(pending)await pending
    if(ticket===epoch&&dialog.open)await run('Updating cloud access…',reload)
  }
  const billing=solo?soloBilling({config:solo,owner,record,changed:updateAccess}):null
  let route
  let missing=0, damaged=false, previewId
  const message=(value='',error=false)=>{
    text('cloudMessage',value)
    el('cloudMessage').classList.toggle('error',error)
  }
  function hint(){
    text('cloudHint',paused || (automatic?'Automatic backup on in this tab':
      rows.length?'Last backup · '+stamp(rows[0]):'Back up or restore on another device'))
    el('showBackup').classList.toggle('cloudPaused',!!paused)
    el('showBackup').setAttribute('aria-label',paused?'Cloud backup paused. Open backups':'Backups')
  }
  function pause(reason=''){
    automatic=dirty=false
    clearTimeout(timer)
    timer=undefined
    paused=reason
    el('cloudAuto').checked=false
    hint()
  }
  function clearDraft(){
    draftKey=undefined
    text('cloudKeyText','')
    el('cloudReveal').open=false
    el('cloudKey').value=''
    el('cloudAck').checked=false
  }
  function forget(reason=''){
    missing=0
    damaged=false
    key=preview=head=undefined
    clearDraft()
    el('cloudPapers').replaceChildren()
    pause(reason)
  }
  function stop(){
    billing?.reset()
    epoch++
    rows=[]
    account=plan=undefined
    forget()
    dialog.close()
  }
  async function request(method='GET',id,body){
    if(!account||owner()!==account)throw Error('owner_mismatch')
    const url=new URL('/api/vault', location.origin)
    if(qa)url.searchParams.set('qa','1')
    if(id)url.searchParams.set('id',id)
    const headers={'X-PaperHarbor-Owner':account}
    if(body)Object.assign(headers,{'Content-Type':'application/octet-stream','If-Match':head})
    const ticket=epoch
    const res=await fetch(url,{method,headers,body,credentials:'same-origin',redirect:'error',
      cache:'no-store',signal:AbortSignal.timeout(45000)})
    const binary=method==='GET'&&id&&res.ok
    const data=binary?await res.blob():await res.json().catch(()=>null)
    if(ticket!==epoch||account!==owner())throw Error('owner_mismatch')
    if(!res.ok||(!binary&&!data?.ok))throw Error(data?.error||'unavailable')
    return data
  }
  function toggle(busy){
    dialog.setAttribute('aria-busy',String(busy))
    for(const button of dialog.querySelectorAll('button:not(.close),input')){
      if(!button.closest('#soloPanel'))button.disabled=busy
    }
    if(!busy){
      el('cloudNow').disabled=!key&&!el('cloudAck').checked
      el('cloudRestore').disabled=!el('cloudPapers').querySelector('input:checked')
    }
  }
  function run(label,action){
    if(pending)return pending
    const ticket=epoch
    toggle(true)
    message(label)
    show('cloudRetry',false)
    show('cloudSee',false)
    pending=Promise.resolve().then(action).catch(err=>{
      if(epoch!==ticket)return
      const code=err.message
      const remote=Object.hasOwn(messages,code)||err.name!=='Error'
      if(remote){
        forget('Paused · Review cloud backup')
        show('cloudBody',false)
        show('cloudRetry')
      }
      message(messages[code] || (remote?messages.unavailable:code),true)
    }).finally(()=>{
      pending=undefined
      toggle(false)
      scheduleTimer()
    })
    return pending
  }

  function draw(){
    const setup=plan.active&&!rows.length
    const unlocked=!!key&&!preview
    show('cloudBody',!!(rows.length||plan.active))
    show('cloudFoot',!!(rows.length||plan.active))
    show('cloudPlans',!plan.active&&!rows.length&&!billing)
    show('cloudSetup',setup)
    show('cloudLocked',rows.length&&!key)
    show('cloudHistory',rows.length&&unlocked)
    show('cloudLock',!!key)
    show('cloudGuard',unlocked&&plan.active&&(missing||damaged))
    text('cloudGuardText',damaged?'The latest backup could not be opened. Restore an earlier copy before removing the damaged backup.':
      'Some papers in the latest backup are missing or different here. Review and restore them before backing up this device.')
    show('cloudSwitch',!damaged)
    show('cloudWrite',plan.active&&!missing&&!damaged&&(setup||unlocked))
    show('cloudAutoRow',unlocked&&plan.active)
    show('cloudPreview',!!preview)
    text('cloudLead',!plan.active
      ? rows.length?'Solo access has ended. You can still restore, download or delete your backups.':
        billing?'':
        'With Solo, you can back up your library and restore it on another device.'
      : preview?'Restore a copy':setup?'Back up all papers and attachments from this browser. You can restore them on another device.':
        !key?'Unlock your backups to restore papers or add a new copy.':
        'Back up all papers and attachments from this browser. Changes on other devices stay separate.')
    if(unlocked)history()
    if(rows.length&&!key){
      el('cloudManage').open=false
      el('cloudStored').replaceChildren(...rows.map(row=>{
        const item=node('div',stamp(row),'cloudRow')
        item.append(deleteButton(row))
        return item
      }))
    }
    hint()
  }
  async function reload(){
    if(!user()?.emailVerified){
      const canVerify=!el('emailSettings').hidden
      const lead=canVerify?messages.unverified:'Email verification is required. Try again when verification is available.'
      text('cloudLead',billing&&canVerify?'Verify your email to continue to Solo (US$7/month).':lead)
      show('cloudVerify',canVerify)
      return message()
    }
    const data=await request()
    plan=data
    rows=data.snapshots
    if(key&&head!==rows[0]?.id)forget('Paused · A newer backup is available')
    if(!plan.active)pause()
    if(!rows.length&&plan.active){
      forget()
      if(!(await listPapers(account)).length){
        text('cloudLead','Create or import a paper on this device to make your first backup.')
        show('cloudBody',false)
        return message()
      }
      draftKey=await createKey()
      text('cloudKeyText',draftKey)
      head='none'
    }
    draw()
    message(paused,!!paused)
  }
  async function open(intent){
    if(!owner())return
    if(account&&account!==owner())stop()
    route=intent
    account=owner()
    el('backups').close()
    dialog.showModal()
    if(pending)await pending
    if(!dialog.open)return
    for(const id of ['cloudBody','cloudVerify','cloudPlans','cloudFoot'])show(id,false)
    text('cloudLead','')
    const opening=epoch
    const withBilling=billing&&user()?.emailVerified
    const status=withBilling?billing.load(intent==='return',intent==='start'):Promise.resolve()
    // Reconciliation can grant access. Read the vault after that response on return.
    if(intent==='return'){
      message()
      await status
      if(opening!==epoch||!dialog.open)return
    }
    await Promise.all([status,run(withBilling&&intent!=='return'?'':'Checking your backups…',reload)])
  }
  entry.hidden=false
  entry.onclick=()=>open()
  el('cloudRetry').onclick=()=>open(route)
  dialog.querySelector('.close').onclick=()=>dialog.close()
  dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
  dialog.addEventListener('close',()=>{
    billing?.reset()
    el('cloudKey').value=''
    preview=undefined
    el('cloudPapers').replaceChildren()
    if(!pending)clearDraft()
    scheduleTimer()
  })
  el('cloudVerify').onclick=()=>{
    dialog.close()
    el('security').addEventListener('close',()=>{if(user()?.emailVerified)open(route)},{once:true})
    el('emailSettings').click()
  }
  el('cloudAck').onchange=()=>toggle(false)
  el('cloudSaveKey').onclick=()=>{
    download(new Blob([draftKey+'\n'],{type:'text/plain'}),'PaperHarbor-backup-key.txt')
    message('Check your Downloads or Files app for PaperHarbor-backup-key.txt.')
  }
  el('cloudCopyKey').onclick=async()=>{
    try{await navigator.clipboard.writeText(draftKey);message('Backup key copied. Save it in a password manager.')}
    catch{el('cloudReveal').open=true;message('Select the key and copy it manually.')}
  }
  el('cloudLock').onclick=()=>{forget();draw();message('Locked. Automatic backup is off.')}
  el('cloudSwitch').onclick=()=>{
    if(damaged||!confirm('Back up only the papers on this device? After five new backups, papers only on other devices will no longer be in the cloud.'))return
    missing=0
    draw()
    message('Ready to back up this device. Automatic backup is off.')
  }
  async function decrypt(row,secret=key){
    return unseal(await request('GET',row.id),secret,account)
  }
  function unlock(value){
    return run('Checking your key on this device…',async()=>{
      const secret=await loadKey(value)
      let papers, recovered
      for(const row of rows){
        try{
          papers=await readBackup(await decrypt(row,secret))
          recovered=row
          break
        }catch(err){
          if(err.name!=='Error'||Object.hasOwn(messages,err.message)&&!['corrupt','not_found'].includes(err.message))throw err
        }
      }
      if(!papers)throw Error('No backup opened with this key. Check the backup key or try a different one.')
      if(!dialog.open)return
      damaged=recovered!==rows[0]
      missing=damaged?0:(await addMissingPapers(account,papers,{checkOnly:true})).count
      key=secret
      head=rows[0].id
      clearDraft()
      pause()
      draw()
      message(damaged?'Only earlier copies could be opened.':'Unlocked in this tab.',damaged)
    })
  }
  el('cloudKey').onkeydown=e=>{if(e.key==='Enter')el('cloudUnlock').click()}
  el('cloudUnlock').onclick=()=>unlock(el('cloudKey').value)
  el('cloudKeyFile').onclick=()=>el('cloudKeyInput').click()
  el('cloudKeyInput').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file)return
    if(file.size>256)return message('Choose the PaperHarbor backup key text file.',true)
    try{await unlock(await file.text())}catch{message('Couldn’t read the key file.',true)}
  }

  async function ensureSaved(){
    if(!await saved())throw Error('Save your current paper before continuing.')
    if(owner()!==account)throw Error('owner_mismatch')
  }
  function backup(auto=false){
    return run('Encrypting your papers on this device…',async()=>{
      try{
        if(missing||damaged||!key&&!el('cloudAck').checked)return
        const secret=key||await loadKey(draftKey)
        dirty=false
        await ensureSaved()
        const {blob,count}=await exportLibrary(account)
        if(blob.size>16*1024*1024)throw Error('too_large')
        const encrypted=await seal(blob,secret,account)
        message('Saving the encrypted backup…')
        const reply=await request('POST',null,encrypted)
        key=secret
        head=reply.id
        lastUpload=Date.now()
        clearDraft()
        paused=''
        await reload()
        if(key)message('Backed up '+count+(count===1?' paper.':' papers.'))
      }catch(e){
        if(auto||automatic)pause('Paused · Check cloud backup')
        throw e
      }
    })
  }
  el('cloudNow').onclick=()=>backup()
  el('cloudAuto').onchange=e=>{
    if(!e.target.checked){pause();return message('Automatic backup is off. Your existing copies are safe.')}
    automatic=true
    hint()
    message('Edits will be backed up within 5 minutes while this tab is open. Use Back up now before leaving.')
  }
  function scheduleTimer(){
    if(timer||pending||!automatic||!dirty||!key||preview)return
    const delay=Math.max(30000, lastUpload+300000-Date.now())
    timer=setTimeout(()=>{
      timer=undefined
      if(automatic&&dirty&&!pending&&!preview)void backup(true)
    },delay)
  }
  function schedule(){
    if(!automatic)return
    dirty=true
    scheduleTimer()
  }
  function deleteButton(row){
    const remove=node('button','Delete backup','delete')
    remove.onclick=()=>{
      if(!confirm('Permanently delete the cloud backup from '+stamp(row)+'? Papers on this device will stay intact.'))return
      run('Deleting the backup…',async()=>{
        await request('DELETE',row.id)
        forget()
        show('cloudBody',false)
        await reload()
        message('Cloud backup deleted. Local papers are unchanged.')
      })
    }
    return remove
  }
  function history(){
    const list=el('cloudRows')
    list.replaceChildren()
    for(const row of rows){
      const box=node('div'),line=node('div',null,'cloudRow'),time=node('div',stamp(row))
      time.append(node('small',(row===rows[0]?'Latest · ':'')+size(row.bytes)))
      const restore=node('button','Review','plain')
      restore.setAttribute('aria-label','Review backup from '+stamp(row))
      restore.onclick=()=>run('Opening your backup…',async()=>{
        const papers=await readBackup(await decrypt(row))
        if(!dialog.open)return
        preview=papers
        previewId=row.id
        text('cloudWhen',stamp(row))
        const items=el('cloudPapers')
        items.replaceChildren()
        papers.forEach(paper=>{
          const label=node('label',null,'cloudCheck'),box=node('input')
          box.type='checkbox'
          box.checked=true
          box.onchange=()=>toggle(false)
          const title=paper.source.match(/^[ \t]*\\title\s*\{([^{}\n]{1,160})\}/m)?.[1]?.trim()
          label.append(box,node('span',title||paper.name))
          items.append(label)
        })
        message()
        draw()
      })
      line.append(time,restore)
      const details=node('details')
      details.name='cloud-options'
      const save=node('button','Download local copy','inlineLink')
      save.onclick=()=>run('Preparing your download…',async()=>{
        const data=await decrypt(row)
        download(data,'PaperHarbor-'+new Date(row.created*1000).toISOString().slice(0,19).replace(/:/g,'-')+'.paperharbor')
        message('Check your Downloads or Files app. The downloaded copy is unencrypted.')
      })
      const controls=node('div',null,'cloudRow')
      controls.append(save,deleteButton(row))
      details.append(node('summary','More options'),controls)
      box.append(line,details)
      list.append(box)
    }
  }
  function closePreview(){
    preview=undefined
    el('cloudPapers').replaceChildren()
    draw()
    scheduleTimer()
  }
  el('cloudCancel').onclick=()=>{closePreview();message()}
  el('cloudRestore').onclick=()=>run('Restoring your selection…',async()=>{
    const boxes=el('cloudPapers').querySelectorAll('input')
    const selected=preview.filter((_,i)=>boxes[i].checked)
    const all=preview
    await ensureSaved()
    const {count}=await addMissingPapers(account,selected)
    if(missing&&previewId===head)missing=(await addMissingPapers(account,all,{checkOnly:true})).count
    await refresh()
    if(count)folderChanged()
    closePreview()
    message(count?'Restored '+count+(count===1?' paper.':' papers.')+' Existing papers were kept.':'Those papers are already on this device.')
    show('cloudSee')
  })
  el('cloudSee').onclick=()=>{dialog.close();library()}
  return {open,stop,schedule,settle:async()=>{if(pending)await pending}}
}
