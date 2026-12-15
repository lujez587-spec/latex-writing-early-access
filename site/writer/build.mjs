import {build} from 'esbuild'
import {mkdir, readFile, writeFile, cp, readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

export async function buildWriter(){
  const root = fileURLToPath(new URL('../',import.meta.url))
  const target=root+'dist/write/'
  await mkdir(target,{recursive:true})
  const html=await readFile(root+'writer/index.html','utf8')
  const icons = new Map()
  for (const [,key] of html.matchAll(/<i data-icon="([a-z0-9-]+)"><\/i>/g)){
    if(icons.has(key)) continue
    const {default:node}=await import('../node_modules/lucide/dist/esm/icons/'+key+'.js')
    const content=node.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')
    icons.set(key,'<svg class="icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">'+content+'</svg>')
  }
  const zip=await readFile(root+'writer/vendor/texlive.zip')
  if(createHash('sha256').update(zip).digest('hex')!=='77728fd3cf33bc878b694ff1f770e73e0d0237b5c67043701d48abb32a04022b')throw Error('Unexpected TeX archive')
  const prefix='https://github.com/lujez587-spec/latex-writing-early-access'
  const shared={absWorkingDir:root,bundle:true,format:'esm',target:['chrome120','safari17.4','firefox128'],minify:true,legalComments:'eof',metafile:true}
  const results=await Promise.all([
    build({...shared,entryPoints:['writer/app.js'],outfile:target+'app.js'}),
    build({...shared,entryPoints:['writer/engine.js'],outfile:target+'engine.js'}),
  ])
  const packages = new Set(['lucide'])
  for(const output of results) for(const path of Object.keys(output.metafile.inputs)){
    const name=path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]
    if(name)packages.add(name)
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
    writeFile(target+'index.html',html.replace(/<i data-icon="([a-z0-9-]+)"><\/i>/g,(_,key)=>icons.get(key))),
    writeFile(target+'tex-77728fd3.zip',zip),writeFile(target+'credits.txt',credits.join('\n')),
    cp(root+'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',target+'pdf.worker.min.mjs'),
    cp(root+'writer/papers/',target+'papers/',{recursive:true}),
    cp(root+'writer/writer.css',target+'writer.css'),
    cp(root+'writer/headers.txt',root+'dist/_headers')
  ])
}
