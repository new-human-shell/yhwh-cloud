import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import {
  EditorView,
  Decoration,
  ViewPlugin,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import {
  defaultKeymap,
  history,
  historyKeymap,
  undo,
  redo,
} from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { autocompletion } from "@codemirror/autocomplete";
import { markdown } from "@codemirror/lang-markdown";
import {
  syntaxHighlighting,
  syntaxTree,
  HighlightStyle,
} from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { GFM } from "@lezer/markdown";
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import { bytes } from "./sync.mjs";

const style = HighlightStyle.define([
  ...[1, 2, 3, 4, 5, 6].map((n) => ({
    tag: tags["heading" + n],
    class: "cm-header-" + n + " heading",
  })),
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.link, class: "hyperlink" },
  { tag: tags.monospace, class: "cm-inline-code" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.quote, color: "#9aa79d" },
]);
export function metadata(text) {
  const yaml = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const classes =
    yaml?.[1].match(
      /^cssclasses?:\s*((?:[ \t]*-[ \t]+[^\n]+\n?)+|[^\n]*)/m,
    )?.[1] || "";
  return {
    body: text.slice(yaml?.[0].length || 0),
    classes:
      classes
        .match(/\b(?:font-mono|font-serif|large-text|phn|test-proto)\b/g)
        ?.join(" ") || "",
  };
}
class Task extends WidgetType {
  constructor(position, done) {
    super();
    this.position = position;
    this.done = done;
  }
  eq(other) {
    return this.position === other.position && this.done === other.done;
  }
  toDOM(view) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "task";
    input.checked = this.done;
    input.setAttribute(
      "aria-label",
      this.done ? "Reopen task" : "Complete task",
    );
    input.addEventListener("mousedown", (event) => event.preventDefault());
    input.addEventListener("change", () => {
      const from = this.position;
      view.dispatch({
        changes: { from, to: from + 1, insert: this.done ? " " : "x" },
      });
    });
    return input;
  }
}
// Markdown's parser treats the opening YAML delimiter as a thematic break.
// Keep both delimiters editable and leave one standalone rule at the top valid.
function frontmatterEnd(doc) {
  if (doc.lines < 3 || doc.line(1).text !== "---") return 0;
  let number = 1;
  for (const text of doc.iterLines(2)) {
    number++;
    if (text === "---") return doc.line(number).to;
  }
  return 0;
}
function links(view, live) {
  const marks = [];
  const tree = syntaxTree(view.state);
  let headerEnd;
  for (const { from, to } of view.visibleRanges) {
    for (let p = from; p <= to; ) {
      const line = view.state.doc.lineAt(p);
      const active =
        view.hasFocus &&
        view.state.selection.ranges.some(
          (r) => r.from <= line.to && r.to >= line.from,
        );
      const hide = (a, b) => {
        if (live && !active)
          marks.push(
            Decoration.replace({}).range(line.from + a, line.from + b),
          );
      };
      // The parser distinguishes horizontal rules from Setext headings,
      // literal dashes in code, and ordinary list items.
      const node = tree.resolve(line.to, -1);
      if (
        node.name === "HorizontalRule" &&
        node.from >= (headerEnd ??= frontmatterEnd(view.state.doc))
      ) {
        marks.push(
          Decoration.line({
            class: live && !active ? "cm-hr" : "cm-hr cm-hr-source",
          }).range(line.from),
        );
        hide(node.from - line.from, node.to - line.from);
      }
      const task =
        live && !active && line.text.match(/^(\s*)[-*+] \[([ xX])\](?=\s|$)/);
      if (task) {
        const from = line.from + task[1].length;
        marks.push(
          Decoration.replace({
            widget: new Task(from + 3, task[2] !== " "),
          }).range(from, from + 5),
        );
      }
      const heading = line.text.match(/^#{1,6}\s+/);
      if (heading) hide(0, heading[0].length);
      for (const m of line.text.matchAll(
        /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|(\*\*|~~|`)(.+?)\3/g,
      )) {
        const start = m.index,
          end = start + m[0].length;
        if (m[1]) {
          hide(start, start + (m[2] ? m[1].length + 3 : 2));
          hide(end - 2, end);
          marks.push(
            Decoration.mark({
              class: "wiki",
              attributes: { "data-path": m[1] },
            }).range(line.from + start, line.from + end),
          );
        } else {
          hide(start, start + m[3].length);
          hide(end - m[3].length, end);
        }
      }
      p = line.to + 1;
    }
  }
  return Decoration.set(marks, true);
}
export const formats = [
  ["bold", "Bold", "**"],
  ["italic", "Italic", "*"],
  ["strikethrough", "Strike", "~~"],
  ["code", "Code", "`"],
  ["link", "Link to a note", "[[", "]]"],
  ["heading", "Heading", "## ", ""],
  ["list", "Bullet list", "- ", ""],
  ["list-checks", "Task", "- [ ] ", ""],
  ["undo-2", "Undo"],
  ["redo-2", "Redo"],
];
export function format(view, [icon, , left, right = left]) {
  if (!view) return;
  view.focus();
  if (!left) return (icon === "undo-2" ? undo : redo)(view);
  const { from, to } = view.state.selection.main;
  const start = right ? from : view.state.doc.lineAt(from).from;
  const selected = view.state.sliceDoc(start, to);
  view.dispatch({
    changes: { from: start, to, insert: left + selected + right },
    selection: { anchor: start + left.length, head: to + left.length },
    scrollIntoView: true,
  });
}
export function Editor({ page, actions, live, spellcheck }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const plugin = ViewPlugin.fromClass(
      class {
        constructor(view) {
          this.decorations = links(view, live);
        }
        update(u) {
          if (
            u.viewportChanged ||
            u.docChanged ||
            u.selectionSet ||
            u.focusChanged ||
            syntaxTree(u.startState) !== syntaxTree(u.state)
          )
            this.decorations = links(u.view, live);
        }
      },
      { decorations: (v) => v.decorations },
    );
    const view = new EditorView({
      parent: ref.current,
      state: EditorState.create({
        doc: page.bom ? page.text.replace(/^\ufeff/, "") : page.text,
        extensions: [
          history(),
          EditorView.lineWrapping,
          markdown({ extensions: [GFM] }),
          syntaxHighlighting(style),
          plugin,
          EditorView.contentAttributes.of({
            "aria-label": "Edit note",
            spellcheck: String(spellcheck),
          }),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            ...["b", "i", "Shift-s", "`", "k"].map((key, i) => ({
              key: "Mod-" + key,
              run: (v) => {
                format(v, formats[i]);
                return true;
              },
            })),
          ]),
          autocompletion({
            override: [
              (ctx) => {
                const m = ctx.matchBefore(/\[\[[^\]\n]*/);
                if (!m) return null;
                return {
                  from: m.from + 2,
                  options: actions
                    .files()
                    .filter((p) => p !== page.path)
                    .map((path) => {
                      const label = path.replace(/\.md$/i, "");
                      return {
                        label,
                        apply:
                          label +
                          (ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]"
                            ? ""
                            : "]]"),
                      };
                    }),
                };
              },
            ],
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) actions.edit(page, update.state.doc);
          }),
          EditorView.domEventHandlers({
            click(event) {
              const link = event.target.closest(".wiki");
              if (link && (live || event.ctrlKey || event.metaKey)) {
                actions.follow(link.dataset.path);
                return true;
              }
              return false;
            },
          }),
        ],
      }),
    });
    actions.view = view;
    if (page.cursor != null)
      view.dispatch({
        selection: { anchor: Math.min(page.cursor, view.state.doc.length) },
        scrollIntoView: true,
      });
    if (page.focus) {
      view.focus();
      page.focus = false;
    }
    return () => {
      page.cursor = view.state.selection.main.head;
      view.destroy();
      actions.view = null;
    };
  }, [page, live, spellcheck]);
  return (
    <div
      class={"markdown-source-view mod-cm6 " + metadata(page.text).classes}
      ref={ref}
    />
  );
}
const renderer = new MarkdownIt({ html: true, linkify: false, breaks: true });
renderer.inline.ruler.before("link", "wiki", (s, silent) => {
  const match = s.src
    .slice(s.pos)
    .match(/^(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
  if (!match) return false;
  if (!silent) {
    if (match[1]) {
      const image = s.push("image", "img", 0);
      image.attrs = [
        ["src", match[2]],
        ["alt", match[3] || match[2]],
      ];
      image.children = [];
    } else {
      s.push("link_open", "a", 1).attrs = [["href", match[2]]];
      s.push("text", "", 0).content = match[3] || match[2];
      s.push("link_close", "a", -1);
    }
  }
  s.pos += match[0].length;
  return true;
});
renderer.inline.ruler.after("wiki", "hashtag", (s, silent) => {
  const m = s.src.slice(s.pos).match(/^#[\p{L}\d_-]+/u);
  if (!m || (s.pos && !/\s/.test(s.src[s.pos - 1]))) return false;
  if (!silent) {
    s.push("tag_open", "span", 1).attrs = [["class", "tag"]];
    s.push("text", "", 0).content = m[0];
    s.push("tag_close", "span", -1);
  }
  s.pos += m[0].length;
  return true;
});
export function html(text) {
  return DOMPurify.sanitize(renderer.render(metadata(text).body), {
    ALLOWED_TAGS:
      "p br hr a img blockquote h1 h2 h3 h4 h5 h6 span strong b em i u s del mark code pre ol ul li sup sub table thead tbody tr th td details summary".split(
        " ",
      ),
    ALLOWED_ATTR: [
      "href",
      "src",
      "alt",
      "title",
      "lang",
      "dir",
      "class",
      "width",
      "height",
    ],
    ALLOW_DATA_ATTR: false,
  });
}
export function Reading({ page, actions }) {
  const ref = useRef();
  useEffect(() => {
    const urls = [];
    let live = true;
    ref.current.innerHTML = html(page.text);
    for (const li of ref.current.querySelectorAll("li")) {
      const text = (li.querySelector(":scope > p") || li).firstChild;
      if (text?.nodeType !== Node.TEXT_NODE || !/^\[[ xX]\] /.test(text.data))
        continue;
      const check = document.createElement("input");
      check.type = "checkbox";
      check.disabled = true;
      check.checked = text.data[1] !== " ";
      check.className = "task";
      text.data = text.data.slice(3);
      text.before(check);
      li.style.listStyle = "none";
    }
    for (const image of ref.current.querySelectorAll("img")) {
      const src = image.getAttribute("src");
      image.removeAttribute("src");
      if (!src || /^[a-z]+:/i.test(src)) continue;
      actions
        .image(src)
        .then((url) => {
          if (live) {
            urls.push(url);
            image.src = url;
          } else URL.revokeObjectURL(url);
        })
        .catch(() => {
          image.alt = src;
        });
    }
    return () => {
      live = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [page]);
  return (
    <div
      class="workspace-leaf-content markdown-reading-view"
      data-mode="preview"
    >
      <article
        class={
          "markdown-preview-view markdown-rendered markdown-preview-section markdown-preview-sizer " +
          metadata(page.text).classes
        }
        ref={ref}
        onClick={(e) => {
          const a = e.target.closest("a");
          if (a) {
            e.preventDefault();
            actions.follow(a.getAttribute("href"));
          }
        }}
      />
    </div>
  );
}
export function asset(data, path) {
  const type = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    mp4: "video/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    webm: "video/webm",
  }[path.split(".").pop().toLowerCase()];
  return URL.createObjectURL(
    new Blob([bytes(data)], { type: type || "application/octet-stream" }),
  );
}
