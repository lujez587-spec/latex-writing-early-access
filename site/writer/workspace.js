const el=id=>document.getElementById(id)
const root=document.documentElement
const layout=el('layout'), divider=el('splitter'), panes=el('panes')
const single=matchMedia('(max-width:766px)')
const portrait=matchMedia('(orientation:portrait) and (max-width:1023px)')
let preferred=null,mode='pdf',editing=false,ratio=50
const press=(selector,value)=>document.querySelectorAll('[data-'+selector+']').forEach(b=>{
  b.setAttribute('aria-pressed',String(b.dataset[selector]===value))
})
function resize(split,width=panes.clientWidth){
  const minimum=Math.max(35,Math.min(50,Math.ceil(34500/Math.max(1,width))))
  ratio=Math.max(minimum,Math.min(100-minimum,Math.round(split*10)/10))
  divider.setAttribute('aria-valuemin',minimum)
  divider.setAttribute('aria-valuemax',100-minimum)
  divider.setAttribute('aria-valuenow',ratio)
  divider.setAttribute('aria-valuetext',ratio+'% source')
  panes.style.setProperty('--left',ratio+'%')
}
function render(){
  const view=single.matches?mode:!editing?'split':preferred||(portrait.matches?'source':'split')
  if(view!=='split'&&drag)endDrag()
  panes.dataset.view=view
  layout.hidden=single.matches||!editing
  divider.hidden=!editing||view!=='split'
  press('layout',view)
  press('pane',mode)
  if(!divider.hidden)resize(ratio)
}
export function setPane(next){
  mode=next
  if(editing&&preferred==='pdf'&&next==='source')preferred='source'
  render()
}
export function editorLayout(on){
  editing=on
  mode=on?'source':'pdf'
  if(!on)preferred=null
  render()
  viewport()
}
document.querySelectorAll('[data-layout]').forEach(b=>b.onclick=()=>{
  preferred=b.dataset.layout
  if(preferred!=='split')mode=preferred
  render()
})
document.querySelectorAll('[data-pane]').forEach(b=>b.onclick=()=>setPane(b.dataset.pane))
for(const query of [single,portrait])query.addEventListener('change',()=>{
  if(!single.matches)preferred=null
  render()
})
divider.ondblclick=()=>resize(50)
divider.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key))return
  e.preventDefault()
  resize(e.key==='Enter'?50:e.key==='Home'?0:e.key==='End'?100:ratio+(e.key==='ArrowLeft'?-3:3))
}
let drag
function endDrag(){
  drag=undefined
  root.classList.remove('resizing')
  el('paperView').dispatchEvent(new Event('splitterend'))
}
divider.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary)return
  divider.setPointerCapture(e.pointerId)
  const {width}=panes.getBoundingClientRect()
  drag={id:e.pointerId,width,start:e.clientX-width*ratio/100}
  root.classList.add('resizing')
}
divider.onpointermove=e=>{
  if(drag?.id===e.pointerId)resize((e.clientX-drag.start)/drag.width*100,drag.width)
}
divider.onlostpointercapture=e=>{if(drag?.id===e.pointerId)endDrag()}
let frame
function viewport(){
  cancelAnimationFrame(frame)
  frame=requestAnimationFrame(()=>{
    const v=window.visualViewport
    if(v&&v.scale===1){
      root.style.setProperty('--usable-height',v.height+'px')
      root.style.setProperty('--usable-top',v.offsetTop+'px')
      root.classList.toggle('short-screen',v.height<500)
    }
    if(!divider.hidden)resize(ratio)
  })
}
window.visualViewport?.addEventListener('resize',viewport)
window.visualViewport?.addEventListener('scroll',viewport)
window.addEventListener('resize',viewport)
viewport()
