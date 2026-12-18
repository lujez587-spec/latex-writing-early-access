import assert from 'node:assert/strict'
import test from 'node:test'
import {setupFeedback} from './feedback.js'

function fixture(t, {enabled = true, qa = false, offer, local = new Map(), locks, denied = false} = {}) {
  const nodes = new Map()
  const session = new Map()
  const feedbacks = []
  const hideOnLoad = ['downloadFeedback', 'feedbackQuestion', 'feedbackThanks', 'feedbackUpgrade']
  let active
  function node(id) {
    if (!nodes.has(id)) {
      const events = new Map()
      const attributes = new Map()
      nodes.set(id, {
        hidden: hideOnLoad.includes(id), textContent: '',
        dataset: {feedback: 'useful'}, classList: {toggle() {}},
        addEventListener: (type, callback) => events.set(type, callback),
        click: (isTrusted=true) => events.get('click')({isTrusted}),
        setAttribute: (key, value) => attributes.set(key, value),
        getAttribute: key => attributes.get(key),
        removeAttribute: key => attributes.delete(key),
        getClientRects: () => [{}],
        focus() { active = this },
        contains: element => element !== node('body') && element !== node('downloadPDF'),
        querySelector: () => node('plans'),
        querySelectorAll: () => [node('choice')],
      })
    }
    return nodes.get(id)
  }
  active = node('downloadPDF')
  const storage = map => ({getItem: key => map.get(key), setItem: (key, value) => map.set(key, value)})
  for (const [name, value] of Object.entries({
    document: {
      getElementById: node, querySelectorAll: () => [node('plansLink')], body: node('body'),
      get activeElement() { return active },
    },
    localStorage: denied ? {getItem() { throw Error('Unavailable') }} : storage(local),
    sessionStorage: storage(session), navigator: {locks},
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {configurable: true, value})
    t.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name])
  }
  const feedback = setupFeedback(async (step, value) => { feedbacks.push([step, value]); return true }, qa, enabled, offer)
  return {node, feedback, feedbacks}
}

test('only the first export checks eligibility and it never moves focus', async t => {
  let calls = 0
  const local = new Map()
  const locks = {request: async (key, claim) => { assert.match(key, /first-export/); return claim() }}
  const f = fixture(t, {enabled: false, local, locks, offer: {eligible: async () => ++calls === 1}})
  assert.equal(f.node('downloadFeedback').hidden, true)
  await Promise.all([f.feedback.afterDownload(), f.feedback.afterDownload()])
  assert.equal(calls, 1)
  assert.equal(f.node('feedbackUpgrade').hidden, false)
  assert.equal(f.node('plans').hidden, true)
  assert.equal(f.node('feedbackOpen').hidden, true)
  assert.equal(document.activeElement, f.node('downloadPDF'))
  assert.deepEqual([...local.values()], ['1'])
  f.node('feedbackDismiss').click()
  await f.feedback.afterDownload()
  assert.equal(f.node('downloadFeedback').hidden, true)
  assert.equal(calls, 1)
  const second = setupFeedback(() => {}, false, false, {eligible: async () => { calls++; return true }})
  await second.afterDownload()
  assert.equal(calls, 1)
})

test('unknown eligibility consumes the first export and leaves the manual feedback intact', async t => {
  let calls = 0
  const f = fixture(t, {offer: {eligible: async () => { calls++; throw Error('Unknown') }}})
  await f.feedback.afterDownload()
  await f.feedback.afterDownload()
  assert.equal(calls, 1)
  assert.equal(f.node('downloadFeedback').hidden, true)
  f.node('accountFeedback').click()
  assert.equal(f.node('feedbackQuestion').hidden, false)
  await f.node('choice').click()
  assert.equal(f.node('feedbackThanks').hidden, false)
  assert.deepEqual(f.feedbacks, [['feedback', {value: 'useful'}]])
})

test('an explicitly ineligible export shows neither an offer nor a pricing prompt', async t => {
  const f = fixture(t, {offer: {eligible: async () => false}})
  await f.feedback.afterDownload()
  assert.equal(f.node('downloadFeedback').hidden, true)
  assert.equal(f.node('feedbackUpgrade').hidden, true)
})

test('unavailable local storage skips the offer without checking eligibility', async t => {
  let calls = 0
  const f = fixture(t, {denied: true, offer: {eligible: async () => { calls++; return true }}})
  await f.feedback.afterDownload()
  assert.equal(calls, 0)
  assert.equal(f.node('downloadFeedback').hidden, true)
})

test('reset discards eligibility that resolves after a context change', async t => {
  let resolve
  const f = fixture(t, {offer: {eligible: () => new Promise(done => { resolve = done })}})
  const pending = f.feedback.afterDownload()
  f.feedback.reset()
  resolve(true)
  await pending
  assert.equal(f.node('feedbackUpgrade').hidden, true)
  assert.equal(f.node('downloadFeedback').hidden, true)
})

test('checkout starts during the click, blocks duplicate clicks and handles failure', async t => {
  let calls = 0, reject
  const f = fixture(t, {offer: {eligible: async () => true, checkout: () => {
    calls++
    return new Promise((resolve, fail) => { reject = fail })
  }}})
  await f.feedback.afterDownload()
  const button = f.node('feedbackGetSolo')
  await button.click(false)
  assert.equal(calls, 0)
  const pending = button.click()
  assert.equal(calls, 1)
  assert.equal(button.getAttribute('aria-busy'), 'true')
  await button.click()
  assert.equal(calls, 1)
  reject(Error('Unavailable'))
  await pending
  assert.equal(button.hidden, true)
  assert.match(f.node('feedbackUpgradeStatus').textContent, /Backups/)
})

test('checkout results that arrive after dismissal leave the bar closed', async t => {
  let resolve
  const f = fixture(t, {offer: {eligible: async () => true, checkout: () => new Promise(done => { resolve = done })}})
  await f.feedback.afterDownload()
  const pending = f.node('feedbackGetSolo').click()
  f.node('feedbackDismiss').click()
  resolve(false)
  await pending
  assert.equal(f.node('downloadFeedback').hidden, true)
  assert.equal(f.node('feedbackUpgradeStatus').textContent, '')
})

test('opening checkout closes the bar without prompting again on export', async t => {
  const f = fixture(t, {offer: {eligible: async () => true, checkout: async () => true}})
  await f.feedback.afterDownload()
  await f.node('feedbackGetSolo').click()
  await f.feedback.afterDownload()
  assert.equal(f.node('downloadFeedback').hidden, true)
  assert.equal(f.node('feedbackUpgrade').hidden, true)
})

test('QA keeps the original feedback bar and pricing link', async t => {
  let calls = 0
  const f = fixture(t, {qa: true, offer: {eligible: async () => { calls++; return true }}})
  f.feedback.afterDownload()
  assert.equal(calls, 0)
  assert.equal(f.node('downloadFeedback').hidden, false)
  assert.equal(f.node('feedbackUpgrade').hidden, true)
  assert.equal(f.node('plansLink').href, '/?from=writer&qa=1#pricing')
})
