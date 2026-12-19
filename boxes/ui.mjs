import { desktop, call, androidSync } from './bridge.mjs'
import { edit, format, preview } from './editor.mjs'
import { safePath } from './sync.mjs'

const $ = (s) => document.querySelector(s)
const esc = (t) =>
  String(t ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const icon = (name) => ICONS[name] || ''
const btn = (action, glyph, label, value = '', extra = '') =>
  '<button type="button" class="icon ' +
  extra +
  '" title="' +
  esc(label) +
  '" aria-label="' +
  esc(label) +
  '" data-act="' +
  action +
  '" data-v="' +
  esc(value) +
  '">' +
  icon(glyph) +
  '</button>'
const row = (act, glyph, label, v = '', trailing = '', cls = '') =>
  '<button type="button" class="row ' +
  cls +
  '" data-act="' +
  act +
  '" data-v="' +
  esc(v) +
  '">' +
  icon(glyph) +
  '<span>' +
  esc(label) +
  '</span>' +
  trailing +
  '</button>'
const mobile = () => matchMedia('(max-width:760px)').matches
const base = (p) => p.split('/').pop().replace(/\.md$/i, '')
const parent = (p) => p.slice(0, p.lastIndexOf('/') + 1)
const md = (p) =>
  /\.(md|markdown|txt|mdx|yml|yaml|css|js|json|csv|html|xml|py|sh|ts|tex|org|toml|ini|rs|c|h)$/i.test(p)
const glyph = (p) =>
  md(p)
    ? 'file-text'
    : /\.(png|gif|webp|avif|jpe?g)$/i.test(p)
      ? 'image'
      : /\.(webm|mp4)$/i.test(p)
        ? 'film'
        : /\.(mp3|wav|m4a|ogg)$/i.test(p)
          ? 'music'
          : 'file'
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const brand = '<span class="name" lang="phn" dir="rtl">𐤉𐤄𐤅𐤄</span>'
let boot,
  box,
  files = [],
  options = {},
  snippets = {},
  doc,
  editor,
  tabs = [],
  history = [],
  cursor = -1,
  reading = false,
  mode = 'files',
  detail = 'outline',
  status = {},
  filter = '',
  collapsed = new Set(),
  bookmarks = [],
  modal = '',
  section = '',
  saveTimer,
  saveJob,
  toastTimer,
  epoch = 0
let transition = Promise.resolve()
const serial = (fn) => {
  const result = transition.then(fn)
  transition = result.catch(() => {})
  return result
}
const invoke = (method, args = {}) => call(method, { boxId: box.id, ...args })
const cloud = () => !!box?.url
const online = () => (cloud() ? 'Exodus' : 'Genesis')
const notes = () => files.filter(md)
const store = (key, data) => localStorage.setItem(box.id + ':' + key, JSON.stringify(data))
const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(box.id + ':' + key)) ?? fallback
  } catch {
    return fallback
  }
}
const guard =
  (fn) =>
  (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch(problem)
function problem(e) {
  if (dlg.open) {
    let error = dlg.querySelector('.dialog-error')
    if (!error) {
      error = document.createElement('p')
      error.className = 'dialog-error'
      error.setAttribute('role', 'alert')
      const place =
        dlg.querySelector('.buttons') || dlg.querySelector('section header') || dlg.firstElementChild
      place.after(error)
    }
    error.textContent = e.message || String(e)
    error.scrollIntoView({ block: 'nearest' })
  } else toast(e.message || String(e), true)
}
function toast(msg, error = false) {
  clearTimeout(toastTimer)
  const el = $('#toast')
  el.textContent = msg
  el.hidden = false
  el.className = error ? 'error' : ''
  toastTimer = setTimeout(() => (el.hidden = true), error ? 8000 : 3200)
}
const paneActions = [
  ['files', 'files', 'Files'],
  ['search', 'search', 'Search'],
  ['stars', 'bookmark', 'Bookmarks'],
]
const extras = [
  ['backlinks', 'link-2', 'Backlinks'],
  ['outline', 'list', 'Outline'],
  ['tags', 'tags', 'Tags'],
]
const tools = [
  ['undo', 'undo-2'],
  ['redo', 'redo-2'],
  ['link', 'link-2'],
  ['heading', 'heading-1'],
  ['bold', 'bold'],
  ['italic', 'italic'],
  ['todo', 'list-todo'],
  ['list', 'list'],
  ['quote', 'quote'],
  ['code', 'code'],
]
const commands = [
  ['new', 'square-pen', 'New note', 'N'],
  ['quick', 'search', 'Quick switcher', 'O'],
  ['today', 'calendar-days', 'Daily note'],
  ['attach', 'paperclip', 'Add attachment'],
  ['read', 'book-open', 'Toggle reading view', 'E'],
  ['star', 'bookmark', 'Toggle bookmark'],
  ['rename', 'file-pen-line', 'Rename or move'],
  ['delete', 'trash-2', 'Move to trash'],
  ['boxes', 'boxes', 'Switch box'],
  ['sync', 'cloud', 'Sync'],
  ['publish', 'globe', 'Publish'],
  ['settings', 'settings', 'Settings', ','],
]
$('#app').innerHTML =
  '<aside id="rail"><button class="brand" title="YHWH Cloud" data-act="boxes"><img src="icon.png" alt="YHWH"></button>' +
  [
    ['quick', 'search', 'Quick switcher'],
    ['new', 'square-pen', 'New note'],
    ['today', 'calendar-days', 'Daily note'],
    ['commands', 'command', 'Commands'],
    ['attach', 'paperclip', 'Add attachment'],
  ]
    .map((x) => btn(...x))
    .join('') +
  '<i></i>' +
  btn('boxes', 'boxes', 'Switch box') +
  btn('settings', 'settings', 'Settings') +
  '</aside>' +
  '<div id="shade" data-act="dismiss"></div><aside id="left"><header>' +
  paneActions.map(([id, g, name]) => btn('pane', g, name, id)).join('') +
  '<i></i>' +
  btn('left', 'panel-left', 'Toggle file explorer') +
  '</header><div id="nav"></div><div id="tree"></div><footer id="boxbar"></footer></aside>' +
  '<main><header id="tabs"></header><header id="bar"></header><div id="sheet"></div><div id="format">' +
  tools.map(([act, g]) => btn('format', g, act, act)).join('') +
  '</div><footer id="status"></footer></main>' +
  '<aside id="right"><header>' +
  extras.map(([id, g, name]) => btn('detail', g, name, id)).join('') +
  '<i></i>' +
  btn('right', 'panel-right', 'Toggle details') +
  '</header><div id="info"></div></aside>' +
  '<div id="toast" role="status" hidden></div><dialog></dialog>'
const app = $('#app'),
  dlg = $('dialog')
const heading = (s) => '<div class="label">' + esc(s) + '</div>'
function drawers(close = true) {
  if (close && mobile()) app.classList.remove('show-left', 'show-right')
}
function toggle(side) {
  if (mobile()) app.classList.remove('show-' + (side === 'left' ? 'right' : 'left'))
  app.classList.toggle((mobile() ? 'show-' : 'hide-') + side)
}
function openPane(id) {
  mode = id
  filter = ''
  app.classList.remove('hide-left', 'show-right')
  if (mobile()) app.classList.add('show-left')
  nav()
}
function nav() {
  const f = mode === 'search'
  $('#nav').innerHTML = f
    ? '<input type="search" id="search" placeholder="Search notes" aria-label="Search notes" value="' +
      esc(filter) +
      '">'
    : '<div class="smalltools">' +
      (mode === 'files'
        ? btn('new', 'file-plus-2', 'New note') +
          btn('folder', 'folder-plus', 'New folder') +
          btn('collapse', 'chevrons-down-up', 'Collapse folders')
        : '') +
      btn('refresh', 'refresh-cw', 'Refresh files') +
      '</div>'
  $('#boxbar').innerHTML =
    row('boxes', 'box', box.name, '', icon('chevrons-up-down')) +
    btn('sync', 'cloud', online()) +
    btn('settings', 'settings', 'Settings')
  for (const el of document.querySelectorAll('[data-act=pane]'))
    el.classList.toggle('chosen', el.dataset.v === mode)
  if (f) {
    $('#search').oninput = (e) => {
      filter = e.target.value
      tree()
    }
    $('#search').focus()
  }
  tree()
}
function fileRow(p, depth = 0, summary = '') {
  return (
    '<div style="--depth:' +
    depth +
    '">' +
    row(
      'open',
      glyph(p),
      base(p),
      p,
      summary ? '<small>' + esc(summary) + '</small>' : '',
      doc?.path === p ? 'current' : '',
    ) +
    '</div>'
  )
}
let searchSerial = 0
async function tree() {
  const run = ++searchSerial,
    el = $('#tree')
  if (mode === 'search') {
    const query = filter.toLocaleLowerCase(),
      matches = files.filter((p) => p.toLocaleLowerCase().includes(query))
    el.innerHTML = matches
      .slice(0, 300)
      .map((p) => fileRow(p))
      .join('')
    if (!query) return
    const body = notes().filter((p) => !p.toLocaleLowerCase().includes(query))
    for (let i = 0; i < body.length; i += 6) {
      if (run !== searchSerial) return
      const hits = await Promise.all(
        body.slice(i, i + 6).map(async (p) => {
          const text = (await invoke('read', { path: p }).catch(() => ({ text: '' }))).text
          const at = text.toLocaleLowerCase().indexOf(query)
          return at < 0 ? '' : fileRow(p, 0, text.slice(Math.max(0, at - 14), at + 34))
        }),
      )
      if (run !== searchSerial) return
      el.insertAdjacentHTML('beforeend', hits.join(''))
    }
    if (!el.children.length) el.innerHTML = heading('No matches')
    return
  }
  if (mode === 'stars') {
    el.innerHTML =
      bookmarks
        .filter((p) => files.includes(p))
        .map((p) => fileRow(p))
        .join('') || heading('No bookmarks yet')
    return
  }
  const root = { dirs: new Map(), items: [] }
  for (const p of files) {
    let at = root
    for (const dir of p.split('/').slice(0, -1)) {
      if (!at.dirs.has(dir)) at.dirs.set(dir, { dirs: new Map(), items: [] })
      at = at.dirs.get(dir)
    }
    at.items.push(p)
  }
  function render(node, prefix = '', depth = 0) {
    let html = ''
    for (const [dir, children] of node.dirs) {
      const rel = prefix + dir,
        closed = collapsed.has(rel)
      html +=
        '<div style="--depth:' +
        depth +
        '">' +
        row('dir', closed ? 'chevron-right' : 'chevron-down', dir, rel) +
        '</div>'
      if (!closed) html += render(children, rel + '/', depth + 1)
    }
    return html + node.items.map((p) => fileRow(p, depth)).join('')
  }
  el.innerHTML = render(root) || row('new', 'plus', 'Create a note')
}
function chrome() {
  const p = doc?.path || ''
  document.title = (p ? base(p) + ' · ' : '') + box.name + ' — YHWH Cloud'
  $('#tabs').innerHTML =
    btn('left', 'panel-left', 'Show files', '', 'onlyclosed') +
    '<nav>' +
    tabs
      .map(
        (t) =>
          '<div class="tab ' +
          (t === p ? 'selected' : '') +
          '">' +
          row('open', glyph(t), base(t), t) +
          btn('closeTab', 'x', 'Close tab', t) +
          '</div>',
      )
      .join('') +
    btn('quick', 'plus', 'Open a tab') +
    '</nav>' +
    btn('right', 'panel-right', 'Show details', '', 'onlyclosed')
  $('#tabs .selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  $('#bar').innerHTML =
    btn('left', 'panel-left', 'Files', '', 'phone') +
    btn('back', 'arrow-left', 'Back', '', 'wide') +
    btn('forward', 'arrow-right', 'Forward', '', 'wide') +
    '<button class="crumb" data-act="quick">' +
    esc(parent(p).replaceAll('/', ' / ')) +
    '<strong>' +
    esc(p ? base(p) : box.name) +
    '</strong></button>' +
    (doc && md(p)
      ? btn('read', reading ? 'pencil-line' : 'book-open', reading ? 'Edit note' : 'Reading view')
      : '') +
    btn('commands', 'ellipsis', 'More actions')
  $('#format').hidden = !doc || reading || !md(p)
  for (const el of document.querySelectorAll('#tree [data-act=open]'))
    el.classList.toggle('current', el.dataset.v === p)
  renderStatus()
  info()
}
function renderStatus() {
  if (!box) return
  const s = status[box.id] || {},
    state = cloud() ? s.state || 'syncing' : 'local'
  const glyph = { syncing: 'refresh-cw', error: 'cloud-alert', local: 'cloud-off', synced: 'check-check' }[
    state
  ]
  const msg = state === 'local' ? 'Local only' : s.message || 'Checking for changes'
  const count = doc?.text?.match(/\S+/g)?.length || 0
  $('#status').innerHTML =
    '<button class="identity" data-act="boxes">' +
    brand +
    '<span>' +
    online() +
    '</span></button>' +
    btn('back', 'arrow-left', 'Back', '', 'phone') +
    btn('forward', 'arrow-right', 'Forward', '', 'phone') +
    btn('new', 'plus', 'New note', '', 'phone') +
    btn('quick', 'search', 'Quick switcher', '', 'phone') +
    btn('right', 'list', 'Outline and backlinks', '', 'phone') +
    '<i></i><span class="wide">' +
    (doc?.dirty
      ? 'Saving…'
      : doc && md(doc.path)
        ? count.toLocaleString() + ' words　' + doc.text.length.toLocaleString() + ' characters'
        : '') +
    '</span>' +
    (state === 'syncing' && s.total ? '<small>' + s.done + '/' + s.total + '</small>' : '') +
    btn('sync', glyph, msg, '', state)
}
let infoSerial = 0
async function info() {
  const run = ++infoSerial,
    el = $('#info')
  for (const b of document.querySelectorAll('[data-act=detail]'))
    b.classList.toggle('chosen', b.dataset.v === detail)
  const title = heading(extras.find((x) => x[0] === detail)[2]),
    text = doc?.text || ''
  if (detail === 'outline') {
    const rows = Array.from(
      text.matchAll(/^(#{1,6})\s+(.+)$/gm),
      (m) => '<div style="--depth:' + (m[1].length - 1) + '">' + row('jump', '', m[2], m.index) + '</div>',
    )
    el.innerHTML = title + (rows.join('') || '<p>Headings in this note appear here.</p>')
    return
  }
  if (detail === 'tags') {
    const tags = [...new Set(text.match(/(?<!\S)#[\p{L}\d_/-]+/gu) || [])]
    el.innerHTML =
      title + (tags.map((t) => row('find', 'tags', t, t)).join('') || '<p>No tags in this note.</p>')
    return
  }
  el.innerHTML = title
  if (!doc) return
  const list = notes().filter((p) => p !== doc.path),
    target = base(doc.path).toLowerCase()
  for (let i = 0; i < list.length; i += 5) {
    if (run !== infoSerial) return
    const hits = await Promise.all(
      list.slice(i, i + 5).map(async (path) => {
        const note = await invoke('read', { path }).catch(() => null)
        return note &&
          [...note.text.matchAll(/\[\[([^\]|#]+)/g)].some((m) => base(m[1]).toLowerCase() === target)
          ? fileRow(path)
          : ''
      }),
    )
    if (run === infoSerial) el.insertAdjacentHTML('beforeend', hits.join(''))
  }
  if (run === infoSerial && el.children.length === 1) el.innerHTML += '<p>No links to this note yet.</p>'
}
let infoTimer, statTimer, syncTimer
function update(text) {
  doc.text = text
  doc.dirty = true
  clearTimeout(saveTimer)
  saveTimer = setTimeout(guard(flush), 160)
  clearTimeout(infoTimer)
  infoTimer = setTimeout(info, 400)
  clearTimeout(statTimer)
  statTimer = setTimeout(renderStatus, 100)
}
async function flush() {
  clearTimeout(saveTimer)
  if (saveJob) await saveJob
  if (!doc?.dirty) return
  const note = doc
  saveJob = (async () => {
    while (note.dirty) {
      const { text, path, rev: local } = note
      try {
        const result = await invoke('write', { path, text, local })
        note.rev = result.rev
      } catch (e) {
        // Never discard a dirty buffer just because an external edit arrived.
        const copy = path.replace(/(\.[^./]+)?$/, (_, ext) => ' (recovered ' + Date.now() + ')' + (ext || ''))
        const result = await invoke('write', { path: copy, text, local: null })
        note.path = copy
        note.rev = result.rev
        files.push(copy)
        tabs.push(copy)
        tree()
        chrome()
        toast('The original changed. Saved your edits in ' + copy, true)
      }
      note.dirty = note.text !== text
    }
    renderStatus()
    if (cloud()) {
      if (status[box.id]?.state !== 'syncing')
        report({ boxId: box.id, state: 'syncing', message: 'Saved locally. Waiting to upload.' })
    }
    if (cloud() && !desktop) {
      clearTimeout(syncTimer)
      syncTimer = setTimeout(() => syncNow(box), 1400)
    }
  })()
  try {
    await saveJob
  } finally {
    saveJob = null
  }
}
function report(s) {
  status[s.boxId] = s
  if (s.boxId !== box?.id) return
  renderStatus()
  if (s.conflicts) toast(s.message)
  if (s.state === 'synced' && s.total) guard(refresh)()
  if (modal === 'settings' && section === 'sync' && $('#syncnote')) $('#syncnote').textContent = s.message
}
function syncNow(b) {
  if (!b?.url) return
  return desktop ? call('sync', { boxId: b.id }) : androidSync(b, report)
}
function resolveNote(p) {
  const rel = p.split('#')[0].replace(/^\.\//, '')
  const path = files.find((f) => f === rel || f === parent(doc?.path || '') + rel || f === rel + '.md')
  return path || files.find((f) => base(f).toLowerCase() === base(rel).toLowerCase())
}
async function link(p) {
  if (/^https?:\/\//i.test(p)) return invoke('openWeb', { url: p })
  const found = resolveNote(p)
  if (found) return open(found)
  if (p.startsWith('#')) return
  const name = p.split('#')[0]
  if (safePath(name)) dialogInput('Create linked note', name, 'create')
}
function media(p) {
  return invoke('attachment', { path: resolveNote(p) || p })
}
async function paint() {
  editor?.destroy()
  editor = null
  const sheet = $('#sheet')
  sheet.innerHTML = ''
  if (!doc) {
    sheet.innerHTML =
      '<div id="welcome"><div class="mountain"></div><section>' +
      brand +
      '<h1>' +
      esc(box.name) +
      '</h1><p>' +
      (cloud() ? 'Mo. The b*sh is burning.' : 'Ah! There you are. Hey Abe, can I stay with you for a bit?') +
      '</p>' +
      row('new', 'square-pen', 'New note', '', '<kbd>Ctrl N</kbd>') +
      row('choose', 'folder-open', 'Open a folder as a box') +
      row('sync', 'cloud', cloud() ? 'Sync settings' : 'Connect to a cloud') +
      row('web', 'globe', 'Open in browser') +
      '</section></div>'
  } else {
    const path = doc.path,
      title = document.createElement('button')
    title.className = 'note-title'
    title.textContent = base(path)
    title.dataset.act = 'rename'
    title.title = 'Rename or move'
    sheet.append(title)
    const body = document.createElement('article')
    sheet.append(body)
    if (md(path)) {
      if (reading) await preview(body, doc.text, guard(link), media)
      else editor = edit(body, doc.text, options, { save: update, link: guard(link), notes })
    } else {
      const type = { image: 'img', film: 'video', music: 'audio' }[glyph(path)]
      if (type) {
        const el = document.createElement(type)
        el.controls = true
        el.className = 'media'
        el.src = await media(path)
        body.append(el)
      } else body.textContent = 'This file is on disk. Open it in its usual app.'
    }
  }
  sheet.scrollTop = 0
  chrome()
}
async function show(path, record = true) {
  await flush()
  const rev = ++epoch
  let next = null
  if (path) {
    if (md(path)) next = { path, ...(await invoke('read', { path })) }
    else next = { path, text: '' }
  }
  if (epoch !== rev) return
  if (doc?.dirty) await flush()
  doc = next
  if (path) {
    if (!tabs.includes(path)) tabs.push(path)
    if (tabs.length > 16) tabs.shift()
    if (record && history[cursor] !== path) {
      history.splice(cursor + 1)
      history.push(path)
      cursor = history.length - 1
    }
  }
  store('recent', path)
  store('tabs', tabs)
  await paint()
}
function open(p, record = true) {
  close()
  drawers()
  return serial(() => show(p, record))
}
async function refresh() {
  const id = box.id,
    version = epoch
  const list = await invoke('fastList')
  if (id !== box.id || version !== epoch) return
  files = list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  tabs = tabs.filter((p) => files.includes(p))
  tree()
  if (doc && !doc.dirty && !saveJob) {
    const before = doc
    if (!files.includes(before.path)) {
      toast('Moved or deleted on disk')
      await open(tabs.at(-1))
    } else if (md(before.path)) {
      const fresh = await invoke('read', { path: before.path })
      if (before === doc && before.rev !== fresh.rev && !before.dirty && !saveJob && version === epoch) {
        await open(before.path, false)
        toast('Updated from disk')
      }
    }
  } else if (!doc && files.length && cloud()) await open(notes()[0])
}
async function create(path, text = '') {
  if (!safePath(path)) throw Error('Use a relative name inside this box.')
  if (!/\.[^./]+$/.test(path)) path += '.md'
  if (!md(path)) throw Error('Choose a text or Markdown filename.')
  if (files.includes(path)) return open(path)
  await invoke('write', { path, text, local: null })
  files.push(path)
  files.sort()
  tree()
  await open(path)
  editor?.focus()
}
function theme() {
  $('#snippets')?.remove()
  const style = document.createElement('style')
  style.id = 'snippets'
  if (options.snippets !== 'false')
    style.textContent = Object.entries(snippets)
      .filter(([k]) => options['snippet.' + encodeKey(k)] !== 'false')
      .map(([, css]) => css)
      .join('\n')
  document.head.append(style)
  const root = document.documentElement.style
  root.setProperty('--size', Math.min(34, Math.max(12, Number(options['font-size']) || 18)) + 'px')
  root.setProperty('--measure', Math.min(1600, Math.max(420, Number(options['line-width']) || 760)) + 'px')
  app.classList.toggle('plain', options.art === 'false')
}
const encodeKey = (s) =>
  Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('')
async function activate(next) {
  await flush()
  const boxId = next.id
  const [{ options: values, snippets: custom }, list] = await Promise.all([
    call('settings', { boxId }),
    call('fastList', { boxId }),
  ])
  await call('activate', { boxId })
  doc = null
  box = next
  history = []
  cursor = -1
  reading = false
  mode = 'files'
  filter = ''
  detail = 'outline'
  files = list.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  options = { ...boot.global, ...values }
  if (!Object.keys(values).length) {
    const initial = Object.fromEntries(
      ['font-size', 'line-width', 'snippets', 'art', 'live', 'numbers', 'spellcheck'].map((k, i) => [
        k,
        options[k] ?? ['18', '760', 'true', 'true', 'true', 'false', 'true'][i],
      ]),
    )
    await invoke('configure', { options: initial }).catch(problem)
  }
  snippets = { ...BUILTINS, ...Object.fromEntries(custom.map((x) => [x.name, x.css])) }
  tabs = load('tabs', []).filter((p) => files.includes(p))
  bookmarks = load('bookmarks', [])
  collapsed = new Set(load('collapsed', []))
  theme()
  close()
  drawers()
  nav()
  const recent = load('recent', '')
  await show(files.includes(recent) ? recent : files.includes('index.md') ? 'index.md' : notes()[0])
  if (cloud()) syncNow(box)
}
function close() {
  if (dlg.open) dlg.close()
  modal = ''
  section = ''
}
function dialog(kind, html) {
  modal = kind
  dlg.className = kind
  dlg.innerHTML = html
  if (!dlg.open) dlg.showModal()
  const field = dlg.querySelector('[autofocus]')
  if (field) {
    field.focus()
    if (field.type === 'text') field.select()
  }
}
function dialogInput(title, value, action) {
  dialog(
    'prompt',
    '<form data-submit="' +
      action +
      '"><h3>' +
      esc(title) +
      '</h3><input autofocus required type="text" name="path" value="' +
      esc(value) +
      '" placeholder="Folder / Note"><div class="buttons">' +
      row('dismiss', '', 'Cancel') +
      '<button class="primary">Save</button></div></form>',
  )
}
function picker(which) {
  const quick = which === 'quick'
  dialog(
    'picker',
    '<input autofocus type="search" id="query" placeholder="' +
      (quick ? 'Find or create a note…' : 'Type a command…') +
      '"><div id="results"></div>',
  )
  const input = $('#query')
  function update() {
    const q = input.value.toLowerCase()
    $('#results').innerHTML = quick
      ? [...new Set([...tabs].reverse().concat(files))]
          .filter((p) => p.toLowerCase().includes(q))
          .slice(0, 90)
          .map((p) => row('open', glyph(p), base(p), p, '<small>' + esc(parent(p).slice(0, -1)) + '</small>'))
          .join('') + (q ? row('create', 'plus', 'Create “' + input.value + '”', input.value) : '')
      : commands
          .filter((c) => c[2].toLowerCase().includes(q))
          .map(([a, g, l, k]) => row(a, g, l, '', k ? '<kbd>Ctrl ' + k + '</kbd>' : ''))
          .join('')
    $('#results button')?.classList.add('chosen')
  }
  input.oninput = update
  input.onkeydown = (e) => {
    const el = $('#results .chosen')
    if (e.key === 'Enter') {
      e.preventDefault()
      el?.click()
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? el?.nextElementSibling : el?.previousElementSibling
      if (next) {
        el.classList.remove('chosen')
        next.classList.add('chosen')
        next.scrollIntoView({ block: 'nearest' })
      }
    }
  }
  update()
}
function boxes() {
  dialog(
    'picker',
    '<header><h3>Boxes</h3><i></i>' +
      btn('dismiss', 'x', 'Close') +
      '</header><div class="boxlist">' +
      boot.boxes
        .map((b) =>
          row(
            'activate',
            b.url ? 'cloud' : 'box',
            b.name,
            b.id,
            '<small>' + esc(b.root) + '</small>' + (b.id === box?.id ? icon('check') : ''),
          ),
        )
        .join('') +
      '</div>' +
      row('choose', 'folder-open', 'Open a folder as a box') +
      row('web', 'globe', 'Sign in on the web'),
  )
}
const pages = [
  ['general', 'box', 'General'],
  ['editor', 'pencil-line', 'Editor'],
  ['appearance', 'palette', 'Appearance'],
  ['hotkeys', 'keyboard', 'Hotkeys'],
  ['sync', 'refresh-cw', 'Sync'],
  ['publish', 'globe', 'Publish'],
]
const setting = (label, desc, control = '') =>
  '<div class="setting"><div><strong>' +
  esc(label) +
  '</strong>' +
  (desc ? '<p>' + esc(desc) + '</p>' : '') +
  '</div>' +
  control +
  '</div>'
const toggleOption = (k, label, desc, def = true) =>
  setting(
    label,
    desc,
    '<input type="checkbox" role="switch" aria-label="' +
      esc(label) +
      '" data-opt="' +
      k +
      '" ' +
      ((options[k] ?? String(def)) === 'true' ? 'checked' : '') +
      '>',
  )
const range = (k, label, defaultVal, min, max, step) =>
  setting(
    label,
    '',
    '<output>' +
      esc(options[k] || defaultVal) +
      '</output><input type="range" aria-label="' +
      label +
      '" data-opt="' +
      k +
      '" min="' +
      min +
      '" max="' +
      max +
      '" step="' +
      step +
      '" value="' +
      esc(options[k] || defaultVal) +
      '">',
  )
function button(act, label, value = '', cls = 'normal') {
  return (
    '<button type="button" class="' +
    cls +
    '" data-act="' +
    act +
    '" data-v="' +
    esc(value) +
    '">' +
    esc(label) +
    '</button>'
  )
}
function settings(id = mobile() ? '' : 'general') {
  const name = pages.find((p) => p[0] === id)?.[2] || 'Settings'
  section = id
  const menu = pages
    .map(
      ([k, g, t], i) =>
        (i === 4 ? heading('Cloud') : '') +
        row('settings', g, t, k, mobile() ? icon('chevron-right') : '', k === id ? 'chosen' : ''),
    )
    .join('')
  let content = ''
  if (id === 'general')
    content =
      setting('Current box', box.root, button('boxes', 'Switch')) +
      setting(
        'YHWH',
        cloud() ? 'Mo. The b*sh is burning.' : 'Ah! There you are. Hey Abe, can I stay with you for a bit?',
        online(),
      ) +
      setting(
        'Open a folder',
        'Keep your notes and attachments where they already live.',
        btn('choose', 'folder-open', 'Open folder'),
      ) +
      setting('Box preferences', 'Stored in .yhwh/settings, one setting per line.') +
      setting(
        'Hosted editor',
        'Sign in to see the copy on your server.',
        btn('web', 'external-link', 'Open hosted editor'),
      )
  if (id === 'editor')
    content =
      toggleOption('live', 'Live preview', 'Show Markdown formatting outside the active line.') +
      toggleOption('numbers', 'Line numbers', 'Number each line in the source editor.', false) +
      toggleOption('spellcheck', 'Spellcheck', 'Use the system spelling dictionary.') +
      setting('Save', 'Automatically to this folder as you type.')
  if (id === 'appearance')
    content =
      setting('Theme', 'Everforest Dark', '<div class="palette"><b></b><b></b><b></b><b></b></div>') +
      range('font-size', 'Text size', 18, 12, 32, 1) +
      range('line-width', 'Line width', 760, 480, 1200, 20) +
      toggleOption('art', 'Wadi el-Hol', 'Show the tracing behind your notes.') +
      heading('CSS snippets') +
      toggleOption(
        'snippets',
        'Enable snippets',
        'Local files in .obsidian/snippets override bundled files with the same name.',
      ) +
      Object.keys(snippets)
        .map((n) => toggleOption('snippet.' + encodeKey(n), n, ''))
        .join('')
  if (id === 'hotkeys')
    content =
      commands
        .filter((c) => c[3])
        .map((c) => setting(c[2], '', '<kbd>Ctrl / ⌘ ' + esc(c[3]) + '</kbd>'))
        .join('') +
      setting('Follow a link', 'Ctrl or Cmd click on desktop. Tap on mobile.') +
      setting('Find within a note', '', '<kbd>Ctrl / ⌘ F</kbd>')
  if (id === 'sync') {
    const s = status[box.id]
    content =
      setting(box.name, box.root, icon(cloud() ? 'cloud-check' : 'cloud-off')) +
      (cloud()
        ? '<div class="syncnote" id="syncnote">' +
          esc(s?.message || 'Checking both folders') +
          '</div>' +
          setting('Connected as ' + box.username, box.url, button('syncNow', 'Sync now')) +
          setting(
            'Hosted editor',
            'View the server copy.',
            btn('web', 'external-link', 'Open hosted editor'),
          ) +
          setting('Disconnect', 'Keeps the files on both devices.', button('disconnect', 'Disconnect'))
        : '') +
      '<form data-submit="discover"><h4>' +
      (cloud() ? 'Change connection' : 'Connect to a cloud') +
      '</h4><p>Pick a remote folder to sync with this box. Changes go both ways. If two edits conflict, you keep a copy of each.</p>' +
      '<label>Server<input name="url" type="text" inputmode="url" autocapitalize="off" required value="' +
      esc(cloud() ? new URL(box.url).origin : 'https://yhwhs.cloud') +
      '"></label>' +
      '<label>Username<input name="username" autocomplete="username" autocapitalize="off" required value="' +
      esc(box.username) +
      '"></label>' +
      '<label>Password<input name="password" type="password" autocomplete="current-password" required></label>' +
      (boot.secure === false
        ? '<p>No system keyring. You’ll need to sign in again after restarting.</p>'
        : '') +
      '<div id="folders"></div><div class="buttons"><button class="primary">Find folders</button></div></form>' +
      setting(
        'Need a server?',
        'Start with a droplet and an HTTPS domain.',
        button('provider', 'DigitalOcean', 'https://cloud.digitalocean.com/droplets/new'),
      ) +
      setting(
        'Set up YHWH Cloud',
        'Plan the server and DNS setup before applying it.',
        button(
          'provider',
          'Guide',
          'https://github.com/new-human-shell/yhwh-cloud/blob/codex/horeb-local-first/docs/Provisioning.md',
        ),
      )
  }
  if (id === 'publish') {
    content =
      setting(
        'Private website',
        'Sign in to see your remote files. Sync does not make them public.',
        button('web', 'Open'),
      ) +
      (desktop
        ? '<form data-submit="publish"><h4>Publish selected notes</h4><p>Export a website to a new folder. Review the files before putting them online.</p><div class="publiclist">' +
          files
            .filter((p) => /\.(md|markdown|png|jpe?g|webp|gif|mp3|mp4|webm|ogg|wav)$/i.test(p))
            .map(
              (p) =>
                '<label><input type="checkbox" name="page" value="' +
                esc(p) +
                '" ' +
                (p === doc?.path ? 'checked' : '') +
                '>' +
                esc(p) +
                '</label>',
            )
            .join('') +
          '</div><div class="buttons"><button class="primary">Export website…</button></div><p id="exported"></p></form>'
        : setting('Publish selected notes', 'Use the desktop app to export a static website.')) +
      setting(
        'Domain and DNS',
        'Manage your own address.',
        button('provider', 'Cloudflare', 'https://dash.cloudflare.com/'),
      ) +
      setting(
        'Website hosting',
        'Deploy an exported site with Cloudflare Pages.',
        btn('provider', 'external-link', 'Open Pages', 'https://pages.cloudflare.com/'),
      )
  }
  dialog(
    'settings' + (id ? ' inside' : ''),
    '<aside><header><h3>Settings</h3><i></i>' +
      btn('dismiss', 'x', 'Close settings', '', 'phone') +
      '</header>' +
      menu +
      '</aside><section><header>' +
      btn('settings', 'chevron-left', 'All settings', '', 'phone') +
      '<h3>' +
      name +
      '</h3><i></i>' +
      btn('dismiss', 'x', 'Close settings') +
      '</header><div class="settingsbody">' +
      content +
      '</div></section>',
  )
  modal = 'settings'
}
function confirmation(title, copy, act, label, value = '') {
  dialog(
    'prompt',
    '<h3>' +
      esc(title) +
      '</h3><p>' +
      esc(copy) +
      '</p><div class="buttons">' +
      button('dismiss', 'Cancel') +
      button(act, label, value, 'primary') +
      '</div>',
  )
}
async function submit(form) {
  const data = new FormData(form),
    name = data.get('path')?.trim(),
    kind = form.dataset.submit
  if (kind === 'create') return create(name)
  if (kind === 'folder') return create(name.replace(/\/$/, '') + '/Untitled.md')
  if (kind === 'rename') {
    await flush()
    if (doc.path === name) return close()
    if (!safePath(name)) throw Error('Use a relative name inside this box.')
    const old = doc.path
    await invoke('rename', {
      path: old,
      local: doc.rev || (await invoke('revision', { path: old })),
      to: name,
    })
    for (const list of [files, tabs, history, bookmarks])
      for (const [i, p] of list.entries()) if (p === old) list[i] = name
    store('bookmarks', bookmarks)
    tree()
    return open(name)
  }
  dlg.querySelector('.dialog-error')?.remove()
  const submitBtn = form.querySelector('.primary')
  submitBtn.disabled = true
  try {
    if (kind === 'publish') {
      const paths = data.getAll('page')
      if (!paths.length) throw Error('Select at least one note.')
      await flush()
      const result = await invoke('publish', { paths })
      if (result && $('#exported')) $('#exported').textContent = 'Saved ' + result.index
      return
    }
    const server = data.get('url').trim()
    const url = new URL(server.includes('://') ? server : 'https://' + server)
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    )
      throw Error('Use an HTTPS server address.')
    const account = { username: data.get('username'), password: data.get('password') }
    if (url.pathname === '/') url.pathname = '/dav/'
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    if (kind === 'discover') {
      const mountPath = url.pathname.match(/^\/dav\/([^/]+)\/$/)
      const selected = mountPath && decodeURIComponent(mountPath[1])
      const names = selected ? [selected] : await invoke('discover', { ...account, url: url.href })
      if (selected) form.querySelector('input[name=url]').value = url.origin + '/dav/'
      if (!names.length) throw Error('No accessible folders here. Check the WebDAV address.')
      $('#folders').innerHTML =
        '<label>Remote folder<select name="mount">' +
        names.map((n) => '<option>' + esc(n) + '</option>').join('') +
        '</select></label><p>Sync every visible file in ' +
        esc(box.name) +
        ' with the chosen folder, including future edits and deletions.</p>'
      form.dataset.submit = 'connect'
      form.querySelector('input[name=url]').readOnly = true
      form.querySelector('input[name=username]').readOnly = true
      submitBtn.textContent = 'Connect and sync'
    } else {
      const mount = data.get('mount')
      if (!safePath(mount) || mount.includes('/')) throw Error('Choose a folder.')
      const address = url.href + encodeURIComponent(mount) + '/'
      await invoke('connect', { ...account, url: address })
      box.url = address
      box.username = account.username
      delete status[box.id]
      nav()
      chrome()
      settings('sync')
      syncNow(box)
    }
  } finally {
    submitBtn.disabled = false
  }
}
async function action(act, v = '') {
  if (modal === 'picker' && act !== 'dismiss') close()
  switch (act) {
    case 'pane':
      return openPane(v)
    case 'find':
      openPane('search')
      filter = v
      nav()
      return
    case 'detail':
      detail = v
      return info()
    case 'dir':
      if (collapsed.has(v)) collapsed.delete(v)
      else collapsed.add(v)
      store('collapsed', [...collapsed])
      return tree()
    case 'collapse':
      collapsed = new Set(files.filter((p) => p.includes('/')).map((p) => p.split('/')[0]))
      store('collapsed', [...collapsed])
      return tree()
    case 'left':
    case 'right':
      return toggle(act)
    case 'dismiss':
      close()
      return drawers()
    case 'new':
      return dialogInput('New note', '', 'create')
    case 'folder':
      return dialogInput('New folder with a note', '', 'folder')
    case 'today':
      return create('Journal/' + today() + '.md', '## ' + today() + '\n\n')
    case 'create':
      return create(v)
    case 'open':
      return open(v)
    case 'quick':
    case 'commands':
      return picker(act)
    case 'boxes':
      return boxes()
    case 'choose': {
      const next = await invoke('chooseBox')
      if (next) {
        if (!boot.boxes.some((b) => b.id === next.id)) boot.boxes.push(next)
        return serial(() => activate(next))
      }
      return
    }
    case 'activate':
      return serial(() => activate(boot.boxes.find((b) => b.id === v)))
    case 'closeTab':
      tabs = tabs.filter((p) => p !== v)
      store('tabs', tabs)
      if (v === doc?.path) return open(tabs.at(-1))
      return chrome()
    case 'back':
    case 'forward': {
      const step = act === 'back' ? -1 : 1
      for (let i = cursor + step; i >= 0 && i < history.length; i += step)
        if (files.includes(history[i])) {
          cursor = i
          return open(history[i], false)
        }
      return
    }
    case 'settings':
      return settings(v || undefined)
    case 'sync':
    case 'publish':
      return settings(act)
    case 'syncNow':
      return syncNow(box)
    case 'disconnect':
      await invoke('connect', { url: '', username: '', password: '' })
      box.url = ''
      box.username = ''
      delete status[box.id]
      nav()
      chrome()
      return settings('sync')
    case 'web':
      return invoke('openWeb', {
        hosted: true,
        url: cloud()
          ? new URL(box.url).origin + '/.dashboard/'
          : desktop
            ? 'https://yhwhs.cloud/.dashboard/'
            : '',
      })
    case 'provider':
      return invoke('openWeb', { url: v })
    case 'refresh':
      await refresh()
      return toast('Files refreshed')
    case 'attach': {
      const path = await invoke('importFile')
      if (path) {
        if (editor) format(editor, 'insert', '![[' + path + ']]')
        await refresh()
        if (!editor) return open(path)
      }
      return
    }
    case 'format':
      return format(editor, v)
  }
  if (!doc) return toast('Open a note first.')
  switch (act) {
    case 'rename':
      return dialogInput('Rename or move', doc.path, 'rename')
    case 'delete':
      return confirmation(
        'Move to trash?',
        doc.path + (cloud() ? ' will also be removed from the cloud.' : ''),
        'trash',
        'Move to trash',
        doc.path,
      )
    case 'trash': {
      if (v !== doc.path) return
      await flush()
      if (v !== doc.path) return
      await invoke('trash', { path: v, local: doc.rev || (await invoke('revision', { path: v })) })
      files = files.filter((p) => p !== v)
      tabs = tabs.filter((p) => p !== v)
      tree()
      return open(tabs.at(-1))
    }
    case 'star': {
      const p = doc.path
      bookmarks = bookmarks.includes(p) ? bookmarks.filter((x) => x !== p) : [...bookmarks, p]
      store('bookmarks', bookmarks)
      tree()
      return toast(bookmarks.includes(p) ? 'Bookmarked' : 'Bookmark removed')
    }
    case 'read':
      if (md(doc.path)) {
        await flush()
        reading = !reading
        await paint()
      }
      return
    case 'jump': {
      drawers()
      if (!editor) {
        reading = false
        await paint()
      }
      if (editor) {
        const pos = Math.min(+v, editor.state.doc.length)
        editor.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
        editor.focus()
      }
      return
    }
  }
}
document.addEventListener(
  'click',
  guard(async (e) => {
    if (
      e.target === dlg &&
      !(
        e.clientX >= dlg.getBoundingClientRect().left &&
        e.clientX <= dlg.getBoundingClientRect().right &&
        e.clientY >= dlg.getBoundingClientRect().top &&
        e.clientY <= dlg.getBoundingClientRect().bottom
      )
    )
      return close()
    const b = e.target.closest('button[data-act],#shade')
    if (b && !b.closest('article')) await action(b.dataset.act, b.dataset.v)
  }),
)
$('#format').onpointerdown = (e) => {
  if (e.target.closest('button')) e.preventDefault()
}
dlg.oncancel = () => close()
dlg.onsubmit = (e) => {
  e.preventDefault()
  guard(submit)(e.target)
}
dlg.oninput = (e) => {
  if (e.target.type === 'range') e.target.previousElementSibling.textContent = e.target.value
}
dlg.onchange = guard(async (e) => {
  const el = e.target,
    k = el.dataset.opt
  if (!k) return
  const value = el.type === 'checkbox' ? String(el.checked) : el.value
  await invoke('configure', { options: { [k]: value } })
  options[k] = value
  theme()
  if (['live', 'numbers', 'spellcheck'].includes(k)) {
    await flush()
    await paint()
  }
})
window.yhwhBack = () => {
  if (dlg.open) {
    if (mobile() && modal === 'settings' && section) settings('')
    else close()
    return true
  }
  if (app.matches('.show-left,.show-right')) {
    drawers()
    return true
  }
  if (cursor > 0) {
    guard(action)('back')
    return true
  }
  guard(flush)()
  return false
}
window.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && !dlg.open) {
      drawers()
      return
    }
    if (!(e.ctrlKey || e.metaKey) || dlg.open) return
    const key = e.key.toLowerCase(),
      act =
        commands.find((c) => c[3]?.toLowerCase() === key)?.[0] ||
        { p: 'commands', s: 'save', b: 'bold', i: 'italic', k: 'link' }[key]
    if (!act) return
    e.preventDefault()
    if (act === 'save') guard(flush)()
    else if (['bold', 'italic', 'link'].includes(act)) format(editor, act)
    else guard(action)(act)
  },
  true,
)
let startX, startY
app.addEventListener(
  'touchstart',
  (e) => {
    startX = e.touches[0].clientX
    startY = e.touches[0].clientY
  },
  { passive: true },
)
app.addEventListener(
  'touchend',
  (e) => {
    const dx = e.changedTouches[0].clientX - startX
    if (!mobile() || dlg.open || Math.abs(e.changedTouches[0].clientY - startY) > 60) return
    if ((app.matches('.show-left') && dx < -65) || (app.matches('.show-right') && dx > 65)) drawers()
    else if (startX < 35 && dx > 65) toggle('left')
    else if (startX > innerWidth - 35 && dx < -65) toggle('right')
  },
  { passive: true },
)
async function start() {
  boot = await call('boot')
  box = boot.boxes.find((b) => b.id === boot.active) || boot.boxes[0]
  desktop?.listen(report)
  desktop?.beforeClose(async () => {
    try {
      await flush()
    } catch (e) {
      problem(e)
      throw e
    }
  })
  try {
    await activate(box)
  } catch (e) {
    boxes()
    problem(e)
  }
  if (!desktop)
    setInterval(() => {
      if (!document.hidden) for (const b of boot.boxes) if (b.url) syncNow(b)
    }, 20000)
  window.addEventListener('pagehide', guard(flush))
  window.addEventListener('blur', guard(flush))
  window.addEventListener('focus', guard(refresh))
  document.addEventListener(
    'visibilitychange',
    guard(async () => {
      if (document.hidden) await flush()
      else {
        await refresh()
        syncNow(box)
      }
    }),
  )
  window.addEventListener('online', () => syncNow(box))
  setInterval(() => {
    if (!document.hidden && !dlg.open && !saveJob && !doc?.dirty) guard(refresh)()
  }, 15000)
}
guard(start)()
