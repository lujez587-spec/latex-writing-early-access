// Precompute only the two built-in starters. The same browser engine runs at editing time.
import {createTeX} from '@lsd-cat/tstex'
import {readFile, writeFile} from 'node:fs/promises'
import {strict as assert} from 'node:assert'
const tex = createTeX({texmf:process.argv[2]})
for(const name of ['article','blank']){
  const url = new URL('./papers/' + name, import.meta.url)
  const files = {'main.tex':await readFile(new URL(url.href+'.tex'),'utf8')}
  const r = await tex.compile({files, main:'main.tex',date:new Date('2026-01-01T00:00:00Z')})
  assert(r.ok && r.pdf, r.log)
  await writeFile(new URL(url.href+'.pdf'),r.pdf)
  console.log(name,r.pdf.byteLength)
}
