// Offline link builder for the operator. No Cloudflare credentials or network.
import {build} from 'esbuild'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const target=resolve(process.argv[2]||'../../PaperHarbor-Links.html')
if(target.startsWith(root+'dist/')||!target.endsWith('.html'))throw Error('请保存在公开网站以外的 HTML 文件中。')
const logo=await readFile(new URL('../src/assets/mark.svg',import.meta.url),'utf8')
const js=await build({absWorkingDir:root,entryPoints:['analytics/referral-form.js'],
  write:false,minify:true,bundle:true,format:'iife',target:'es2022'})
await writeFile(target,`<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>PaperHarbor · 外链生成器</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f7fd;color:#102346;font:16px/1.65 system-ui,sans-serif}main{width:min(632px,92%);margin:clamp(22px,7vh,86px) auto}header{display:flex;align-items:center;gap:10px;margin:0 0 22px;font-size:21px;letter-spacing:-.5px}svg{width:36px}article{background:white;border:1px solid #dbe6f5;border-radius:20px;box-shadow:0 14px 38px #132d6109;padding:clamp(20px,5vw,42px)}h1{margin:0;font-size:27px;line-height:1.35}p{margin:8px 0;color:#526684;font-size:15px}
label{display:block;font-weight:650;font-size:15px;margin:23px 0 8px}input,select,button,textarea{width:100%;border-radius:10px;border:1px solid #b7c7df;font:inherit;color:inherit;padding:11px 14px;background:white}button,select{cursor:pointer}button{font-weight:650;background:#1452d9;color:white;border:0;margin-top:10px;min-height:48px}button:disabled{background:#dbe5f5;color:#455978;cursor:default}button:active:enabled{background:#0c379c}textarea{resize:none;display:block;font:15px/1.5 ui-monospace,monospace;background:#f5f8fe;overflow-wrap:anywhere}input:focus,select:focus,textarea:focus,button:focus-visible{outline:3px solid #99bcff;outline-offset:2px}
#message{font-size:14px;min-height:24px;margin-bottom:0}#message[role=alert]{color:#a42032}footer{font-size:14px;color:#526684;padding:16px 5px}
@media(prefers-color-scheme:dark){body{background:#0d1726;color:#e5edff}article,select,input,textarea{background:#192841;border-color:#415773}p,footer{color:#bbcae4}#message[role=alert]{color:#ffaeae}}
</style>
<main><header>${logo}<strong>PaperHarbor</strong></header>
<article><h1>生成推广链接</h1><p>每个发布网站用一条专属链接，方便核对访客、注册和首次付款。</p>
<label for="website">准备在哪个网站发布？</label>
<input id="website" placeholder="例如 producthunt.com，也可以粘贴网址" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" maxlength="2048">
<label for="target">访客点击后到哪里？</label>
<select id="target"><option value="/">首页</option><option value="/write/">开始写作</option><option value="/overleaf-alternatives/">LaTeX 选型指南</option><option value="/#pricing">价格方案</option></select>
<label for="link">要发布的链接</label>
<textarea id="link" rows="3" readonly placeholder="输入发布网站后自动生成"></textarea>
<button id="copy" disabled>复制链接</button><p id="message" aria-live="polite"></p>
</article><footer>本工具离线运行。只使用来源网站的主域名，不会提交外链。若对方只接受首页原址，可填写 https://paperharbor.org/，但来源可能无法识别。</footer></main>
<script>${js.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></html>`,{mode:0o600})
