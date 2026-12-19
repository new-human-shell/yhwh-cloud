import fs from 'node:fs/promises'
import { createReadStream, createWriteStream, constants } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import os from 'node:os'
import { safePath } from './sync.mjs'

export const digest = (value) => createHash('sha256').update(value).digest('hex')
const hashRev = (data) => 'sha256:' + digest(data)
export const cacheRoot = (home) => path.join(home || os.homedir(), '.cache', 'yhwh-cloud')
export const missing = (err) => {
  if (err.code !== 'ENOENT') throw err
}
const temp = (file) => path.join(path.dirname(file), '.yhwh-' + randomUUID() + '.tmp')
export async function atomic(file, bytes) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = temp(file)
  try {
    await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true })
    await fs.rename(tmp, file)
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

export function parseLines(text) {
  const fields = Object.create(null)
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([a-z0-9._-]+)[\t= ](.*)$/i)
    if (m) fields[m[1]] = m[2]
  }
  return fields
}
export function lines(fields) {
  return Object.entries(fields)
    .map(([k, v]) => {
      if (!/^[a-z0-9._-]+$/i.test(k) || /[\r\n\0]/.test(v)) throw Error('Invalid setting')
      return k + '\t' + v + '\n'
    })
    .join('')
}
const readLines = async (file) => parseLines((await fs.readFile(file, 'utf8').catch(missing)) ?? '')
async function plainDir(dir, create = false) {
  if (create)
    await fs.mkdir(dir, { mode: 0o700 }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
  if (!(await fs.lstat(dir)).isDirectory()) throw Error('Expected a real directory: ' + dir)
}
export async function config(home = os.homedir(), env = process.env) {
  const fallback = path.join(home, '.config', 'yhwh-cloud')
  const etc = (p) => path.join(p, 'etc', 'yhwh-cloud')
  const prefixes = (env.PREFIXES || '')
    .split(path.delimiter)
    .filter((p) => path.isAbsolute(p))
    .reverse()
    .map(etc)
  const preferred = env.PREFIX && path.isAbsolute(env.PREFIX) ? etc(env.PREFIX) : null
  let primary = fallback,
    readOrder = [...prefixes, fallback],
    mirror
  if (preferred && preferred !== fallback) {
    const exists = await fs.stat(preferred).catch(missing)
    if (exists) readOrder.push(preferred)
    try {
      await fs.access(exists ? preferred : env.PREFIX, constants.W_OK)
      await fs.mkdir(preferred, { recursive: true, mode: 0o700 })
      primary = preferred
      mirror = fallback
    } catch (e) {
      if (!['EACCES', 'EPERM', 'ENOENT', 'EROFS'].includes(e.code)) throw e
    }
  }
  let pending = Promise.resolve()
  const options = Object.assign(
    {},
    ...(await Promise.all(readOrder.map((dir) => readLines(path.join(dir, 'settings'))))),
  )
  // Mirror app-owned files only. Never follow a symlink to an unrelated config.
  const names = ['settings', 'boxes', 'secrets']
  const read = async (name) => {
    if (!names.includes(name)) throw Error('Unknown config file')
    for (const dir of [...new Set([...readOrder, primary])].reverse()) {
      if (dir !== fallback && dir !== preferred && name !== 'settings') continue
      const file = path.join(dir, name)
      if ((await fs.lstat(file).catch(missing))?.isFile()) return fs.readFile(file, 'utf8')
    }
    return ''
  }
  const write = async (name, text) => {
    if (!names.includes(name)) throw Error('Unknown config file')
    await atomic(path.join(primary, name), text)
    if (mirror)
      pending = pending
        .catch(() => {})
        .then(() => atomic(path.join(mirror, name), text))
        .catch((e) => console.warn('Config mirror failed:', e.message))
  }
  if (mirror)
    for (const name of names) {
      const content = await read(name)
      if (content) await write(name, content)
    }
  return { primary, options, read, write, flush: () => pending }
}

export class Disk {
  constructor(root, cache = cacheRoot()) {
    this.root = path.resolve(root)
    this.cache = cache
    this.memo = new Map()
    this.writing = Promise.resolve()
  }
  serialize(fn) {
    const p = this.writing.then(fn)
    this.writing = p.catch(() => {})
    return p
  }
  async resolve(rel, create = false, hidden = false) {
    if (
      !safePath(rel) &&
      !(hidden && (rel === '.yhwh/settings' || /^\.obsidian\/snippets\/[^/\\]+\.css$/i.test(rel)))
    )
      throw Error('Outside this box: ' + rel)
    await plainDir(this.root)
    const parts = rel.split('/')
    let dir = this.root
    for (const part of parts.slice(0, -1)) {
      dir = path.join(dir, part)
      await plainDir(dir, create)
    }
    const file = path.join(dir, parts.at(-1))
    const st = await fs.lstat(file).catch(missing)
    if (st && !st.isFile()) throw Error('Expected a regular file: ' + rel)
    return file
  }
  async rev(file) {
    const st = await fs.lstat(file, { bigint: true }).catch(missing)
    if (!st) return null
    if (!st.isFile()) throw Error('Unsafe entry')
    const key = [st.ino, st.ctimeNs, st.mtimeNs, st.size].join(':')
    const cached = this.memo.get(file)
    if (cached?.key === key) return cached.rev
    const hasher = createHash('sha256')
    for await (const chunk of createReadStream(file)) hasher.update(chunk)
    const rev = 'sha256:' + hasher.digest('hex')
    this.memo.set(file, { key, rev })
    return rev
  }
  async check(file, expect) {
    if ((await this.rev(file)) !== expect)
      throw Error('Changed on disk. Reopen or save a copy before replacing ' + path.basename(file))
  }
  fastList() {
    return this.localList(true)
  }
  async localList(fast = false) {
    const result = []
    const walk = async (prefix) => {
      const dir = path.join(this.root, prefix)
      await plainDir(dir)
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const rel = prefix + e.name
        if (e.name.startsWith('.') || e.isSymbolicLink()) continue
        if (!safePath(rel)) throw Error('Unsupported filename: ' + rel)
        if (e.isDirectory()) await walk(rel + '/')
        if (e.isFile()) {
          if (fast === true) {
            result.push(rel)
            continue
          }
          const rev = await this.rev(path.join(dir, e.name))
          if (rev) result.push({ path: rel, rev })
        }
      }
    }
    await walk('')
    return result
  }
  async read({ path: rel }) {
    const file = await this.resolve(rel)
    if ((await fs.stat(file)).size > 16 * 1024 ** 2)
      throw Error('Use an external editor for text over 16 MiB.')
    const data = await fs.readFile(file)
    return {
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data),
      rev: hashRev(data),
    }
  }
  async replace({ path: rel, local }, stream) {
    const file = await this.resolve(rel, true)
    const tmp = temp(file)
    try {
      await pipeline(stream, createWriteStream(tmp, { flags: 'wx', mode: 0o600, flush: true }))
      const rev = await this.rev(tmp)
      this.memo.delete(tmp)
      return await this.serialize(async () => {
        await this.check(file, local)
        if (local === null) {
          // Atomically refuse to replace another process's new note.
          await fs.link(tmp, file).catch(async (e) => {
            if (!['EPERM', 'EOPNOTSUPP', 'ENOSYS'].includes(e.code)) throw e
            await fs.copyFile(tmp, file, constants.COPYFILE_EXCL)
          })
        } else {
          await fs.chmod(tmp, (await fs.stat(file)).mode & 0o777)
          await fs.rename(tmp, file)
        }
        return { rev }
      })
    } finally {
      await fs.rm(tmp, { force: true })
    }
  }
  write(entry) {
    return this.replace(entry, [Buffer.from(entry.text)])
  }
  async duplicate({ path: rel, local, copy }) {
    const file = await this.resolve(rel)
    await this.check(file, local)
    return this.replace({ path: copy, local: null }, createReadStream(file))
  }
  async trash({ path: rel, local }) {
    return this.serialize(async () => {
      const file = await this.resolve(rel)
      const dir = path.join(this.root, '.trash')
      await plainDir(dir, true)
      await this.check(file, local)
      await fs.rename(
        file,
        path.join(dir, Date.now() + '-' + randomUUID().slice(0, 6) + '-' + path.basename(file)),
      )
    })
  }
  async rename(entry) {
    const result = await this.duplicate({ ...entry, copy: entry.to })
    await this.trash(entry)
    return result
  }
  async settings() {
    const file = await this.resolve('.yhwh/settings', true, true)
    const options = await readLines(file)
    const snippets = []
    const dir = path.join(this.root, '.obsidian', 'snippets')
    if (
      (await fs.lstat(path.dirname(dir)).catch(missing))?.isDirectory() &&
      (await fs.lstat(dir).catch(missing))?.isDirectory()
    ) {
      for (const name of (await fs.readdir(dir)).sort())
        if (name.endsWith('.css')) {
          const src = await this.resolve('.obsidian/snippets/' + name, false, true)
          snippets.push({ name, css: await fs.readFile(src, 'utf8') })
        }
    }
    return { options, snippets }
  }
  async configure({ options }) {
    return this.serialize(async () => {
      const file = await this.resolve('.yhwh/settings', true, true)
      await atomic(file, lines({ ...(await readLines(file)), ...options }))
    })
  }
}
