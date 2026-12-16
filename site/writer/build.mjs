import {build} from 'esbuild'
import {mkdir, readFile, writeFile, cp, readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {unzipSync,zipSync} from 'fflate'

export async function buildWriter(pvuv=null,vault=null,solo=null,motion=''){
  const root = fileURLToPath(new URL('../',import.meta.url))
  const target=root+'dist/write/'
  await mkdir(target,{recursive:true})
  let html=await readFile(root+'writer/index.html','utf8')
  if(vault)html=html
    .replace('<!-- solo-entry -->','<button id="cloudOpen" hidden><i data-icon="cloud"></i><span>Cloud backup · Solo<small id="cloudHint">Back up or restore on another device</small></span><i data-icon="chevron-right"></i></button>')
    .replace('<!-- solo-dialog -->',await readFile(root+'writer/cloud.html','utf8'))
    .replace('Drafts stay in this browser. No cloud backup.','Saved in this browser unless you choose cloud backup.')
    .replace('Drafts live only in this browser.', 'Drafts are saved locally by default.')
    .replace('Drafts stay in this browser.', 'Drafts are saved locally by default.')
    .replace('Files stay in this browser','Saved locally by default')
    .replace('Your file stays on this device.', 'Your file opens locally.')
    .replace('Cloud backup and collaboration are planned.', solo?.mode==='prod'?'Solo adds encrypted cloud backups.':'Solo cloud backup is in private testing.')
  const icons = new Map()
  for (const [,key] of html.matchAll(/<i data-icon="([a-z0-9-]+)"><\/i>/g)){
    if(icons.has(key)) continue
    const {default:node}=await import('../node_modules/lucide/dist/esm/icons/'+key+'.js')
    const content=node.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')
    icons.set(key,'<svg class="icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">'+content+'</svg>')
  }
  const zip=await readFile(root+'writer/vendor/texlive.zip')
  if(createHash('sha256').update(zip).digest('hex')!=='77728fd3cf33bc878b694ff1f770e73e0d0237b5c67043701d48abb32a04022b')throw Error('Unexpected TeX archive')
  // Keep the complete catalog offline in the worker. The browser requests only
  // two fixed asset names, never a path, a package name or text from the paper.
  const core=new Set((await readFile(root+'writer/vendor/starter-files.txt','utf8')).trim().split(/\r?\n/))
  const pieces=[{},{}]
  for(const [path,bytes] of Object.entries(unzipSync(zip))){
    pieces[core.has(path)?0:1][path]=bytes
  }
  if(Object.keys(pieces[0]).length!==core.size)throw Error('Unknown starter file')
  const archives=await Promise.all(pieces.map(async files=>{
    const bytes=zipSync(files,{level:6,mtime:new Date(2001,0,1)})
    const hash=createHash('sha256').update(bytes).digest('hex')
    const name='tex-'+hash.slice(0,12)+'.zip'
    await writeFile(target+name,bytes)
    return {url:'/write/'+name,hash,size:bytes.length}
  }))
  const seeds={}
  for(const name of ['blank','article','tides','depth','waves']){
    const src=['blank','article'].includes(name)?'writer/papers/':'src/assets/'
    seeds[name]=await readFile(root+src+name+'.tex','utf8')
  }
  const prefix='https://github.com/lujez587-spec/latex-writing-early-access'
  const shared={absWorkingDir:root,bundle:true,format:'esm',target:['chrome120','safari17.4','firefox128'],minify:true,legalComments:'eof',metafile:true}
  const results=await Promise.all([
    build({...shared,entryPoints:['writer/app.js'],outdir:target,splitting:true,chunkNames:'chunks/[name]-[hash]',
      define:{__PH_SOLO__:JSON.stringify(solo),__PH_VAULT__:JSON.stringify(vault),__PH_PVUV__:JSON.stringify(pvuv),__TEX_ARCHIVES__:JSON.stringify(archives),__STARTERS__:JSON.stringify(seeds),__PUBLIC_ORIGIN__:JSON.stringify(process.env.SITE_URL||''),__PH_EVENTS__:JSON.stringify(process.env.CF_EVENTS==='1')}}),
    build({...shared,entryPoints:['writer/engine.js'],outfile:target+'engine.js'}),
  ])
  const packages = new Set(['lucide'])
  for(const output of results) for(const path of Object.keys(output.metafile.inputs)){
    // esbuild resolves linked dependencies outside the isolated release tree.
    const name=path.match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]
    if(name)packages.add(name)
  }
  for(const required of ['@codemirror/view','@lsd-cat/tstex','pdfjs-dist','fflate']){
    if(!packages.has(required))throw Error('Cannot generate complete editor credits for '+required)
  }
  const credits=['PaperHarbor · Browser editor','AGPL-3.0 · Source code and build instructions',prefix,
    '', 'LaTeX engine and resources','https://github.com/lsd-cat/tstex/tree/5f4a3178d00229ae2ea1f976e7659a09b9b7aaac',
    await readFile(root+'writer/vendor/texlive.md','utf8')]
  for(const name of [...packages].sort()){
    const dir=root+'node_modules/'+name+'/'
    const pkg=JSON.parse(await readFile(dir+'package.json','utf8'))
    const license=(await readdir(dir)).find(x=>/^licen[sc]e(\.[a-z]+)?$/i.test(x))
    credits.push(name+' '+pkg.version+' · '+pkg.license, 'https://www.npmjs.com/package/'+name+'/v/'+pkg.version)
    if(license)credits.push(await readFile(dir+license,'utf8'))
  }
  await Promise.all([
    writeFile(target+'index.html',html.replace(/<i data-icon="([a-z0-9-]+)"><\/i>/g,(_,key)=>icons.get(key))
      .replace('<!-- measurement -->',pvuv?' <a href="/#measurement" target="_blank" rel="noopener noreferrer">Analytics privacy</a>':'')),
    writeFile(target+'credits.txt',credits.join('\n')),
    cp(root+'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',target+'pdf.worker.min.mjs'),
    cp(root+'writer/papers/',target+'papers/',{recursive:true}),
    writeFile(target+'writer.css',(await Promise.all(['writer','workspace','feedback',...(vault?['cloud']:[])].map(name=>readFile(root+'writer/'+name+'.css','utf8')))).join('\n')+motion),
    writeFile(root+'dist/_headers',(await readFile(root+'writer/headers.txt','utf8'))
      .replace('%%ARCHIVES%%',archives.map(a=>a.url+'\n  Cache-Control: public, max-age=31536000, immutable').join('\n')))
  ])
}
