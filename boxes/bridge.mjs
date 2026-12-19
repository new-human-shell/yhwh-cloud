import { reconcile } from './sync.mjs'
export const desktop = window.yhwhDesktop
const pending = new Map()
let serial = 0
window.yhwhReply = (id, value, error) => {
  const p = pending.get(id)
  pending.delete(id)
  if (error) p?.reject(new Error(error))
  else p?.resolve(value)
}
export function call(method, args = {}) {
  if (desktop) return desktop.call(method, args)
  if (method === 'connect' && running.has(args.boxId))
    return Promise.reject(new Error('Wait for this sync to finish before switching servers.'))
  return new Promise((resolve, reject) => {
    const id = ++serial
    pending.set(id, { resolve, reject })
    window.YhwhAndroid.call(JSON.stringify({ id, method, args }))
  })
}
const running = new Map()
export async function androidSync(b, report) {
  if (running.has(b.id)) return running.get(b.id)
  const { id: boxId, url, username } = b
  const task = (async () => {
    try {
      report({ boxId, state: 'syncing', message: 'Checking both folders' })
      const result = await reconcile(
        (method, a) => call(method, { ...a, boxId, url, username }),
        (p) => report({ ...p, boxId, state: 'syncing', message: p.path || 'Finishing' }),
      )
      report({
        ...result,
        boxId,
        state: 'synced',
        message: result.conflicts ? result.conflicts + ' conflict copies saved' : 'Up to date',
      })
    } catch (e) {
      report({ boxId, state: 'error', message: e.message })
    } finally {
      running.delete(boxId)
    }
  })()
  running.set(boxId, task)
  return task
}
