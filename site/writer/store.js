// Separate per account on this browser. No project API and no manuscript in a URL.
let database
function open(){
  return database ??= new Promise((resolve,reject)=>{
    const request=indexedDB.open('paperharbor-writer',1)
    request.onupgradeneeded=()=>{
      const db=request.result
      db.createObjectStore('drafts',{keyPath:'id'}).createIndex('byOwner','owner')
      db.createObjectStore('files')
    }
    request.onsuccess=()=>resolve(request.result)
    request.onblocked=request.onerror=()=>reject(new Error('Storage not available'))
  })
}
const get = request => new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result)
  request.onerror=()=>reject(request.error)
})
export async function listPapers(owner) {
  const db=await open()
  const rows=await get(db.transaction('drafts').objectStore('drafts').index('byOwner').getAll(owner))
  return rows.sort((a,b)=>b.updated-a.updated)
}
export async function readPaper(owner,id){
  const db=await open()
  const tx=db.transaction(['drafts','files'])
  const [row,assets]=await Promise.all([get(tx.objectStore('drafts').get(id)),get(tx.objectStore('files').get(id))])
  return row?.owner===owner ? {...row,assets:assets||new Map()} : null
}
export async function writePaper(paper){
  const {assets,id,owner,version=0,...data}=paper
  const db=await open()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['drafts','files'],'readwrite')
    const table=tx.objectStore('drafts')
    const read=table.get(id)
    let result
    read.onsuccess=()=>{
      const prev=read.result
      // Concurrent tabs must not silently overwrite a newer draft.
      const fork=!!prev && (prev.version!==version || prev.owner!==owner)
      const nextId=fork?crypto.randomUUID():id
      result={id:nextId,version:fork?1:version+1,fork}
      if(!prev || fork) tx.objectStore('files').put(assets,nextId)
      table.put({...data,owner,id:nextId,version:result.version,updated:Date.now()})
    }
    tx.onabort=()=>reject(tx.error||new Error('Local storage failed'))
    tx.oncomplete=()=>resolve(result)
  })
}
