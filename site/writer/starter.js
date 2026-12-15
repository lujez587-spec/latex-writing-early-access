const templates=__STARTERS__
const folder=key=>['article','blank'].includes(key)?'/write/papers/':'/assets/'
export function starter(key){
  return {name:key==='blank'?'Untitled paper':key,main:'main.tex',assets:new Map(),source:templates[key]}
}
export async function starterPDF(key){
  const r=await fetch(folder(key)+key+'.pdf')
  if(!r.ok)throw Error('Could not load PDF')
  return new Uint8Array(await r.arrayBuffer())
}
// The starter preview uses the exact template and its precompiled first page.
// It needs no TeX packages, PDF worker or editor extensions.
export function starterView(key,container){
  const image=new Image()
  image.alt='Template PDF, page 1'
  image.fetchPriority='high'
  image.className='seedPage'+(folder(key)==='/assets/'?' wideMargins':'')
  image.src=folder(key)+key+'-page.'+(folder(key)==='/assets/'?'webp':'png')
  const sheet=document.createElement('div')
  sheet.className='seedSheet';sheet.append(image)
  container.replaceChildren(sheet)
  container.scrollTop=0
  return image
}
export function previewSource(source){
  const code=document.createElement('div')
  code.className='seedCode'
  code.tabIndex=0
  code.setAttribute('role','region')
  code.setAttribute('aria-label','Read-only source preview')
  for(const line of source.split('\n')){
    const row=document.createElement('div')
    for(const part of line.split(/(\\[a-zA-Z]+|%.*$|[{}])/g)){
      if(!part)continue
      const node=document.createElement('span')
      node.textContent=part
      if(part.startsWith('\\'))node.className='command'
      else if(part.startsWith('%'))node.className='comment'
      else if(part==='{'||part==='}')node.className='brace'
      row.append(node)
    }
    code.append(row)
  }
  document.getElementById('code').replaceChildren(code)
  return {destroy:()=>code.remove(),mark(){},jump(){},focusTitle(){}}
}
