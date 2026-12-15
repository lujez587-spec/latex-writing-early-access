// One running job. Cancelling a run terminates its worker, including TeX loops.
let worker, ready, pending
const archives=__TEX_ARCHIVES__
const packs=[],progress=[0,0], watchers=new Set()
function report(index,value){
  if(progress[index]===value)return
  progress[index]=value
  for(const update of watchers)update(index,value)
}
function pack(index){
  return packs[index]??=getPack(archives[index],index).catch(e=>{
    packs[index]=undefined;report(index,0);throw e
  })
}
async function getPack({url,hash,size},index){
  try{
    const r=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(90000)})
    if(!r.ok||!r.body)throw Error()
    const bytes=new Uint8Array(size)
    const reader=r.body.getReader()
    let offset=0
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      if(value.length>size-offset){await reader.cancel();throw Error()}
      bytes.set(value,offset)
      offset+=value.length
      report(index,Math.min(99,5*Math.floor(20*offset/size)))
    }
    if(offset!==size)throw Error()
    const actual=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
    if(!actual.every((n,i)=>n===parseInt(hash.slice(i*2,i*2+2),16)))throw Error()
    report(index,100)
    return bytes
  }catch{throw new Error('Could not load the LaTeX tools. Check your connection and retry.')}
}
const abort = () => new DOMException('Stopped','AbortError')
function reset(problem) {
  worker?.terminate()
  worker = ready = undefined
  const job = pending
  pending = undefined
  job?.reject(problem)
}
function ask(message,timeout){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reset(new Error('This took too long. Check for a loop or simplify the document, then retry.')),timeout)
    pending={reject:e=>{clearTimeout(timer);reject(e)}}
    worker.onmessage=({data})=>{
      clearTimeout(timer)
      pending=undefined
      resolve(data)
    }
    worker.onerror=()=>reset(new Error('The compiler stopped. Retry to start it again.'))
    worker.postMessage(message)
  })
}
async function load(){
  worker=new Worker('/write/engine.js',{type:'module'})
  const [starter]=await Promise.all([pack(0),ask({start:true},90000)])
  if(!(await ask({pack:starter},30000)).ready)throw new Error('Could not start the compiler. Reload and try again.')
}
export function prepare() {
  return ready ??= load().catch(err=>{reset(err);throw err})
}
export function cancel() { if (pending && worker?.busy) reset(abort()) }
async function loading(index,task,signal,notify){
  const update=(i,n)=>{
    if(i!==index||signal.aborted)return
    notify(n===100?'Preparing…':(i?'Packages':'LaTeX')+(n?' '+n+'%':'…'))
  }
  watchers.add(update)
  update(index,progress[index])
  try{return await task}finally{watchers.delete(update)}
}
export async function compile(paper,signal,notify){
  await loading(0,prepare(),signal,notify)
  signal.throwIfAborted()
  worker.busy=true
  notify('Compiling…')
  signal.addEventListener('abort',cancel,{once:true})
  try {
    const job={source:paper.source,main:paper.main,assets:paper.assets,full:!!worker.full}
    const start=performance.now()
    const result=await ask(job,30000)
    if(!result.needsExtra)return result
    const remaining=Math.max(1,30000-(performance.now()-start))
    const extra=await loading(1,pack(1),signal,notify)
    signal.throwIfAborted()
    if(!(await ask({extra},10000)).ready)throw Error('The extra packages could not be loaded. Please retry.')
    signal.throwIfAborted()
    worker.full=true
    notify('Compiling…')
    return await ask({...job,full:true},remaining)
  }finally{
    signal.removeEventListener('abort',cancel)
    if(worker&&!signal.aborted)worker.busy=false
  }
}
export function explain(log=''){
  const line=Number(log.match(/^l\.(\d+)/m)?.[1]) || 0
  const missing=log.match(/File [\x60'"]([^'"]+)['"] not found/i)?.[1]
  const cmd=log.match(/^l\.\d+.*?(\\[a-zA-Z]+)\s*$/m)?.[1]
  let message
  if(missing)message='This project needs '+missing.slice(0,80)+'. Include it in a ZIP or remove the reference.'
  else if(/Undefined control sequence/i.test(log))message='LaTeX doesn’t recognize '+(cmd || 'this command')+'. Check the spelling or the package it needs.'
  else if(/Missing \$ inserted/.test(log))message='A math symbol needs a pair of $ signs around it.'
  else if(/Unicode character|inputenc Error/.test(log))message='This character needs a different font or engine. Try a LaTeX symbol instead.'
  else if(/Missing .*}|extra }|ended before|Runaway argument/i.test(log))message='Check for a missing or extra brace near this line.'
  else if(/no legal \\end|Emergency stop|no pages|end of file/i.test(log))message='Check that your paper has text and ends with \\end{document}.'
  else message=(log.split('\n').find(x=>x.startsWith('!'))?.replace(/^!\s*(LaTeX Error: )?/,'').slice(0,120) || 'No PDF yet. Check the document structure and packages.')
  return {message,line}
}
