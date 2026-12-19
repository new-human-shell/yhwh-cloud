import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Disk, config, lines } from '../disk.mjs'
import { reconcile } from '../sync.mjs'
async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-local-'))
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  return home
}
test('search path order, writable PREFIX and byte-for-byte user mirror', async (t) => {
  const home = await fixture(t),
    user = path.join(home, '.config/yhwh-cloud'),
    prefix = path.join(home, 'selected')
  const dirs = ['one', 'two', 'selected'].map((p) => path.join(home, p, 'etc/yhwh-cloud'))
  for (const dir of [...dirs, user]) await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dirs[0], 'settings'), 'font-size\t18\nlive\tfalse\n')
  await fs.writeFile(path.join(dirs[1], 'settings'), 'font-size\t12\nline-width\t630\n')
  await fs.writeFile(path.join(user, 'settings'), 'font-size\t21\n')
  await fs.writeFile(path.join(dirs[2], 'settings'), 'font-size\t24\n')
  const cfg = await config(home, {
    PREFIX: prefix,
    PREFIXES: [path.join(home, 'one'), path.join(home, 'two')].join(path.delimiter),
  })
  assert.deepEqual(cfg.options, { 'font-size': '24', live: 'false', 'line-width': '630' })
  for (const name of ['boxes', 'secrets', 'settings']) {
    await cfg.write(name, 'first\n')
    await cfg.write(name, 'second\n')
  }
  await cfg.flush()
  for (const name of ['boxes', 'secrets', 'settings']) {
    const a = path.join(user, name),
      b = path.join(dirs[2], name)
    assert.equal(await fs.readFile(a, 'utf8'), 'second\n')
    assert.deepEqual(await fs.readFile(a), await fs.readFile(b))
    assert.ok((await fs.lstat(a)).isFile())
    assert.notEqual((await fs.stat(a)).ino, (await fs.stat(b)).ino)
  }
  assert.throws(() => lines({ x: 'a\nb' }))
})
test('two saves race on one revision, dotfiles stay private, symlinks cannot escape', async (t) => {
  const home = await fixture(t),
    root = path.join(home, 'box')
  await fs.mkdir(root)
  const disk = new Disk(root),
    p = 'Notes/日.md'
  const { rev } = await disk.write({ path: p, text: 'hello', local: null })
  const outcomes = await Promise.allSettled(
    ['one', 'two'].map((text) => disk.write({ path: p, local: rev, text })),
  )
  assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1)
  await disk.configure({ options: { live: 'false' } })
  assert.equal((await disk.settings()).options.live, 'false')
  assert.deepEqual(await disk.fastList(), [p])
  await fs.symlink(home, path.join(root, 'redirect'), 'dir')
  for (const path of ['../escape', 'redirect/escape', '.yhwh/rc', '.git/config', '/root', 'a\\b'])
    await assert.rejects(disk.write({ path, text: 'bad', local: null }))
  assert.deepEqual(
    (await disk.localList()).map((f) => f.path),
    [p],
  )
})
test('mass removals stop before deletion and interrupted inventories never propagate deletes', async () => {
  const prev = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [i + '.md', { local: 'l', remote: 'r' }]),
  )
  const methods = []
  const call = async (m) => {
    methods.push(m)
    if (m === 'getState') return prev
    if (m === 'localList') return []
    if (m === 'remoteList') return Object.keys(prev).map((path) => ({ path, rev: 'r' }))
  }
  await assert.rejects(reconcile(call), /deletion paused/)
  assert.equal(methods.includes('deleteRemote'), false)
  await assert.rejects(
    reconcile(async (m) => {
      if (m === 'remoteList') throw Error('offline')
      return call(m)
    }),
    /offline/,
  )
  assert.equal(methods.includes('trash'), false)
})
