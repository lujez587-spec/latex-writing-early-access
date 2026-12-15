/** Single CLSI process. A slot belongs to the compile promise, not to the HTTP connection. */
export function makeQueue(Errors, slots = 2, capacity = 8, waitMs = 30000) {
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
  function start(item) {
    active.add(item.key)
    Promise.resolve().then(item.task).then(item.resolve, item.reject).finally(() => {
      active.delete(item.key)
      if (pending.length) {
        const next = pending[0]
        remove(next)
        start(next)
      }
    })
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
