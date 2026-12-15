/** Single CLSI process. A slot belongs to the compile promise, not to the HTTP connection. */
export function makeQueue(Errors, slots = 2, capacity = 8, waitMs = 30000, now = () => performance.now()) {
  const active = new Set()
  const pending = []
  const busy = () => new Errors.TooManyCompileRequestsError()
  const remove = item => {
    const index = pending.indexOf(item)
    if (index < 0) return false
    pending.splice(index, 1)
    clearTimeout(item.timer)
    return true
  }
  async function start(item) {
    active.add(item.key)
    try {
      // Keep the task asynchronous so a synchronous exception cannot disrupt dispatch.
      const result = await Promise.resolve().then(item.task)
      active.delete(item.key)
      item.resolve(result)
    } catch (error) {
      active.delete(item.key)
      item.reject(error)
    }
    while (pending.length) {
      const next = pending[0]
      remove(next)
      // Event-loop stalls can delay the timer until after this microtask.
      if (now() >= next.deadline) {
        next.reject(busy())
        continue
      }
      start(next)
      break
    }
  }
  return {
    run(key, task) {
      return new Promise((resolve, reject) => {
        if (active.has(key) || pending.some(i => i.key === key)) {
          return reject(new Errors.AlreadyCompilingError())
        }
        const item = { key, task, resolve, reject }
        if (active.size < slots) return start(item)
        if (pending.length >= capacity) return reject(busy())
        item.deadline = now() + waitMs
        pending.push(item)
        item.timer = setTimeout(() => {
          if (remove(item)) reject(busy())
        }, waitMs)
      })
    },
    cancel(key) {
      const item = pending.find(i => i.key === key)
      if (!item || !remove(item)) return false
      item.reject(Object.assign(new Error('cancelled while waiting'), { terminated: true }))
      return true
    },
    counts: () => ({ running: active.size, waiting: pending.length }),
  }
}
