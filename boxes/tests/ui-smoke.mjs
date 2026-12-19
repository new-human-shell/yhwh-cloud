import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { Disk } from '../disk.mjs'

test(
  'desktop and phone edit real local files while disconnected',
  { skip: !process.env.YHWH_BROWSER, timeout: 70000 },
  async (t) => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-ui-'))
    const browser = await chromium.launch({
      executablePath: process.env.YHWH_BROWSER,
      args: ['--no-sandbox', '--disable-gpu', '--no-zygote', '--disable-dev-shm-usage'],
    })
    t.after(async () => {
      await browser.close()
      await fs.rm(home, { recursive: true, force: true })
    })
    for (const [size, width, height] of [
      ['desktop', 1320, 860],
      ['phone', 390, 844],
    ]) {
      const root = path.join(home, size)
      await fs.mkdir(root)
      const d = new Disk(root)
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: size === 'phone' })
      page.setDefaultTimeout(6000)
      const errors = []
      page.on('pageerror', (e) => {
        errors.push(e)
        console.error(e)
      })
      page.on('console', (e) => {
        if (e.type() === 'error') console.error(e.text().slice(0, 300))
      })
      const box = { id: 'home', name: 'Horeb', root, url: '', username: '' }
      await page.exposeFunction('native', async (method, a) => {
        if (method === 'boot') return { boxes: [box], active: box.id, secure: true, global: {} }
        if (method === 'activate') return
        if (method === 'discover') return ['Family', 'Notes']
        if (method === 'connect') {
          box.url = a.url
          box.username = a.username
          return
        }
        if (method === 'sync') return
        return d[method](a)
      })
      await page.addInitScript(() => {
        window.yhwhDesktop = { call: window.native, listen() {}, beforeClose() {} }
      })
      const shot = async (name) => {
        if (process.env.YHWH_SHOTS)
          await page.screenshot({ path: path.join(process.env.YHWH_SHOTS, size + '-' + name + '.png') })
        const toast = await page
          .locator('#toast.error:visible')
          .textContent({ timeout: 150 })
          .catch(() => null)
        assert.equal(toast, null)
      }
      await page.goto(pathToFileURL(path.resolve(import.meta.dirname, '../dist/index.html')).href)
      await page.waitForSelector('#welcome')
      await shot('welcome')
      const click = async (s) => page.locator(s).first().click()
      await click('#welcome [data-act=new]')
      await page.fill('input[name=path]', 'New note')
      await page.keyboard.press('Enter')
      await page.waitForSelector('.cm-content')
      await page.keyboard.insertText('written offline')
      await page.waitForTimeout(510)
      assert.equal((await d.read({ path: 'New note.md' })).text, 'written offline')
      await page.reload()
      await page.waitForSelector('.cm-content')
      assert.equal(await page.locator('.cm-content').innerText(), 'written offline')
      await page.keyboard.press('Control+,')
      if (size === 'phone') await click('[data-act=settings][data-v=appearance]')
      else await click('dialog [data-v=appearance]')
      await page.waitForSelector('[data-opt="font-size"]')
      await shot('settings')
      await click('input[data-opt=art]')
      await page.waitForTimeout(120)
      assert.equal((await d.settings()).options.art, 'false')
      await click('input[data-opt=art]')
      await page.keyboard.press('Escape')
      await click('#status [data-act=sync]')
      await shot('sync')
      await page.fill('input[name=username]', 'editor')
      await page.fill('input[name=password]', 'test')
      await click('dialog .primary')
      await page.waitForSelector('select[name=mount]')
      await page.keyboard.press('Escape')
      const data = {
        'Field notes/Counting sheep.md':
          '## The first accountant\n\nA sheep walks into a bar. The bartender records one sheep.\n\n### The problem\n\nHow much clay do we need for **three thousand** sheep?\n\nWrite a number, then a picture of a sheep. Compare [[Cuneiform]] and [[The alphabet]].\n\n> Counting is cheaper than drawing.\n\n### Next time\n\n- [ ] Find the earliest receipt\n- [ ] Check the sign for wool\n\n#writing',
        'Field notes/Cuneiform.md': 'Link back to [[Counting sheep]].',
        'Journal/First day.md': 'Notes',
        'The alphabet.md': 'Writing',
        'Reading list.md': 'Books',
        'index.md': 'Home',
      }
      for (const [p, text] of Object.entries(data)) await d.write({ path: p, text, local: null })
      await page.reload()
      await page.waitForSelector('.cm-content')
      if (size === 'phone') await click('#bar [data-act=left]')
      await click('#tree [data-v="Field notes/Counting sheep.md"]')
      await page.waitForSelector('.cm-header-2')
      await page.waitForTimeout(230)
      await shot('editor')
      await click('#bar [data-act=read]')
      await page.waitForSelector('.markdown-preview-view a')
      await shot('reading')
      await click('.markdown-preview-view a')
      await page.waitForFunction(() => document.querySelector('.note-title')?.textContent === 'Cuneiform')
      await click('#bar [data-act=read]')
      await page.waitForSelector('.cm-content')
      await fs.writeFile(path.join(root, 'Field notes/Cuneiform.md'), 'a concurrent external edit')
      await click('.cm-content')
      await page.keyboard.insertText('local divergence')
      await page.waitForTimeout(700)
      const recovered = (await d.fastList()).find((p) => p.includes('(recovered'))
      assert.ok(recovered)
      assert.match((await d.read({ path: recovered })).text, /local divergence/)
      assert.equal((await d.read({ path: 'Field notes/Cuneiform.md' })).text, 'a concurrent external edit')
      assert.deepEqual(errors, [])
      await page.close()
    }
  },
)
