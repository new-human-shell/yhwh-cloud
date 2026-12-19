import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import { SaxesParser } from 'saxes'
import path from 'node:path'
import { atomic, digest, missing } from './disk.mjs'
import { reconcile, safePath } from './sync.mjs'

export function endpoint(value) {
  const url = new URL(value)
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('Use an HTTPS address without embedded credentials.')
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}
const encode = (rel) => rel.split('/').map(encodeURIComponent).join('/')
export function parseListing(xml, base) {
  const parser = new SaxesParser({ xmlns: true })
  const items = [],
    seen = new Set()
  let row,
    current,
    text = '',
    root = false
  parser.on('doctype', () => {
    throw Error('Invalid DAV document')
  })
  parser.on('opentag', (e) => {
    text = ''
    if (e.uri !== 'DAV:') return
    if (e.local === 'multistatus') root = true
    if (e.local === 'response') row = {}
    if (e.local === 'propstat') current = {}
    if (e.local === 'collection' && current) current.folder = true
  })
  parser.on('text', (s) => (text += s))
  parser.on('cdata', (s) => (text += s))
  parser.on('closetag', (e) => {
    if (e.uri !== 'DAV:' || !row) return
    if (e.local === 'href') row.href = text.trim()
    if (e.local === 'getetag' && current) current.rev = text.trim()
    if (e.local === 'status') (current || row).ok = /^HTTP\/\S+ 2\d\d\b/.test(text.trim())
    if (e.local === 'propstat') {
      if (current.ok) Object.assign(row, current)
      current = null
    }
    if (e.local === 'response') {
      if (!row.href || !row.ok) throw Error('Incomplete WebDAV response')
      const full = new URL(row.href, base)
      if (full.origin !== base.origin || full.search || full.hash || /%2f|%5c/i.test(full.pathname))
        throw Error('Invalid WebDAV path')
      const rel = decodeURIComponent(full.pathname).replace(/\/$/, '')
      const parent = decodeURIComponent(base.pathname)
      if (rel !== parent.slice(0, -1)) {
        const name = rel.slice(parent.length)
        if (!rel.startsWith(parent) || name.includes('/')) throw Error('Unexpected WebDAV entry')
        if (!name.startsWith('.')) {
          if (!safePath(name) || (!row.folder && !/^"[^"]+"$/.test(row.rev)))
            throw Error('Unsafe name or missing strong ETag: ' + name)

          if (seen.has(name)) throw Error('Repeated WebDAV entry')
          seen.add(name)
          items.push({ path: name, folder: !!row.folder, rev: row.rev })
        }
      } else {
        if (!row.folder || root === 'listed') throw Error('Invalid WebDAV collection')
        root = 'listed'
      }
      row = null
    }
  })
  parser.write(xml).close()
  if (root !== 'listed') throw Error('Incomplete WebDAV directory listing')
  return items
}
export class Dav {
  constructor({ url, username, password }, send = fetch) {
    this.base = endpoint(url)
    if (!username || username.includes(':') || !password) throw Error('Enter your username and password')
    this.auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
    this.send = send
  }
  async request(method, rel = '', headers = {}, body) {
    if (rel && !safePath(rel.replace(/\/$/, ''))) throw Error('Unsafe WebDAV path')
    const url = new URL(encode(rel), this.base)
    const response = await this.send(url, {
      method,
      body,
      duplex: 'half',
      redirect: 'error',
      signal: AbortSignal.timeout(method === 'PUT' || method === 'GET' ? 600000 : 60000),
      headers: { Authorization: this.auth, ...headers },
    })
    if (!response.ok && !(method === 'MKCOL' && response.status === 405)) {
      await response.body?.cancel()
      const why = {
        401: 'Sign in again',
        403: 'Permission denied',
        412: 'Revision changed. Retrying on next pass',
        413: 'File exceeds server limit',
      }[response.status]
      throw Error(why || method + ' failed (HTTP ' + response.status + ')')
    }
    return response
  }
  async list(dir = '') {
    const r = await this.request(
      'PROPFIND',
      dir,
      { Depth: '1', 'Content-Type': 'application/xml' },
      '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getetag/></D:prop></D:propfind>',
    )
    if (r.status !== 207) throw Error('Expected a WebDAV folder')
    return parseListing(await r.text(), new URL(encode(dir), this.base))
  }
  async remoteList() {
    const files = [],
      stack = ['']
    this.folders = new Set()
    while (stack.length) {
      const prefix = stack.pop()
      this.folders.add(prefix)
      for (const e of await this.list(prefix)) {
        if (e.folder) stack.push(prefix + e.path + '/')
        else files.push({ path: prefix + e.path, rev: e.rev })
      }
    }
    return files
  }
  async mkdirs(rel) {
    let parent = ''
    for (const dir of rel.split('/').slice(0, -1)) {
      parent += dir + '/'
      if (!this.folders.has(parent)) {
        await (await this.request('MKCOL', parent)).body?.cancel()
        this.folders.add(parent)
      }
    }
  }
}

export async function syncBox(disk, options, progress, send) {
  const dav = new Dav(options, send)
  const stateFile = path.join(
    disk.cache,
    'sync',
    digest(JSON.stringify([disk.root, dav.base.href, options.username])) + '.json',
  )
  const call = async (method, a) => {
    switch (method) {
      case 'remoteList':
        return dav.remoteList()
      case 'getState':
        return JSON.parse((await fs.readFile(stateFile, 'utf8').catch(missing)) || '{}')
      case 'putState':
        return atomic(stateFile, JSON.stringify(a.state))
      case 'upload': {
        await dav.mkdirs(a.path)
        const file = await disk.resolve(a.path)
        // Keep one inode for the full upload even if the editor replaces the path.
        const streamFile = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
        try {
          const stamp = await streamFile.stat()
          await disk.check(file, a.local)
          const current = await fs.lstat(file)
          if (!current.isFile() || current.dev !== stamp.dev || current.ino !== stamp.ino)
            throw Error('Local file replaced during upload')
          const res = await dav.request(
            'PUT',
            a.path,
            {
              ...(a.remote ? { 'If-Match': a.remote } : { 'If-None-Match': '*' }),
              'Content-Length': String(stamp.size),
              'Content-Type': 'application/octet-stream',
            },
            streamFile.createReadStream({ autoClose: false }),
          )
          await res.body?.cancel()
          const remote = res.headers.get('etag')
          if (!remote) throw Error('Server omitted upload revision')
          return { local: a.local, remote }
        } finally {
          await streamFile.close()
        }
      }
      case 'download': {
        const res = await dav.request('GET', a.path, { 'If-Match': a.remote })
        if (res.headers.get('etag') !== a.remote) throw Error('Remote file changed during sync')
        const { rev } = await disk.replace(a, res.body)
        return { local: rev, remote: a.remote }
      }
      case 'deleteRemote': {
        const file = await disk.resolve(a.path).catch(missing)
        if (file) await disk.check(file, null)
        await (await dav.request('DELETE', a.path, { 'If-Match': a.remote })).body?.cancel()
        return
      }
      case 'trash': {
        // Verify a missing listing before moving a note to recoverable trash.
        const response = await dav.send(new URL(encode(a.path), dav.base), {
          method: 'HEAD',
          redirect: 'error',
          headers: { Authorization: dav.auth },
          signal: AbortSignal.timeout(30000),
        })
        if (response.status !== 404) throw Error('Could not confirm deletion')
        return disk.trash(a)
      }
      default:
        return disk[method](a)
    }
  }
  // El and the desktop can both have the same directory open.
  // Serialize their reconciliation passes without blocking local editing.
  const lock = stateFile + '.lock'
  await fs.mkdir(path.dirname(lock), { recursive: true, mode: 0o700 })
  try {
    await fs.writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    const pid = Number(await fs.readFile(lock, 'utf8').catch(missing))
    let stale = false
    if (pid > 0) {
      try {
        process.kill(pid, 0)
      } catch (err) {
        stale = err.code === 'ESRCH'
      }
    } else {
      const stat = await fs.stat(lock).catch(missing)
      stale = stat && Date.now() - stat.mtimeMs > 30000
    }
    if (!stale) throw Error('Another YHWH process is syncing this folder. Retrying soon.')
    await fs.unlink(lock)
    await fs.writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
  }
  try {
    return await reconcile(call, progress)
  } finally {
    await fs.rm(lock, { force: true })
  }
}
