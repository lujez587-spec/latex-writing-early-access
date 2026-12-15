import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { onRequest as metrics } from './functions/api/event.js'
import { onRequest as signup } from './functions/api/waitlist.js'

const host = 'https://example.org'
function fixture(file) {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('./analytics/' + file, import.meta.url), 'utf8'))
  return {
    prepare(sql) { return { bind: (...args) => ({ run: () => db.prepare(sql).run(...args) }) } },
    batch: statements => statements.map(statement => statement.run()),
    all: sql => db.prepare(sql).all(),
  }
}
function env() {
  return { SITE_ORIGIN: host, SIGNUPS: 'open', CHECKOUT_PLANS: 'hosted-free,team,solo',
    LIST: fixture('waitlist.sql'), METRICS: fixture('schema.sql') }
}
async function send(fn, config, data, ref = host, url = host) {
  const info = fn === metrics
  const body = info ? JSON.stringify(data) : new URLSearchParams(data).toString()
  const request = new Request(url + (info ? '/api/event' : '/api/waitlist'), {
    method: 'POST', body, headers: { Origin: ref, 'Content-Length': Buffer.byteLength(body).toString(),
      'Content-Type': info ? 'application/json' : 'application/x-www-form-urlencoded' }
  })
  return (await fn({request,env:config})).status
}

test('Count all four events, isolate previews and reject private or invalid data', async () => {
  const e = env()
  const events = [
    { event:'pricing_click', source:'homepage', placement:'plan', plan:'solo' },
    { event:'waitlist_submit', source:'homepage' },
    { event:'article_read', source:'guide' },
    { event:'payment_link_click', source:'guide', plan:'team' },
  ]
  for(const event of events) assert.equal(await send(metrics,e,event),204)
  assert.equal(await send(metrics,e,events[0]),204)
  assert.equal(await send(metrics,e,{...events[0],test:true}),204)
  assert.equal(await send(metrics,e,events[3],'https://preview.example.org','https://preview.example.org'),204)
  assert.equal(await send(metrics,e,{...events[1],email:'qa@example.com'}),400)
  assert.equal(await send(metrics,e,{...events[2],source:'someone@example.org'}),400)
  assert.equal(await send(metrics,e,events[1],'https://other.example.org'),403)
  e.CHECKOUT_PLANS = ''
  assert.equal(await send(metrics,e,events[3]),400)
  assert.equal(e.METRICS.all("SELECT sum(total) AS hits FROM daily_counts WHERE cohort='live'")[0].hits,5)
  assert.equal(e.METRICS.all("SELECT sum(total) AS hits FROM daily_counts WHERE cohort='test'")[0].hits,2)
})

test('Keep one signup, separate private requests and prevent preview submissions', async () => {
  const e = env()
  const data = { email:'qa@example.org', plan:'team' }
  assert.equal(await send(signup,e,data),200)
  assert.equal(await send(signup,e,{email:' QA@EXAMPLE.ORG ', plan:'solo'}),200)
  assert.equal(await send(signup,e,{...data,plan:'private'}),200)
  assert.equal(await send(signup,e,{...data,source:'internal-test'}),200)
  assert.equal(await send(signup,e,{...data,_gotcha:'filled'}),400)
  assert.equal(await send(signup,e,{email:'invalid'}),422)
  assert.equal(await send(signup,e,data,'https://other.example.org','https://other.example.org'),403)
  assert.equal(e.LIST.all('SELECT kind FROM requests').length,3)
  assert.equal(e.LIST.all("SELECT plan FROM requests WHERE kind='waitlist' AND cohort='live'")[0].plan,'team')
  e.SIGNUPS = 'closed'
  assert.equal(await send(signup,e,data),404)
})

test('Storage unavailable never produces a false receipt', async () => {
  const e = { ...env(), LIST: {}, METRICS: {} }
  assert.equal(await send(signup,e,{email:'qa@example.org'}),503)
  assert.equal(await send(metrics,e,{event:'article_read',source:'guide'}),503)
})
