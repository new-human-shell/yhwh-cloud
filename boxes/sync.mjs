// This module also runs inside Android's background WebView and React Native.
// Adapters must reject partial listings, enforce revisions before mutations,
// and scope state to (local directory, authenticated account, remote URL).
export function safePath(path) {
  return (
    typeof path === 'string' &&
    path
      .split('/')
      .every(
        (s) =>
          s &&
          !s.startsWith('.') &&
          !/[\\:\x00-\x1f\x7f]/.test(s) &&
          !/[ .]$/.test(s) &&
          !/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i.test(s),
      )
  )
}

function index(entries) {
  const map = new Map()
  for (const { path, rev } of entries) {
    if (!safePath(path) || !rev || map.has(path)) throw new Error('Incomplete or unsafe listing: ' + path)
    map.set(path, rev)
  }
  return map
}

export async function reconcile(call, onProgress = () => {}) {
  const [left, right, previous] = await Promise.all([
    call('localList', {}),
    call('remoteList', {}),
    call('getState', {}),
  ])
  const L = index(left),
    R = index(right)
  const state = Object.assign(Object.create(null), previous)
  const paths = new Set([...L.keys(), ...R.keys(), ...Object.keys(state)])
  const changes = [],
    removals = []
  for (const path of paths) {
    if (!safePath(path)) throw new Error('Bad sync state')
    const old = state[path],
      local = L.get(path) ?? null,
      remote = R.get(path) ?? null
    if (old && local === old.local && remote === old.remote) continue
    const entry = { path, local, remote }
    // Edit beats delete. Defer destructive operations until all copies succeed.
    if (old && ((!local && remote === old.remote) || (!remote && local === old.local))) {
      removals.push(entry)
    } else changes.push(entry)
  }
  const total = changes.length + removals.length
  let done = 0,
    dirty = 0,
    conflicts = 0
  const errors = []
  const checkpoint = async () => {
    if (dirty) await call('putState', { state })
    dirty = 0
  }
  for (const entry of [...changes, ...removals]) {
    const { path, local, remote } = entry,
      old = state[path]
    if (errors.length && removals.includes(entry)) break
    onProgress({ done, total, path })
    try {
      let pair
      if (removals.includes(entry)) {
        // Never turn a missing mount or account permission change into a mass delete.
        if (removals.length >= 5 && removals.length * 2 >= paths.size)
          throw new Error('Large deletion paused. Check both folders before reconnecting.')
        await call(local ? 'trash' : 'deleteRemote', entry)
      } else if (local || remote) {
        const same = local && remote && local.startsWith('sha256:') && remote === '"' + local + '"'
        if (same) pair = { local, remote }
        else if (!remote || (local && old?.remote === remote)) pair = await call('upload', entry)
        else {
          if (local && old?.local !== local) {
            const ext = path.lastIndexOf('.') > path.lastIndexOf('/') ? path.lastIndexOf('.') : path.length
            const copy =
              path.slice(0, ext) +
              ' (conflict ' +
              new Date().toISOString().replace(/[.:]/g, '-') +
              ')' +
              path.slice(ext)
            await call('duplicate', { path, local, copy })
            conflicts++
          }
          pair = await call('download', entry)
        }
        if (!pair?.local || !pair?.remote) throw new Error('Missing revision after transfer')
      }
      if (pair) state[path] = pair
      else delete state[path]
      dirty++
    } catch (e) {
      errors.push(path + ' — ' + (e.message || e))
      if (errors.length >= 4) break
    }
    if (dirty >= 20) await checkpoint()
    done++
  }
  await checkpoint()
  if (errors.length) throw new Error(errors.join('\n'))
  onProgress({ done, total, conflicts })
  return { done, total, conflicts }
}
