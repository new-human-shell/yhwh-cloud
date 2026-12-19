import fs from 'node:fs/promises'
import path from 'node:path'
import { Marked } from 'marked'
import { digest } from './disk.mjs'
import { safePath } from './sync.mjs'

const css = `
:root{color-scheme:dark;--bg:#2d353b;--soft:#272e33;--rule:#414b50;--ink:#d3c6aa;--muted:#9da9a0;--green:#a7c080;--blue:#83c092}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:18px/1.72 system-ui,sans-serif;overflow-wrap:anywhere}
header,main,footer{width:min(42rem,90%);margin:auto}
header,footer{font:14px/1.5 system-ui,sans-serif;display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1.35rem 0;color:var(--muted)}
header{border-bottom:1px solid var(--rule)}footer{border-top:1px solid var(--rule)}
main{padding:clamp(1.5rem,6vw,4rem) 0}
h1,h2,h3,h4,h5,h6{line-height:1.23;letter-spacing:-.025em;scroll-margin:1.5em;text-wrap:balance;margin:1.5em 0 .55em}
h1{font:600 clamp(2rem,5vw,3rem)/1.15 Georgia,serif;color:var(--green)}
h2{color:#e69875}h3{color:#dbbc7f}main>:first-child{margin-top:0}
a{color:var(--blue);text-decoration-thickness:1px;text-underline-offset:.22em}
a:hover,a:focus-visible{color:#e69875}a:focus-visible{outline:2px solid currentColor}
header a,footer a,nav a{text-decoration:none}
nav a{display:flex;justify-content:space-between;align-items:center;gap:.6rem;border-top:1px solid var(--rule);padding:.85rem 0}
nav a:after{content:'↗';font-size:.9em;color:var(--muted)}
pre,code{background:var(--soft);border-radius:.25em;font: .9em/1.55 ui-monospace,monospace}
code{padding:.16em .3em}pre{overflow:auto;padding:1em}pre code{padding:0;font:inherit}
blockquote{margin:1.4rem 0;border-left:3px solid var(--green);padding-left:1.2rem}
img,video,audio{max-width:100%;height:auto;border-radius:.4rem}audio{height:3rem}
hr{border:none;border-top:1px solid var(--rule);margin:2.25rem auto}
table{display:block;overflow:auto;border-collapse:collapse}th,td{border:1px solid var(--rule);padding:.45rem .7rem}
th{background:var(--soft)}.missing{color:var(--muted)}::selection{background:#4c5c54}
`
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const slug = (s) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '') || 'section'
const note = /\.(?:md|markdown)$/i
const media = /\.(?:png|jpe?g|webp|gif|mp3|mp4|webm|ogg|wav)$/i
const isPrivate = (s) => s.split('/').some((part) => /^_?private$/i.test(part))

const markdown = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'wiki',
      level: 'inline',
      start: (src) => src.search(/!?\[\[/),
      tokenizer(src) {
        const m = /^(!?)\[\[([^\]\n]+)\]\]/.exec(src)
        if (m) return { type: 'wiki', raw: m[0], embed: !!m[1], target: m[2] }
      },
    },
  ],
})

