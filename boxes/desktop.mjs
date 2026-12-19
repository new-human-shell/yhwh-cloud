import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  protocol,
  net,
  session,
  Menu,
} from 'electron'
import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { Disk, digest, config, cacheRoot, lines, parseLines } from './disk.mjs'
import { publish } from './publish.mjs'
import { Dav, endpoint, syncBox } from './dav.mjs'

const here = import.meta.dirname,
  home = os.homedir()
const cache = cacheRoot()
app.setPath('userData', path.join(cache, 'electron'))
app.setPath('sessionData', path.join(cache, 'session'))
protocol.registerSchemesAsPrivileged([
  { scheme: 'box', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
])
async function start() {
  await app.whenReady()
  const cfg = await config()
  const boxes = new Map(),
    disks = new Map(),
    running = new Map(),
    memory = new Map(),
    timers = new Map()
  const secrets = parseLines(await cfg.read('secrets'))
  for (const line of (await cfg.read('boxes')).split('\n')) {
    if (!line) continue
    const [id, root, url, username] = line.split('\t').map(decodeURIComponent)
    if (id !== digest(root)) throw Error('Invalid box record')
    boxes.set(id, { id, name: path.basename(root), root, url, username })
  }
  let active = cfg.options.active
  async function register(root) {
    root = await fs.realpath(root)
    if (!(await fs.stat(root)).isDirectory()) throw Error('Choose a folder')
    const id = digest(root)
    if (!boxes.has(id)) {
      for (const b of boxes.values())
        if (root.startsWith(b.root + path.sep) || b.root.startsWith(root + path.sep))
          throw Error('Choose a folder outside existing boxes.')
      boxes.set(id, { id, root, name: path.basename(root), url: '', username: '' })
      await saveBoxes()
    }
    return boxes.get(id)
  }
  async function saveBoxes() {
    await cfg.write(
      'boxes',
      Array.from(
        boxes.values(),
        (b) => [b.id, b.root, b.url, b.username].map(encodeURIComponent).join('\t') + '\n',
      ).join(''),
    )
  }
  const initial = process.argv.find((x) => x.startsWith('--box='))
  if (initial) active = (await register(path.resolve(initial.slice(6)))).id
  if (!boxes.size) {
    const first = path.join(home, 'YHWH', 'Genesis')
    await fs.mkdir(first, { recursive: true })
    await register(first)
  }
  if (!boxes.has(active)) active = boxes.keys().next().value
  const disk = (b) => {
    if (!disks.has(b.id)) disks.set(b.id, new Disk(b.root))
    return disks.get(b.id)
  }
  const win = new BrowserWindow({
    width: 1360,
    height: 885,
    minWidth: 410,
    minHeight: 480,
    show: false,
    title: 'YHWH Cloud',
    backgroundColor: '#2d353b',
    icon: path.join(here, 'dist/icon.png'),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  })
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
  session.defaultSession.setPermissionRequestHandler((_c, _p, cb) => cb(false))
  protocol.handle('box', async (request) => {
    const url = new URL(request.url)
    try {
      const rel = decodeURIComponent(url.pathname.slice(1))
      let file
      if (url.hostname === 'app' && /^[\w.-]+$/.test(rel) && rel !== '.' && rel !== '..') {
        file = path.join(here, 'dist', rel)
      } else if (
        url.hostname === 'files' &&
        rel.startsWith(active + '/') &&
        /\.(png|gif|webp|jpe?g|mp[34]|m4a|og[ag]|webm|wav|avif)$/i.test(rel)
      ) {
        file = await disk(boxes.get(active)).resolve(rel.slice(active.length + 1))
      } else return new Response(null, { status: 404 })
      return net.fetch(pathToFileURL(file).href, { headers: request.headers })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  function notify(b, state, message, extra = {}) {
    if (!win.isDestroyed()) win.webContents.send('sync', { boxId: b.id, state, message, ...extra })
  }
  function schedule(b, ms = 500) {
    clearTimeout(timers.get(b.id))
    if (b.url)
      timers.set(
        b.id,
        setTimeout(() => run(b), ms),
      )
  }
  function run(b) {
    if (running.has(b.id) || !b.url) return
    let delay = 15000
    const job = (async () => {
      notify(b, 'syncing', 'Checking both folders')
      const record =
        memory.get(b.id) ||
        (secrets[b.id] && JSON.parse(safeStorage.decryptString(Buffer.from(secrets[b.id], 'base64'))))
      if (record && (record.url !== b.url || record.username !== b.username))
        throw Error('Server changed. Sign in again.')
      const password = record?.password
      if (!password) throw Error('Sign in to resume sync. This computer has no secure keyring.')
      const result = await syncBox(disk(b), { ...b, password }, (p) =>
        notify(b, 'syncing', p.path || 'Finishing', p),
      )
      notify(
        b,
        'synced',
        result.conflicts ? result.conflicts + ' conflict copies saved' : 'Up to date',
        result,
      )
      if (result.conflicts) delay = 500
    })()
      .catch((e) => {
        delay = 60000
        notify(b, 'error', e.message)
      })
      .finally(() => {
        running.delete(b.id)
        schedule(b, delay)
      })
    running.set(b.id, job)
  }
  function secure() {
    return (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
    )
  }
  const allowed = new Set([
    'fastList',
    'localList',
    'settings',
    'read',
    'write',
    'configure',
    'rename',
    'trash',
  ])
  ipcMain.handle('box', async (e, method, a = {}) => {
    if (e.senderFrame !== win.webContents.mainFrame || e.senderFrame.url !== 'box://app/index.html')
      throw Error('Invalid context')
    if (method === 'boot')
      return { active, boxes: [...boxes.values()], global: cfg.options, secure: secure() }
    if (method === 'chooseBox') {
      const result = await dialog.showOpenDialog(win, {
        title: 'Open a box',
        properties: ['openDirectory', 'createDirectory'],
        defaultPath: await fs.access('/mnt/horeb').then(
          () => '/mnt/horeb',
          () => home,
        ),
      })
      return result.canceled ? null : register(result.filePaths[0])
    }
    const b = boxes.get(a.boxId)
    if (!b) throw Error('Unknown box')
    const d = disk(b)
    if (allowed.has(method)) {
      const result = await d[method](a)
      if (['write', 'rename', 'trash'].includes(method)) schedule(b)
      return result
    }
    switch (method) {
      case 'activate':
        active = b.id
        cfg.options.active = active
        await cfg.write('settings', lines(cfg.options))
        return
      case 'publish': {
        const choice = await dialog.showOpenDialog(win, {
          title: 'Choose a folder outside the box',
          properties: ['openDirectory', 'createDirectory'],
        })
        if (choice.canceled) return null
        return publish(d, a.paths, choice.filePaths[0])
      }
      case 'revision':
        return d.rev(await d.resolve(a.path))
      case 'attachment':
        await d.resolve(a.path)
        return 'box://files/' + b.id + '/' + a.path.split('/').map(encodeURIComponent).join('/')
      case 'importFile': {
        const choice = await dialog.showOpenDialog(win, { properties: ['openFile'] })
        if (choice.canceled) return null
        const src = choice.filePaths[0],
          rel = 'Attachments/' + path.basename(src)
        await d.replace({ path: rel, local: null }, createReadStream(src))
        schedule(b)
        return rel
      }
      case 'discover':
        return (await new Dav(a).list()).filter((x) => x.folder).map((x) => x.path)
      case 'connect': {
        if (running.has(b.id)) throw Error('Wait for this sync to finish before switching servers.')
        if (a.url) {
          const url = endpoint(a.url)
          if (url.pathname === '/' || url.pathname === '/dav/') throw Error('Choose a WebDAV folder.')
          await new Dav(a).list()
          const record = { url: url.href, username: a.username, password: a.password }
          memory.set(b.id, record)
          if (secure()) secrets[b.id] = safeStorage.encryptString(JSON.stringify(record)).toString('base64')
          else delete secrets[b.id]
          b.url = url.href
          b.username = a.username
        } else {
          memory.delete(b.id)
          delete secrets[b.id]
          b.url = ''
          b.username = ''
        }
        await cfg.write('secrets', lines(secrets))
        await saveBoxes()
        schedule(b)
        return
      }
      case 'sync':
        run(b)
        return
      case 'openWeb': {
        const u = new URL(a.url)
        if (u.protocol !== 'https:' || u.username || u.password) throw Error('Use HTTPS links')
        return shell.openExternal(u.href)
      }
      default:
        throw Error('Unknown command')
    }
  })
  let closing = false
  win.on('close', (e) => {
    if (!closing) {
      e.preventDefault()
      win.webContents.send('save')
    }
  })
  ipcMain.on('safe-to-close', async (e) => {
    if (e.sender !== win.webContents) return
    closing = true
    await cfg.flush()
    win.close()
  })
  app.on('window-all-closed', () => app.quit())
  win.once('ready-to-show', () => win.show())
  await win.loadURL('box://app/index.html')
  for (const b of boxes.values()) schedule(b, 1200)
}
start().catch((error) => {
  console.error(error)
  dialog.showErrorBox('Could not open YHWH Cloud', error.message)
  app.quit()
})
