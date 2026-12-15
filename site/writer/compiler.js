// One running job. Cancelling a run terminates its worker, including TeX loops.
let pack, worker, ready, pending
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
  if (!pack) {
    try{
      const r=await fetch('/write/tex-77728fd3.zip',{credentials:'omit',signal:AbortSignal.timeout(90000)})
      if(!r.ok) throw Error()
      const bytes=new Uint8Array(await r.arrayBuffer())
      if(bytes.byteLength!==9600099)throw Error()
      pack=bytes
    }catch{throw new Error('Could not load the LaTeX tools. Check your connection and retry.')}
  }
  worker=new Worker('/write/engine.js',{type:'module'})
  if(!(await ask({pack},30000)).ready)throw new Error('Could not start the compiler. Reload and try again.')
}
export function prepare() {
  return ready ??= load().catch(err=>{reset(err);throw err})
}
export function cancel() { if (pending && worker?.busy) reset(abort()) }
export async function compile(paper,signal,onStart){
  await prepare()
  signal.throwIfAborted()
  worker.busy=true
  onStart()
  signal.addEventListener('abort',cancel,{once:true})
  try {
    return await ask({source:paper.source,main:paper.main,assets:paper.assets},30000)
  }finally{
    signal.removeEventListener('abort',cancel)
    if(worker)worker.busy=false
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