function body(text, source) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!/^---[ \t]*\n/.test(text)) return text
  const header = /^---[ \t]*\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\n|$)/m.exec(text)
  if (!header) throw Error('Check the frontmatter in ' + source)
  // Omit all metadata, including tags and author details, from the site.
  const flags = header[1].replace(/["']/g, '')
  if (
    /^[ \t]*(?:(?:private|draft)\s*:\s*(?:true|yes|on|1)|publish(?:ed)?\s*:\s*(?:false|no|off|0)|visibility\s*:\s*private)\b/im.test(
      flags,
    )
  )
    throw Error('Remove the private or draft note from the selection: ' + source)
  return text.slice(header[0].length)
}

function wrapper(title, content, footer = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>${escape(title)}</title>
<link rel="stylesheet" href="everforest.css"></head><body>
<header><a href="index.html">☁︎ YHWH Cloud</a><a href="index.html">All notes</a></header>
<main dir="auto">${content}</main><footer>${footer}</footer></body></html>\n`
}

// Resolve only against the explicit selection. Never walk the box or open a
// path found in Markdown. A missing reference cannot pull in private files.
function resolver(files) {
  const lookup = new Map(),
    names = new Map()
  for (const file of files.values()) {
    for (const key of new Set([file.path, file.path.replace(note, '')])) {
      lookup.set(key, file)
      const base = path.posix.basename(key)
      names.set(base, names.has(base) ? null : file)
    }
  }
  return (from, href) => {
    let [target, fragment] = href.split('#', 2)
    try {
      target = decodeURIComponent(target)
      fragment = decodeURIComponent(fragment || '')
    } catch {
      return {}
    }
    if (!target) return { file: from, fragment }
    if (target.startsWith('//') || target.includes('\\') || isPrivate(target)) return {}
    const relative = path.posix.join(path.posix.dirname(from.path), target)
    const file = target.startsWith('/')
      ? lookup.get(target.slice(1))
      : lookup.get(relative) || lookup.get(target) || names.get(target)
    return { file, fragment }
  }
}

// Build HTML only from known token types. Neither raw HTML nor CSS from
// a note, snippet or remote server is executable on the published site.
function render(page, source, resolve) {
  const ids = new Map()
  function link(href, label, embed = false, wiki = false) {
    if (!wiki && !embed && /^https?:\/\//i.test(href)) {
      try {
        const url = new URL(href)
        if (!url.username && !url.password)
          return (
            '<a rel="noreferrer noopener" href="' +
            escape(url.href) +
            '">' +
            escape(label || url.host) +
            '</a>'
          )
      } catch {
        /* Keep the label. */
      }
    }
    const { file, fragment } = resolve(page, href)
    if (!file)
      return (
        '<span class="missing">' +
        escape(label || (embed ? 'Attachment omitted' : 'Unpublished note')) +
        '</span>'
      )
    const text = escape(label || file.title)
    if (file.kind !== 'note') {
      file.used = true
      if (embed) {
        if (file.kind === 'image') return '<img loading="lazy" src="' + file.name + '" alt="' + text + '">'
        return (
          '<' +
          file.kind +
          ' controls preload="none" src="' +
          file.name +
          '">' +
          text +
          '</' +
          file.kind +
          '>'
        )
      }
    }
    const anchor = fragment ? '#' + slug(fragment) : ''
    return '<a href="' + file.name + anchor + '">' + text + '</a>'
  }
  const list = (tokens) => tokens.map(token).join('')
  const tableRow = (cells, tag) =>
    '<tr>' + cells.map((c) => '<' + tag + '>' + list(c.tokens) + '</' + tag + '>').join('') + '</tr>'
  function token(t) {
    switch (t.type) {
      case 'space':
      case 'def':
        return ''
      case 'wiki': {
        const [href, label] = t.target.split('|', 2)
        return link(href.trim(), label?.trim(), t.embed, true)
      }
      case 'link':
      case 'image':
        return link(t.href, t.text, t.type === 'image')
      case 'heading': {
        const key = slug(t.text),
          count = (ids.get(key) || 0) + 1
        ids.set(key, count)
        const id = count === 1 ? key : key + '-' + count
        return '<h' + t.depth + ' id="' + id + '">' + list(t.tokens) + '</h' + t.depth + '>'
      }
      case 'code':
        return '<pre><code>' + escape(t.text) + '</code></pre>'
      case 'codespan':
        return '<code>' + escape(t.text) + '</code>'
      case 'br':
        return '<br>'
      case 'hr':
        return '<hr>'
      case 'list':
        return t.ordered
          ? '<ol start="' + Number(t.start) + '">' + list(t.items) + '</ol>'
          : '<ul>' + list(t.items) + '</ul>'
      case 'checkbox':
        return t.checked ? '☑ ' : '☐ '
      case 'table':
        return (
          '<table><thead>' +
          tableRow(t.header, 'th') +
          '</thead><tbody>' +
          t.rows.map((r) => tableRow(r, 'td')).join('') +
          '</tbody></table>'
        )
      case 'text':
        return t.tokens ? list(t.tokens) : escape(t.text)
      case 'paragraph':
      case 'list_item':
      case 'strong':
      case 'em':
      case 'del':
      case 'blockquote': {
        const tag = { paragraph: 'p', list_item: 'li' }[t.type] || t.type
        return '<' + tag + '>' + list(t.tokens) + '</' + tag + '>'
      }
      default:
        return escape(t.text ?? t.raw)
    }
  }
  const tokens = markdown.lexer(source)
  const title =
    tokens.find((t) => t.type !== 'space')?.type === 'heading' ? '' : '<h1>' + escape(page.title) + '</h1>'
  return title + list(tokens)
}

async function copyMedia(disk, file, dir) {
  const src = await disk.resolve(file.path)
  const target = path.join(dir, file.name)
  await fs.copyFile(src, target, fs.constants.COPYFILE_EXCL)
  const fd = await fs.open(target, 'r')
  const buf = Buffer.alloc(12)
  try {
    await fd.read(buf, 0, buf.length, 0)
  } finally {
    await fd.close()
  }
  const head = buf.toString('latin1')
  const valid = {
    png: head.startsWith('\x89PNG\r\n\x1a\n'),
    gif: /^GIF8[79]a/.test(head),
    jpg: head.startsWith('\xff\xd8\xff'),
    jpeg: head.startsWith('\xff\xd8\xff'),
    webp: head.startsWith('RIFF') && head.endsWith('WEBP'),
    wav: head.startsWith('RIFF') && head.endsWith('WAVE'),
    mp4: head.slice(4, 8) === 'ftyp',
    webm: head.startsWith('\x1a\x45\xdf\xa3'),
    ogg: head.startsWith('OggS'),
    mp3: head.startsWith('ID3') || (buf[0] === 255 && (buf[1] & 224) === 224),
  }
  if (!valid[file.ext]) throw Error('Unexpected media format: ' + file.path)
}

export async function publish(disk, paths, outputDir) {
  if (!Array.isArray(paths)) throw Error('Select notes to publish.')
  const files = new Map(),
    pages = []
  for (const source of new Set(paths)) {
    if (!safePath(source) || isPrivate(source) || (!note.test(source) && !media.test(source)))
      throw Error('Select only public Markdown notes and supported media.')
    const title = path.posix.basename(source).replace(note, '')
    // Keep permalinks stable when links or the order of the selection change.
    const id = digest(source).slice(0, 12)
    let file
    if (note.test(source)) {
      file = { kind: 'note', path: source, title, name: slug(title).slice(0, 40) + '-' + id + '.html' }
      pages.push(file)
    } else {
      const ext = path.posix.extname(source).slice(1).toLowerCase()
      const kind = ['mp4', 'webm'].includes(ext)
        ? 'video'
        : ['mp3', 'ogg', 'wav'].includes(ext)
          ? 'audio'
          : 'image'
      file = { kind, path: source, title, ext, name: 'media-' + id + '.' + ext }
    }
    files.set(source, file)
  }
  if (!pages.length) throw Error('Select at least one Markdown note.')
  const target = await fs.realpath(outputDir)
  const relative = path.relative(await fs.realpath(disk.root), target)
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)))
    throw Error('Choose an export folder outside the box to keep drafts out of sync.')
  const dir = await fs.mkdtemp(path.join(target, 'YHWH-Cloud-'))
  const write = (name, content) => fs.writeFile(path.join(dir, name), content, { flag: 'wx' })
  const resolve = resolver(files)
  const item = (page, prefix = '', suffix = '') =>
    page ? '<a href="' + page.name + '">' + prefix + escape(page.title) + suffix + '</a>' : '<span></span>'
  try {
    await write('everforest.css', css)
    for (const [i, page] of pages.entries()) {
      const { text } = await disk.read({ path: page.path })
      const content = render(page, body(text, page.path), resolve)
      await write(
        page.name,
        wrapper(page.title, content, item(pages[i - 1], '‹ ') + item(pages[i + 1], '', ' ›')),
      )
    }
    for (const file of files.values()) if (file.used) await copyMedia(disk, file, dir)
    const index = '<h1>Notes</h1><nav aria-label="Notes">' + pages.map((p) => item(p)).join('') + '</nav>'
    await write(
      'index.html',
      wrapper('Notes', index, pages.length + (pages.length === 1 ? ' note' : ' notes')),
    )
    return { index: path.join(dir, 'index.html') }
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true })
    throw error
  }
}
