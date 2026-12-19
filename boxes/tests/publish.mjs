import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Disk } from '../disk.mjs'
import { publish } from '../publish.mjs'

async function fixture(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-web-'))
  t.after(() => fs.rm(tmp, { recursive: true, force: true }))
  const box = path.join(tmp, 'box'),
    dest = path.join(tmp, 'out')
  await fs.mkdir(box)
  await fs.mkdir(dest)
  const disk = new Disk(box)
  async function add(name, text) {
    await fs.mkdir(path.dirname(path.join(box, name)), { recursive: true })
    await fs.writeFile(path.join(box, name), text)
  }
  async function build(...pages) {
    const { index } = await publish(disk, pages, dest)
    assert.equal(path.isAbsolute(index), true)
    const dir = path.dirname(index),
      files = await fs.readdir(dir)
    const read = (name) => fs.readFile(path.join(dir, name), 'utf8')
    return { dir, index, files, read }
  }
  return { box, dest, disk, add, build }
}

test('Export keeps wiki links, aliases, relative links, anchors and code without executing HTML', async (t) => {
  const { dest, add, build } = await fixture(t)
  await fs.writeFile(path.join(dest, 'index.html'), 'Existing')
  await add(
    'Start.md',
    [
      '---',
      'tags: private-metadata',
      '---',
      '# Begin',
      '[[Travel/Hello world#Next stop|Onward]] and [[Hello world]].',
      '[Visit](Travel/Hello%20world.markdown) [Site](https://example.org/)',
      '[Unsafe](javascript:alert(1)) ![tracker](https://tracker.example/test.png)',
      '',
      '\x60[[Keep this]]\x60',
      '',
      '<script>window.bad=true</script>',
      '',
      '- [x] done',
      '- [ ] later',
    ].join('\n'),
  )
  await add(
    'Travel/Hello world.markdown',
    '# Hello\n\n## Next stop\n\n[Back](../Start.md)\n\n[[Start|Go back]]',
  )
  const { files, read, dir } = await build('Start.md', 'Travel/Hello world.markdown', 'Start.md')
  const start = files.find((s) => s.startsWith('start-')),
    next = files.find((s) => s.startsWith('hello-world-'))
  assert.equal(files.length, 4)
  const first = await read(start),
    second = await read(next)
  assert.ok(first.includes('href="' + next + '#next-stop">Onward</a>'))
  assert.ok(first.includes('href="' + next + '">Visit</a>'))
  assert.ok(first.includes('href="' + next + '">Hello world</a>'))
  assert.ok(first.includes('href="https://example.org/"'))
  assert.ok(second.includes('id="next-stop"'))
  assert.ok(second.includes('href="' + start + '">Go back</a>'))
  assert.ok(second.includes('href="' + start + '">Back</a>'))
  assert.ok(first.includes('<code>[[Keep this]]</code>'))
  assert.match(first, /default-src 'none'/)
  assert.doesNotMatch(first, /javascript:|tracker\.example|<script|private-metadata/i)
  assert.ok(first.includes('☑') && first.includes('☐'))
  assert.equal(await fs.readFile(path.join(dest, 'index.html'), 'utf8'), 'Existing')
  const reordered = await build('Travel/Hello world.markdown', 'Start.md')
  assert.notEqual(dir, reordered.dir)
  assert.deepEqual(reordered.files, files)
  assert.equal(await read(start), first)
})

test('Only explicitly selected and referenced media are copied', async (t) => {
  const { add, build } = await fixture(t)
  await add('A.md', '![[pics/Cloud.png]]\n![Audio](song.wav)\n![[Other.png]]\n[[Private/Secrets|omit]]')
  await add('Private/Secrets.md', 'Do not include')
  await add('Other.png', 'Unselected file')
  await add('unused.jpg', 'Selected but not referenced')
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
    'base64',
  )
  await add('pics/Cloud.png', png)
  await add('song.wav', Buffer.from('RIFFxxxxWAVE'))
  const { read, files, dir } = await build('A.md', 'pics/Cloud.png', 'song.wav', 'unused.jpg')
  assert.equal(files.length, 5)
  const html = await read(files.find((s) => s.startsWith('a-')))
  assert.match(html, /<img loading="lazy" src="media-[a-f\d]+\.png"/)
  assert.match(html, /<audio controls preload="none" src="media-[a-f\d]+\.wav"/)
  assert.doesNotMatch(html, /Other\.png|Secrets|Private|Do not include/)
  assert.deepEqual(
    await fs.readFile(
      path.join(
        dir,
        files.find((s) => s.endsWith('.png')),
      ),
    ),
    png,
  )
  await add('pics/Cloud.png', '<svg onload="alert(1)"/>')
  await assert.rejects(build('A.md', 'pics/Cloud.png'), /Unexpected media/)
})

test('Hidden, private, draft, unsafe, linked or out-of-box inputs do not leave partial sites', async (t) => {
  const { add, box, dest, disk, build } = await fixture(t)
  await add('A.md', 'Hello')
  for (const [name, content] of [
    ['Private/Notes.md', 'sensitive'],
    ['sub/_private/Plan.md', 'sensitive'],
    ['.secret/Note.md', 'sensitive'],
    ['hidden.md', '---\nprivate: true\n---\nNote'],
    ['personal.md', '---\npublish: false\n---\nNote'],
    ['draft.md', '---\r\ndraft: "yes"\r\n---\r\nNote'],
    ['raw.html', '<html>'],
  ]) {
    await add(name, content)
    await assert.rejects(build('A.md', name))
  }
  await assert.rejects(build('../a.md'))
  await assert.rejects(build())
  await assert.rejects(publish(disk, ['A.md'], box), /outside the box/)
  if (process.platform !== 'win32') {
    await fs.symlink(path.join(box, 'A.md'), path.join(box, 'alias.md'))
    await assert.rejects(build('alias.md'))
  }
  assert.deepEqual(await fs.readdir(dest), [])
})
