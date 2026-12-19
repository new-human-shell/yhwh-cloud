import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { endpoint, parseListing } from '../dav.mjs'
import { digest } from '../disk.mjs'

const prefix = '/dav/Family%20notes/'
const listing = (rows) => '<D:multistatus xmlns:D="DAV:">' + rows.join('') + '</D:multistatus>'
function row(href, etag) {
  const props = etag
    ? '<D:getetag>' + etag + '</D:getetag>'
    : '<D:resourcetype><D:collection/></D:resourcetype>'
  return (
    '<D:response><D:href>' +
    href +
    '</D:href><D:propstat><D:prop>' +
    props +
    '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>'
  )
}

test('WebDAV scopes listings to the selected directory and requires file revisions', () => {
  const base = endpoint('https://notes.example' + prefix)
  for (const value of ['http://example.net/', 'https://u:p@example.net/', 'https://example.net/?token=x'])
    assert.throws(() => endpoint(value))
  const self = row(prefix)
  const items = parseListing(
    listing([self, row(prefix + 'a%23b.md', '"version"'), row(prefix + 'sub/')]),
    base,
  )
  assert.deepEqual(
    items.map((e) => [e.path, e.folder]),
    [
      ['a#b.md', false],
      ['sub', true],
    ],
  )
  assert.equal(items[0].rev, '"version"')
  for (const href of [
    'https://elsewhere.example' + prefix + 'file',
    '/dav/elsewhere/x',
    prefix + 'a%2Fb',
    prefix + 'x/y',
  ])
    assert.throws(() => parseListing(listing([self, row(href, '"v"')]), base))
  assert.throws(() => parseListing(listing([row(prefix + 'a', '"v"')]), base))
  assert.throws(() => parseListing(listing([self, row(prefix + 'a', 'W/"v"')]), base))
  assert.throws(() => parseListing('<!DOCTYPE doc>' + listing([self]), base))
})

test(
  'CLI merges disk and WebDAV across restarts using conditional writes and conflict copies',
  { timeout: 30000 },
  async (t) => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-sync-'))
    t.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 3 }))
    const local = path.join(home, 'local notes')
    await fs.mkdir(local)
    const note = 'tête #1.md',
      filename = path.join(local, note)
    const movie = Buffer.from([0, 255, 42, 0, 51])
    const remote = new Map([['movie.mp4', movie]])
    const revision = (data) => '"sha256:' + digest(data) + '"'
    const password = 'test only $ & : space',
      username = 'Abe'
    const auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
    let interrupted = false,
      rejectWrite = false
    const server = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      if (req.headers.authorization !== auth) return res.writeHead(401).end()
      if (!req.url.startsWith(prefix)) return res.writeHead(404).end()
      const name = decodeURIComponent(req.url.slice(prefix.length)),
        data = remote.get(name)
      if (req.method === 'PROPFIND' && !name && req.headers.depth === '1') {
        if (interrupted) return res.writeHead(503).end()
        return res
          .writeHead(207, { 'Content-Type': 'application/xml' })
          .end(
            listing([
              row(prefix),
              ...Array.from(remote, ([key, value]) => row(prefix + encodeURIComponent(key), revision(value))),
            ]),
          )
      }
      if (req.method === 'PUT') {
        if (
          rejectWrite ||
          (data ? req.headers['if-match'] !== revision(data) : req.headers['if-none-match'] !== '*')
        )
          return res.writeHead(412).end()
        const bytes = Buffer.concat(chunks)
        remote.set(name, bytes)
        return res.writeHead(201, { ETag: revision(bytes) }).end()
      }
      if (!data) return res.writeHead(404).end()
      if (req.headers['if-match'] !== revision(data)) return res.writeHead(412).end()
      if (req.method === 'GET') return res.writeHead(200, { ETag: revision(data) }).end(data)
      if (req.method === 'DELETE') {
        remote.delete(name)
        return res.writeHead(204).end()
      }
      res.writeHead(405).end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const url = 'http://127.0.0.1:' + server.address().port + prefix
    const cli = fileURLToPath(new URL('../yhwh-cloud-sync', import.meta.url))
    async function run(success = true) {
      const child = spawn(
        process.execPath,
        [cli, '--url', url, '--username', username, '--local', local, '--password-stdin'],
        {
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            NO_PROXY: '127.0.0.1',
            no_proxy: '127.0.0.1',
          },
          timeout: 10000,
        },
      )
      let out = '',
        err = ''
      child.stdout.on('data', (chunk) => (out += chunk))
      child.stderr.on('data', (chunk) => (err += chunk))
      child.stdin.end(password + '\n')
      const [code] = await once(child, 'close')
      assert.ok(!out.includes(password) && !err.includes(password))
      assert.equal(code, success ? 0 : 1, err + out)
      const status = JSON.parse(out.trim().split('\n').at(-1))
      assert.equal(status.state, success ? 'synced' : 'error', status.message)
    }
    await fs.writeFile(filename, 'from disk')
    await fs.writeFile(path.join(local, '.private'), 'local only')
    await run()
    assert.deepEqual(await fs.readFile(path.join(local, 'movie.mp4')), movie)
    assert.equal(remote.get(note).toString(), 'from disk')
    assert.equal(remote.has('.private'), false)
    await fs.writeFile(filename, 'offline edit')
    interrupted = true
    await run(false)
    interrupted = false
    rejectWrite = true
    await run(false)
    assert.equal(remote.get(note).toString(), 'from disk')
    assert.equal(await fs.readFile(filename, 'utf8'), 'offline edit')
    rejectWrite = false
    await run()
    assert.equal(remote.get(note).toString(), 'offline edit')
    await fs.writeFile(filename, 'local fork')
    remote.set(note, Buffer.from('remote fork'))
    await run()
    assert.equal(await fs.readFile(filename, 'utf8'), 'remote fork')
    const conflict = (await fs.readdir(local)).find((name) => name.includes('conflict'))
    assert.ok(conflict)
    assert.equal(await fs.readFile(path.join(local, conflict), 'utf8'), 'local fork')
    await fs.unlink(path.join(local, 'movie.mp4'))
    await run()
    assert.equal(remote.has('movie.mp4'), false)
    assert.equal(remote.get(conflict).toString(), 'local fork')
  },
)
