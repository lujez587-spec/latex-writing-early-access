import {landingSite} from '../site-label.js'
import {isSiteLabel} from '../referral.js'

const el=id=>document.getElementById(id)
const origin='https://paperharbor.org'
const input=el('website'), target=el('target'), link=el('link'), copy=el('copy'), message=el('message')
function update(){
  const raw=input.value.trim()
  copy.disabled=true
  link.value=''
  message.textContent=''
  message.removeAttribute('role')
  copy.textContent='复制链接'
  if(!raw)return
  try{
    const u=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw)
    if(u.username||u.password||u.hostname==='paperharbor.org')throw Error()
    const site=landingSite(new URLSearchParams(),u.origin,origin)
    if(!site.includes('.')||!isSiteLabel(site))throw Error()
    const out=new URL(target.value,origin)
    out.searchParams.set('utm_source',site)
    out.searchParams.set('utm_medium','referral')
    link.value=out.href
    message.textContent='报表中显示为 '+site
    copy.disabled=false
  }catch{
    message.setAttribute('role','alert')
    message.textContent='请填写外部网站的完整域名，例如 producthunt.com。'
  }
}
input.oninput=target.onchange=update
link.onclick=()=>link.select()
copy.onclick=async()=>{
  const value=link.value
  try{
    await navigator.clipboard.writeText(value)
    if(link.value===value)copy.textContent='已复制'
  }catch{
    if(link.value!==value)return
    link.focus()
    link.select()
    message.textContent='链接已选中。请按 ⌘C 或 Ctrl+C 复制。'
  }
}
update()
