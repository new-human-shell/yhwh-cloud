import fs from 'node:fs/promises'
import esbuild from 'esbuild'
import path from 'node:path'
process.chdir(import.meta.dirname)
await fs.mkdir('dist', { recursive: true })
const snippets = {}
for (const name of (await fs.readdir('snippets')).sort())
  snippets[name] = (await fs.readFile('snippets/' + name, 'utf8')).replace('../fonts/proto.ttf', 'proto.ttf')
const icons = {}
for (const key of 'box boxes search files file-text file image music film paperclip chevron-right chevron-down chevron-left chevrons-up-down plus minus x check check-check cloud-sync cloud-check cloud-alert cloud-off cloud refresh-cw settings-2 settings sliders-horizontal panel-left panel-right folder folder-open folder-plus folder-input file-plus-2 bookmark calendar-days command link-2 list list-tree book-open pencil pencil-line ellipsis arrow-left arrow-right arrow-up arrow-down external-link trash-2 globe key-round bold italic heading-1 code quote list-todo list-ordered undo-2 redo-2 type palette toggle-left keyboard text-cursor-input eye tags inbox rotate-ccw save square-pen unplug house scroll-text cloud-upload columns-2 menu circle-help file-pen-line link network sun moon wifi-off history download folder-sync chevrons-down-up'.split(
  ' ',
)) {
  icons[key] = await fs.readFile('../node_modules/lucide-static/icons/' + key + '.svg', 'utf8')
}
await fs.cp('fonts', 'dist', { recursive: true })
for (const [src, to] of Object.entries({
  'wadi-el-hol.png': 'wadi.png',
  'logo-dock.png': 'icon.png',
  'sinai.png': 'sinai.png',
}))
  await fs.copyFile('../client/images/' + src, 'dist/' + to)
await fs.copyFile('style.css', 'dist/style.css')
await fs.copyFile('../node_modules/lucide-static/LICENSE', 'dist/lucide-LICENSE.txt')
for (const [name, entry] of [
  ['index', 'ui'],
  ['sync', 'background'],
]) {
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: box:; media-src 'self' blob: data: box:; font-src 'self' data:; form-action 'none'; base-uri 'none'\">" +
    '<title>YHWH Cloud</title><link rel="stylesheet" href="style.css"></head><body class="app-container theme-dark"><div id="app"></div><script src="' +
    entry +
    '.js"></script></body></html>'
  await fs.writeFile('dist/' + name + '.html', html)
  await esbuild.build({
    entryPoints: [entry + '.mjs'],
    format: 'iife',
    minify: true,
    outdir: 'dist',
    bundle: true,
    target: 'chrome105',
    define: { ICONS: JSON.stringify(icons), BUILTINS: JSON.stringify(snippets) },
  })
}
