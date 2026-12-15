import test from 'node:test'
import assert from 'node:assert/strict'
import { makeQueue } from '../image/queue.mjs'
class TooManyCompileRequestsError extends Error {}
class AlreadyCompilingError extends Error {}
const errors = { TooManyCompileRequestsError, AlreadyCompilingError }
const tick = () => new Promise(r => setImmediate(r))
test('two jobs run, eight wait FIFO, excess rejected, cancellation frees space', async () => {
  const q = makeQueue(errors)
  const order = []
  const release = []
  const add = key => q.run(key, () => new Promise(r => {
    order.push(key)
    release.push(r)
  }))
  const jobs = Array.from({length:10}, (_, i) => add(i))
  await tick()
  assert.deepEqual(order, [0,1])
  assert.deepEqual(q.counts(), {running:2,waiting:8})
  await assert.rejects(add(11), TooManyCompileRequestsError)
  await assert.rejects(add(9), AlreadyCompilingError)
  await assert.rejects(add(1), AlreadyCompilingError)
  assert.equal(q.cancel(3), true)
  await assert.rejects(jobs[3], {terminated:true})
  jobs[3] = add(12)
  for (let i=0;i<10;i++) { release.shift()(); await tick() }
  await Promise.all(jobs)
  assert.deepEqual(order, [0,1,2,4,5,6,7,8,9,12])
  assert.deepEqual(q.counts(), {running:0,waiting:0})
})
test('expired waiter never starts, exceptions release slot', async () => {
  const q = makeQueue(errors, 1, 1, 15)
  let unlock
  const first = q.run(1, () => new Promise(r => {unlock=r}))
  let called = false
  await assert.rejects(q.run(2, () => { called = true }), TooManyCompileRequestsError)
  unlock()
  await first
  await tick()
  assert.equal(called, false)
  await assert.rejects(q.run(3, () => { throw Error('failed') }))
  await tick()
  assert.equal(await q.run(4, () => 42), 42)
})
test('reusing a key immediately after fulfillment or rejection needs no extra tick', async () => {
  const q = makeQueue(errors, 1)
  assert.equal(await q.run('key', () => 1), 1)
  assert.deepEqual(q.counts(), {running:0, waiting:0})
  await assert.rejects(q.run('key', () => { throw Error('test') }), /test/)
  assert.equal(await q.run('key', () => 2), 2)
})
test('dispatch skips expired entries even when timer callbacks have not run', async () => {
  let clock = 0
  const q = makeQueue(errors, 1, 3, 30000, () => clock)
  const first = q.run('a', () => 1)
  const expired = q.run('b', () => assert.fail('expired task ran'))
  clock = 100
  const live = q.run('c', () => 3)
  clock = 30000
  await assert.rejects(expired, TooManyCompileRequestsError)
  assert.deepEqual(await Promise.all([first, live]), [1, 3])
})
