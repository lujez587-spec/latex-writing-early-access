// Give tstex only a virtual filesystem. No external package lookup, shell, URLs or user-selected paths.
import { bundleFS } from '../node_modules/@lsd-cat/tstex/dist/platform/browser.js'
import { loadFormat } from '../node_modules/@lsd-cat/tstex/dist/format.js'
import { compileRuns } from '../node_modules/@lsd-cat/tstex/dist/compile.js'
import { unzipSync, gunzipSync } from 'fflate'

let data, index, format
self.onmessage = async ({data:job}) => {
  try {
    if(job.start){postMessage({ready:true});return}
    if (job.extra) {
      for(const [name,bytes] of Object.entries(unzipSync(job.extra))) data.set(name,bytes)
      postMessage({ready:true})
      return
    }
    if (job.pack) {
      const unpacked = unzipSync(job.pack)
      data = new Map(Object.entries(unpacked))
      index = JSON.parse(new TextDecoder().decode(gunzipSync(data.get('index.json.gz'))))
      format = await loadFormat(data.get('fmt/latex.fmt'))
      postMessage({ready:true})
      return
    }
    const files = new Map(job.assets)
    files.set(job.main,new TextEncoder().encode(job.source))
    let missing=false
    const fs = bundleFS(index, path=>{
      if(!data.has(path))missing=true
      return data.get(path) || null
    }, files)
    // The user's document is never used as a URL or run as JavaScript.
    let e
    try{
      ;({engine:e} = await compileRuns({fs,format,file:job.main,runs:'auto'}))
    }finally{
      if(missing&&!job.full){postMessage({needsExtra:true});return}
    }
    if (e.history > 1 || !e.pdf?.length) {
      const errorAt = Math.max(0,e.log.search(/^!/m))
      postMessage({log:e.log.slice(errorAt,errorAt+3200)})
    } else {
      postMessage({pdf:e.pdf}, [e.pdf.buffer])
    }
  } catch {
    postMessage({log:'The browser could not process this document.'})
  }
}
