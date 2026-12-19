import { EditorView, keymap, Decoration, ViewPlugin, lineNumbers, drawSelection } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap, undo, redo } from '@codemirror/commands'
import { markdown, markdownKeymap } from '@codemirror/lang-markdown'
import { searchKeymap } from '@codemirror/search'
import { syntaxTree } from '@codemirror/language'
import { autocompletion } from '@codemirror/autocomplete'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

export function noteClasses(text) {
  const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  const names = header?.[1].match(/^cssclasses?:[ \t]*(.*(?:\n[ \t]+- .*)*)/m)?.[1]
  return (names?.match(/[a-zA-Z][\w-]*/g) || []).join(' ')
}

function marks(view, live) {
  const ranges = [],
    doc = view.state.doc
  const selected = view.state.selection.main
  const active = (from, to) => view.hasFocus && selected.from <= to && selected.to >= from
  const mark = (from, to, cls) => ranges.push(Decoration.mark({ class: cls }).range(from, to))
  const hide = (from, to) => {
    if (live && to > from) ranges.push(Decoration.replace({}).range(from, to))
  }
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(n) {
        const a = n.from,
          b = n.to
        if (!b || b <= a) return
        if (n.name.startsWith('ATXHeading')) {
          const level = Number(n.name.slice(-1))
          mark(a, b, 'cm-header cm-header-' + level)
          if (!active(a, b)) hide(a, Math.min(a + level + 1, b))
        }
        if (n.name === 'FencedCode') {
          for (let i = doc.lineAt(Math.max(a, from)).number; i <= doc.lineAt(Math.min(b, to)).number; i++)
            ranges.push(
              Decoration.line({ class: 'HyperMD-codeblock HyperMD-codeblock-bg' }).range(doc.line(i).from),
            )
          return false
        }
        const type = {
          StrongEmphasis: ['strong', 2],
          Emphasis: ['em', 1],
          InlineCode: ['cm-inline-code', 1],
          Blockquote: ['cm-quote', 0],
          Strikethrough: ['strike', 2],
        }[n.name]
        if (type) {
          mark(a, b, type[0])
          if (type[1] && !active(a, b) && b - a > type[1] * 2) {
            hide(a, a + type[1])
            hide(b - type[1], b)
          }
        }
      },
    })
    const text = doc.sliceString(from, to)
    for (const m of text.matchAll(/\[\[([^\]\n]+)\]\]/g)) {
      const start = from + m.index,
        end = start + m[0].length
      ranges.push(
        Decoration.mark({ class: 'wikilink', attributes: { 'data-wiki': m[1].split('|')[0] } }).range(
          start,
          end,
        ),
      )
      if (!active(start, end)) {
        hide(start, start + 2 + m[1].lastIndexOf('|') + 1)
        hide(end - 2, end)
      }
    }
  }
  return Decoration.set(ranges, true)
}
export function edit(parent, text, options, { save, link, notes }) {
  const extensions = [
    markdown(),
    history(),
    EditorView.lineWrapping,
    drawSelection(),
    keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
    EditorView.contentAttributes.of({
      'aria-label': 'Note text',
      spellcheck: options.spellcheck !== 'false' ? 'true' : 'false',
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) save(u.state.sliceDoc())
    }),
    EditorView.domEventHandlers({
      click: (e) => {
        const target = e.target.closest('[data-wiki]')
        if (target && (!matchMedia('(pointer:fine)').matches || e.metaKey || e.ctrlKey || e.altKey)) {
          link(target.dataset.wiki)
          return true
        }
      },
    }),
    autocompletion({
      override: [
        (ctx) => {
          const m = ctx.matchBefore(/\[\[[^\]\n]*/)
          if (!m) return null
          return {
            from: m.from + 2,
            options: notes().map((path) => ({
              label: path.replace(/\.md$/i, ''),
              apply: path.replace(/\.md$/i, '') + ']]',
              type: 'text',
            })),
          }
        },
      ],
    }),
    ViewPlugin.fromClass(
      class {
        constructor(view) {
          this.decorations = marks(view, options.live !== 'false')
        }
        update(u) {
          if (
            u.docChanged ||
            u.viewportChanged ||
            u.selectionSet ||
            u.focusChanged ||
            syntaxTree(u.state) !== syntaxTree(u.startState)
          )
            this.decorations = marks(u.view, options.live !== 'false')
        }
      },
      { decorations: (x) => x.decorations },
    ),
  ]
  if (options.numbers === 'true') extensions.push(lineNumbers())
  if (text.includes('\r\n')) extensions.push(EditorState.lineSeparator.of('\r\n'))
  parent.className = 'markdown-source-view mod-cm6 ' + noteClasses(text)
  return new EditorView({ parent, state: EditorState.create({ doc: text, extensions }) })
}
export function format(view, command, insert = '') {
  if (!view) return
  if (command === 'undo' || command === 'redo') {
    ;(command === 'undo' ? undo : redo)(view)
    view.focus()
    return
  }
  let { from, to } = view.state.selection.main
  const prefix = { quote: '> ', heading: '# ', todo: '- [ ] ', list: '- ' }[command]
  const [left, right] = {
    bold: ['**', '**'],
    italic: ['*', '*'],
    code: ['\x60', '\x60'],
    link: ['[[', ']]'],
  }[command] || [insert, '']
  const selected = view.state.sliceDoc(from, to)
  if (prefix) {
    const pos = view.state.doc.lineAt(from).from
    view.dispatch({ changes: { from: pos, insert: prefix }, selection: { anchor: from + prefix.length } })
  } else
    view.dispatch({
      changes: { from, to, insert: left + selected + right },
      selection: { anchor: from + left.length, head: from + left.length + selected.length },
    })
  view.focus()
}
export async function preview(parent, text, link, media) {
  parent.className = 'markdown-preview-view markdown-rendered markdown-preview-section ' + noteClasses(text)
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
  const html = marked.parse(body, { gfm: true })
  parent.innerHTML = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: [
      'style',
      'form',
      'button',
      'textarea',
      'select',
      'input',
      'video',
      'audio',
      'source',
      'iframe',
      'object',
      'embed',
      'base',
    ],
    FORBID_ATTR: [
      'style',
      'id',
      'name',
      'srcset',
      'autofocus',
      'action',
      'formaction',
      'contenteditable',
      'target',
    ],
  })
  const walker = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT),
    nodes = []
  while (walker.nextNode())
    if (!walker.currentNode.parentElement.closest('pre,code,a')) nodes.push(walker.currentNode)
  for (const node of nodes) {
    const t = node.data,
      out = document.createDocumentFragment()
    let pos = 0
    for (const m of t.matchAll(/(!?)\[\[([^\]\n]+)\]\]|(?<!\S)#[\p{L}\d_/-]+/gu)) {
      out.append(t.slice(pos, m.index))
      if (!m[2]) {
        const span = document.createElement('span')
        span.className = 'tag'
        span.textContent = m[0]
        out.append(span)
      } else {
        const [path, label] = m[2].split('|')
        const el = document.createElement(m[1] ? 'img' : 'a')
        if (m[1]) el.setAttribute('src', path)
        else {
          el.textContent = label || path
          el.href = '#'
          el.onclick = (e) => {
            e.preventDefault()
            link(path)
          }
        }
        out.append(el)
      }
      pos = m.index + m[0].length
    }
    if (pos) {
      out.append(t.slice(pos))
      node.replaceWith(out)
    }
  }
  for (const a of parent.querySelectorAll('a')) {
    if (a.onclick) continue
    const href = a.getAttribute('href')
    a.onclick = (e) => {
      e.preventDefault()
      if (href) link(href)
    }
  }
  await Promise.all(
    Array.from(parent.querySelectorAll('img'), async (img) => {
      const file = img.getAttribute('src') || ''
      img.removeAttribute('src')
      if (file && !/^[\w-]+:/.test(file)) {
        try {
          img.src = await media(decodeURIComponent(file))
        } catch {
          img.alt = file
        }
      }
    }),
  )
}
