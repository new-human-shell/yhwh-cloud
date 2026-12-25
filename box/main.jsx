import { MobilePhoto } from "./mobile-photo.jsx";
import { MobileFiles, MobileDock } from "./mobile-files.jsx";
import { AgentButton, AgentWelcome, available, display, observeAgent, openAgent } from "./agent.jsx";
import { render } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { request, forBox, settings, setLine, status, run } from "./native.mjs";
import { safe, same, encode, decode } from "./sync.mjs";
import { Editor, Reading, asset, format, formats } from "./editor.jsx";

import { scopedSnippets } from "../client/box_appearance.ts";
import { lookup, backlink, canPublish, publicCopy } from "./notes.mjs";
const app = document.getElementById("app");
const mobile = matchMedia("(max-width: 740px)");
document.documentElement.classList.toggle("android-cloud", available);
const icons = ICONS;
const bundled = SNIPPETS;
let localStyles = new Map(),
  activeStyles;
const snippetKey = (name) => "snippet." + encodeURIComponent(name);
const snippetNames = () =>
  [...new Set([...Object.keys(bundled), ...localStyles.keys()])].sort();
async function reloadStyles(io) {
  const styles = await io("snippets");
  if (call !== io) return;
  localStyles = new Map(styles.map(({ name, css }) => [name, css]));
  apply();
  update();
}
const defaultUrl = "https://yhwhs.cloud/dav/main/";
let store,
  box,
  call,
  connection,
  files = [],
  page,
  config = "",
  prefs = {},
  modal,
  sidebar = !mobile.matches,
  right = false,
  reading = false;
let tabs = [],
  trail = [],
  index = -1,
  folder = "",
  toast = "",
  toastTimer,
  refreshTimer,
  saveTimer,
  syncTimer,
  version = 0;
let mobileView = "editor", directories = [""], directoryIndex = 0, recent = [], anchor = null;
function goDirectory(path, push = true) {
  if (push && path !== directories[directoryIndex]) {
    directories = directories.slice(0, directoryIndex + 1).concat(path);
    directoryIndex = directories.length - 1;
  }
  folder = path;
  mobileView = "browse";
  sidebar = right = false;
  close();
}
function goHome() {
  mobileView = "home";
  sidebar = right = false;
  close();
}
function rememberPath(path) {
  recent = [path, ...recent.filter(item => item !== path)].slice(0, 100);
  localStorage.setItem("recent:" + box.id, JSON.stringify(recent));
}
const fileName = (p) => p.split("/").pop();
const title = (p) => fileName(p).replace(/\.md$/i, "");
const file = (p) => files.find((f) => f.path === p);
const syncNow = () => run(box.id, hooks);
const connected = () => !!connection;
const mode = () => (connected() ? "Exodus" : "Genesis");
const update = () => {
  if (box) render(<App />, app);
};
function say(message) {
  toast = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast = "";
    update();
  }, 5400);
  update();
}
function error(e) {
  console.error(e);
  say(e.message || String(e));
}
window.addEventListener("unhandledrejection", (e) => error(e.reason));
const show = (kind, options = {}) => {
  modal = kind ? { kind, ...options } : null;
  update();
};
const settingsPage = (name) => show("settings", { name });
const close = () => show(null);
const openUrl = (url) => request("open", { url });
const remoteUrl = () => new URL(connection?.url || defaultUrl).origin + "/home";
function apply() {
  prefs = display(settings(store.global + "\n" + config));
  document.documentElement.style.setProperty(
    "--size",
    Math.min(32, Math.max(12, Number(prefs.size) || 18)) + "px",
  );
  document.body.classList.toggle("wide", prefs.width === "wide");
  document.body.classList.toggle("plain", prefs.art === "off");
  for (const [name, css] of Object.entries(bundled)) {
    let node = document.getElementById("style-" + name);
    if (!node) {
      node = document.createElement("style");
      node.id = "style-" + name;
      node.textContent = css;
      document.head.append(node);
    }
    node.disabled = prefs[snippetKey(name)] === "off" || localStyles.has(name);
  }
  if ("adoptedStyleSheets" in document) {
    const sheets = document.adoptedStyleSheets.filter(
      (sheet) => sheet !== activeStyles,
    );
    const enabled = [...localStyles].filter(
      ([name]) => prefs[snippetKey(name)] !== "off",
    );
    if (enabled.length) {
      activeStyles = scopedSnippets(
        Object.fromEntries(enabled),
        ":is(.canvas, .canvas *)",
      );
      sheets.push(activeStyles);
    }
    document.adoptedStyleSheets = sheets;
  }
}
let writes = Promise.resolve();
function setting(name, value) {
  config = setLine(config, name, value);
  const write = call,
    text = config;
  writes = writes.catch(() => {}).then(() => write("configure", { text }));
  writes.catch(error);
  apply();
  update();
}
const hooks = {
  update: (id) => {
    if (box?.id === id) update();
  },
  busy: (id, path) =>
    box?.id === id && page?.path === path && (page.dirty || page.saving),
  changed(id, path) {
    if (box?.id !== id) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refresh().catch(error), 300);
  },
  conflict(id, path) {
    if (box?.id === id) say("Both versions kept · " + path);
  },
};
function schedule() {
  if (!connection) return;
  const job = status(box.id);
  if (!job.running) {
    job.icon = "refresh-cw";
    job.label = "Changes pending";
  }
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 800);
}
async function refresh() {
  const current = box;
  const list = await call("list");
  if (box !== current) return;
  files = list;
  if (
    page &&
    !page.dirty &&
    !page.saving &&
    !same(file(page.path), page.stat)
  ) {
    if (file(page.path)) await open(page.path, false, false, true);
    else {
      say("Moved to trash · " + page.path);
      drop(page.path);
    }
  } else if (!page && list.length && (!available || mobileView === "editor"))
    await open((file("index.md") || list[0]).path, true, false, true);
  update();
}
async function save(doc = page) {
  if (!doc) return;
  clearTimeout(saveTimer);
  if (doc.saving) return doc.saving;
  if (!doc.dirty) return;
  doc.saving = (async () => {
    while (doc.dirty) {
      const text = doc.text;
      const stat = await call("write", {
        path: doc.path,
        data: encode(text),
        expected: doc.stat,
      });
      doc.stat = stat;
      if (file(doc.path)) Object.assign(file(doc.path), stat);
      else files = files.concat(stat);
      doc.dirty = doc.text !== text;
      schedule();
    }
  })();
  try {
    await doc.saving;
  } catch (e) {
    show("recover", { doc });
    throw e;
  } finally {
    doc.saving = null;
    update();
  }
}
window.flushBox = async () => {
  await save();
  await writes;
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) window.flushBox();
  else if (box) {
    refresh();
    schedule();
  }
});
async function switchBox(id, initial = false) {
  await window.flushBox();

  const next = forBox(id);
  const [list, text, remote] = await Promise.all([
    next("list"),
    next("settings"),
    next("connection"),
  ]);
  if (!initial) {
    await request("select", { box: id });
    store = await request("boxes");
  }
  if (page?.dirty) await save();
  clearTimeout(syncTimer);
  box = store.boxes.find((b) => b.id === id);
  call = next;
  files = list;
  config = text;
  connection = remote;
  localStyles = new Map();
  apply();
  reloadStyles(next).catch(error);
  version++;
  if (page?.url) URL.revokeObjectURL(page.url);
  page = null;
  tabs = [];
  trail = [];
  index = -1;
  folder = "";
  modal = null;
  sidebar = !mobile.matches;
  right = false;
  const last = localStorage.getItem("last:" + id);
  directories = [""];
  directoryIndex = 0;
  anchor = localStorage.getItem("anchor:" + id);
  try {
    const saved = JSON.parse(localStorage.getItem("recent:" + id) || "[]");
    recent = Array.isArray(saved) ? saved.filter(path => typeof path === "string") : [];
  } catch { recent = []; }
  mobileView = available && initial ? "home" :
    available && list.length && !file(last) ? "browse" : "editor";
  if (mobileView === "home") sidebar = false;
  const first =
    file(last) ||
    file("index.md") ||
    list.find((f) => f.path.endsWith(".md")) ||
    list[0];
  update();
  if (first && mobileView === "editor") await open(first.path);
  else if (!first && available) goHome();
  if (initial && store.connect) settingsPage("Sync");
  if (connection) syncNow();
  else if (!initial) status(id).label = "Local only";
  watchBoxes();
}
async function add(args) {
  const result = await request("create", args);
  if (result) await switchBox(result.id);
}
async function open(path, push = true, focus = false, background = false) {
  const token = ++version;
  await save();
  const stat = file(path);
  if (!stat) throw Error("No such file · " + path);
  const media = /\.(jpg|jpeg|png|webp|gif|mp4|webm|mp3|wav)$/i.test(path);
  const next = { path, stat, focus, text: "", dirty: false };
  if (stat.size > (media ? 24 : 3) * 1024 * 1024) next.unsupported = true;
  else {
    const data = await call("read", { path, expected: stat });
    if (token !== version) return;
    if (media) next.url = asset(data, path);
    else
      try {
        next.text = decode(data);
        if (next.text.includes("\0")) throw Error("binary");
        next.crlf = next.text.includes("\r\n");
        next.bom = data.startsWith("77u/");
      } catch {
        next.unsupported = true;
      }
  }
  if (token !== version) return;
  if (page?.dirty) {
    await save();
    if (page.path === path) return open(path, push, focus);
  }
  if (page?.url) URL.revokeObjectURL(page.url);
  page = next;
  localStorage.setItem("last:" + box.id, path);
  reading = false;
  if (push && trail[index] !== path) {
    trail = trail.slice(0, index + 1);
    trail.push(path);
    index++;
  }
  if (!tabs.includes(path)) tabs.push(path);
  if (available && !background) {
    mobileView = "editor";
    folder = path.slice(0, path.lastIndexOf("/") + 1);
    rememberPath(path);
  }
  if (mobile.matches && !background) sidebar = right = false;
  if (!background) modal = null;
  document.title = title(path) + " · " + box.name + " · YHWH Cloud";
  update();
  document
    .querySelector(".tab.active")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function navigate(n) {
  for (let i = index + n; trail[i]; i += n)
    if (file(trail[i])) {
      index = i;
      return open(trail[i], false);
    }
}
async function drop(path) {
  if (page?.path === path) await save();
  tabs = tabs.filter((t) => t !== path);
  if (page?.path === path) {
    if (page.url) URL.revokeObjectURL(page.url);
    page = null;
    version++;
    if (tabs.some(file)) return open(tabs.filter(file).at(-1));
  }
  close();
}
function fresh() {
  let name = folder + "Nameless";
  for (let i = 1; file(name + ".md"); i++) name = folder + "Nameless " + i;
  show("new", { value: name });
}
async function createNote(name, content = "", from = null) {
  name = name.trim();
  if (!name) throw Error("Enter a note name");
  const path = from ? name : name.replace(/\.md$/i, "") + ".md";
  if (!safe(path) || file(path))
    throw Error("Choose an unused name inside this box");
  if (!from) await save();
  const data = from
    ? await call("read", { path: from.path, expected: from.stat })
    : encode(content);
  const stat = await call("write", { path, data, expected: null });
  files = files.concat(stat);
  if (from) {
    await call("remove", { path: from.path, expected: from.stat });
    files = files.filter((f) => f.path !== from.path);
    tabs = tabs.filter((t) => t !== from.path);
    page = null;
  }
  schedule();
  await open(path, true, true);
}
let paths, findLink;
function links() {
  if (paths !== files) {
    paths = files;
    findLink = lookup(files.map((f) => f.path));
  }
  return findLink;
}
function resolve(link) {
  return links()(page?.path || "", link);
}
const actions = {
  files: () => files.map((f) => f.path),
  edit(doc, text) {
    doc.text =
      (doc.bom ? "\ufeff" : "") +
      text.sliceString(0, undefined, doc.crlf ? "\r\n" : "\n");
    doc.dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(doc).catch(error), 250);
  },
  async follow(link) {
    if (!link) return;
    if (/^https:\/\//i.test(link)) return openUrl(link);
    const path = resolve(link);
    if (path) return open(path);
    show("new", { value: link.split("#")[0] });
  },
  async image(link) {
    const path = resolve(link);
    if (!path || file(path).size > 16 * 1024 * 1024)
      throw Error("Missing image");
    return asset(await call("read", { path }), path);
  },
};
async function attach(input) {
  const doc = page,
    io = call;
  const path = "Attachments/" + input.name;
  if (input.size > 12 * 1024 * 1024)
    throw Error("Copy large files directly into " + box.path);
  const stat = await io("write", {
    path,
    data: encode(new Uint8Array(await input.arrayBuffer())),
    expected: null,
  });
  if (io !== call) return;
  files = files.concat(stat);
  if (doc === page && actions.view) {
    const v = actions.view;
    v.dispatch(v.state.replaceSelection("![[" + path + "]]"));
    v.focus();
  }
  schedule();
  update();
}
const commands = [
  ["file-plus", "New note", fresh, "N"],
  ["search", "Quick switcher", () => show("switch"), "O"],
  [
    "calendar-days",
    "Daily note",
    () => {
      const now = new Date();
      const path = new Date(+now - now.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 10);
      return file(path + ".md") ? open(path + ".md") : createNote(path);
    },
  ],
  [
    "files",
    "Files",
    () => {
      sidebar = !sidebar;
      right = false;
      update();
    },
  ],
  [
    "list",
    "Outline",
    () => {
      right = !right;
      if (mobile.matches) sidebar = false;
      update();
    },
  ],
  ["box", "Open another box", () => settingsPage("Boxes")],
  ["refresh-cw", "Sync", () => settingsPage("Sync")],
  ["globe", "Publish", () => settingsPage("Publish")],
  ["settings", "Settings", () => settingsPage("Editor"), ","],
  ["command", "Commands", () => show("commands"), "P"],
  ["search", "Search all notes", () => show("search"), "Shift+F"],
];
if (available) commands.push(["command", "Agent workshop", openAgent]);
function noteCommands() {
  if (!page || (available && mobileView !== "editor")) return [];
  const rows = [];
  if (!page.unsupported && !page.url) {
    rows.push([
      reading ? "pencil" : "book-open",
      reading ? "Edit note" : "Reading view",
      () => {
        reading = !reading;
        update();
      },
      "E",
    ]);
    rows.push([
      "code",
      prefs.live === "off" ? "Live preview" : "Source mode",
      () => {
        reading = false;
        setting("live", prefs.live === "off" ? "on" : "off");
      },
    ]);
    rows.push([
      "file-pen-line",
      "Rename or move",
      async () => {
        await save();
        show("rename", { value: page.path });
      },
    ]);
    if (!reading)
      rows.push([
        "paperclip",
        "Attach file",
        () => document.getElementById("attach").click(),
      ]);
  }
  rows.push(["trash-2", "Move to trash", () => show("delete")]);
  return rows;
}
function Icon({ name }) {
  return (
    <i aria-hidden="true" dangerouslySetInnerHTML={{ __html: icons[name] }} />
  );
}
function Tool({
  icon,
  label,
  action,
  active,
  children,
  cls = "",
  disabled = false,
}) {
  return (
    <button
      type="button"
      class={cls + (active ? " active" : "")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={action}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}
function Sync() {
  const job = status(box.id);
  return (
    <Tool
      cls={"sync " + job.icon}
      icon={job.icon}
      label={job.label}
      action={() => settingsPage("Sync")}
    />
  );
}
function Tree({ rows, prefix = "" }) {
  const [folded, fold] = useState({});
  const folders = new Map(),
    leaves = [];
  for (const path of rows) {
    const name = path.slice(prefix.length).split("/")[0];
    if (prefix + name === path) leaves.push(path);
    else {
      if (!folders.has(name)) folders.set(name, []);
      folders.get(name).push(path);
    }
  }
  return (
    <div class="tree">
      {Array.from(folders, ([name, list]) => {
        const path = prefix + name + "/";
        const closed =
          folded[name] ?? (!page?.path.startsWith(path) && folder !== path);
        return (
          <div key={name}>
            <Tool
              action={() => {
                folder = closed ? path : prefix;
                fold({ ...folded, [name]: !closed });
                update();
              }}
              icon={closed ? "chevron-right" : "chevron-down"}
              label={path}
            >
              <span>{name}</span>
            </Tool>
            {!closed && <Tree rows={list} prefix={path} />}
          </div>
        );
      })}
      {leaves.map((p) => (
        <Tool
          key={p}
          label={p}
          active={page?.path === p}
          action={() => {
            folder = prefix;
            open(p);
          }}
        >
          <span>{title(p)}</span>
        </Tool>
      ))}
    </div>
  );
}
const Files = memo(function Files() {
  const rows = files
    .map((f) => f.path)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return (
    <aside class="files">
      <header>
        <Tool
          icon="files"
          label="Files"
          active
          action={() => settingsPage("Boxes")}
        />
        <Tool
          icon="search"
          label="Search all notes"
          action={() => show("search")}
        />
        <div class="space" />
        <Tool icon="file-plus" label="New note" action={fresh} />
        <Tool
          icon="folder-plus"
          label="Create folder with note"
          action={() => show("new", { value: folder + "Folder/Nameless" })}
        />
        <Tool
          icon="panel-left"
          label="Hide files"
          action={() => {
            sidebar = false;
            update();
          }}
        />
      </header>
      <div class="box-name">
        <button onClick={() => settingsPage("Boxes")}>
          <b>{box.name}</b>
          <Icon name="chevrons-up-down" />
        </button>
      </div>
      <div class="scroll">
        {!rows.length ? (
          <p class="muted">No files yet</p>
        ) : (
          <Tree rows={rows} />
        )}
      </div>
      <footer>
        <Tool
          label="Switch box"
          icon="box"
          action={() => settingsPage("Boxes")}
        >
          {box.name}
        </Tool>
        <div class="space" />
        <Tool
          label="Settings"
          icon="settings"
          action={() => settingsPage(mobile.matches ? null : "Editor")}
        />
      </footer>
    </aside>
  );
});
function Outline() {
  const [related, showLinks] = useState(false);
  const headings = [...(page?.text || "").matchAll(/^(#{1,6}) (.+)$/gm)];
  return (
    <aside class="outline">
      <header>
        <Tool
          icon="list"
          label="Headings"
          active={!related}
          action={() => showLinks(false)}
        />
        <Tool
          icon="link"
          label="Backlinks"
          active={related}
          action={() => showLinks(true)}
        />
        {related ? "Backlinks" : "Outline"}
        <div class="space" />
        <Tool
          icon="panel-right"
          label="Hide outline"
          action={() => {
            right = false;
            update();
          }}
        />
      </header>
      {related && page ? (
        <Search target={page.path} key={page.path} />
      ) : (
        <div class="scroll">
          {headings.map((m, i) => (
            <button
              style={{ paddingLeft: m[1].length * 12 }}
              onClick={() => {
                if (reading)
                  document
                    .querySelectorAll("article :is(h1,h2,h3,h4,h5,h6)")
                    [i]?.scrollIntoView();
                else if (actions.view) {
                  const v = actions.view;
                  v.dispatch({
                    selection: {
                      anchor: v.state.doc.line(
                        page.text.slice(0, m.index).split("\n").length,
                      ).from,
                    },
                    scrollIntoView: true,
                  });
                  v.focus();
                }
                if (mobile.matches) {
                  right = false;
                  update();
                }
              }}
            >
              {m[2]}
            </button>
          ))}
          {!headings.length && <p class="muted">No headings</p>}
        </div>
      )}
    </aside>
  );
}
function AndroidHome() {
  const last = localStorage.getItem("last:" + box.id);
  return <section class="cloud-home">
    <div class="cloud-home-copy">
      <div class="cloud-home-brand">YHWH Cloud</div>
      <AgentWelcome Icon={Icon} heading="I left a light on in the wilderness."
        sync={connected() ? "Sync settings" : "Connect to a cloud"}
        actions={{home:fresh, places:()=>settingsPage("Boxes"), sync:()=>settingsPage("Sync"),
          settings:()=>settingsPage("Editor"), search:()=>show("search"), commands:()=>show("commands"),
          outline:commands[4][2], agent:openAgent}}/>
      <div class="cloud-home-files">
        <Tool icon="folder-open" label="Browse files" action={() => goDirectory("")}>Browse files</Tool>
        {file(last) && <Tool icon="history" label={"Continue " + title(last)} action={() => open(last)}>Continue {title(last)}</Tool>}
      </div>
    </div>
  </section>;
}
function Welcome() {
  return (
    <section class="welcome">
      <img src="favicon.svg" alt="LD" />
      <div class="eyebrow">
        {mode()} · {box.name}
      </div>
      <h1>
        {connected() ? "Mo. The b*sh is burning." : "Dave. I’m in the box."}
      </h1>
      <p>
        {connected()
          ? status(box.id).label
          : "Your notes live here, on this device."}
      </p>
      <button class="primary" onClick={fresh}>
        <Icon name="square-pen" /> New note
      </button>
      <button onClick={() => settingsPage("Boxes")}>
        <Icon name="folder-open" /> Open a box
      </button>
      <button onClick={() => settingsPage("Sync")}>
        <Icon name="cloud" />{" "}
        {connected() ? "Sync settings" : "Connect to a cloud"}
      </button>
    </section>
  );
}
function Workspace() {
  const dock = available && <MobileDock Tool={Tool} Sync={Sync} view={mobileView}
    home={goHome} places={() => settingsPage("Boxes")}
    history={() => { mobileView = "recent"; sidebar = right = false; close(); }}
    create={() => show("create")} settings={() => settingsPage(mobile.matches ? null : "Editor")} />;
  if (available && mobileView === "home") return <main>
    <AndroidHome/>
    {dock}
  </main>;
  if (available && mobileView !== "editor") return <main>
    <MobileFiles Tool={Tool} Icon={Icon} files={files} recent={recent} box={box} prefix={folder}
      browse={mobileView === "browse"} anchor={anchor} canBack={directoryIndex > 0}
      canForward={directoryIndex + 1 < directories.length} go={goDirectory}
      step={n => goDirectory(directories[directoryIndex += n], false)}
      pin={() => { anchor = folder; localStorage.setItem("anchor:" + box.id, anchor); say("Working bookmark set"); }}
      drawer={commands[3][2]} search={() => show("switch")} refresh={refresh}
      more={() => show("commands")} open={open}
      menu={async path => { await open(path); if (page?.path === path) show("commands"); }} />
    {dock}
  </main>;
  return (
    <main>
      <header class="tabs desktop">
        {!sidebar && (
          <Tool label="Show files" icon="panel-left" action={commands[3][2]} />
        )}
        <nav>
          {tabs.map((p) => (
            <div class={"tab " + (p === page?.path ? "active" : "")} key={p}>
              <Tool icon="file-text" label={p} action={() => open(p)}>
                <span>{title(p)}</span>
              </Tool>
              <Tool
                icon="x"
                label={"Close " + title(p)}
                action={() => drop(p)}
              />
            </div>
          ))}
        </nav>
        <Tool icon="plus" label="New note" action={fresh} />
        <div class="space" />
        <Tool icon="panel-right" label="Outline" action={commands[4][2]} />
      </header>
      <header class="bar">
        <Tool
          cls="mobile"
          icon={available ? "menu" : "panel-left"}
          label="Show files"
          action={commands[3][2]}
        />
        <Tool
          cls="desktop"
          icon="arrow-left"
          label="Back"
          action={() => navigate(-1)}
          disabled={index < 1}
        />
        <Tool
          cls="desktop"
          icon="arrow-right"
          label="Forward"
          action={() => navigate(1)}
          disabled={index >= trail.length - 1}
        />
        <button class="crumb" onClick={() => show("switch")}>
          <span>
            {page?.path.includes("/")
              ? page.path
                  .slice(0, page.path.lastIndexOf("/"))
                  .replaceAll("/", " / ") + " / "
              : ""}
            <b>{page ? title(page.path) : box.name}</b>
          </span>
        </button>
        {page && !page.unsupported && !page.url && (
          <Tool
            icon={reading ? "pencil" : "book-open"}
            label={reading ? "Edit note" : "Reading view"}
            action={noteCommands()[0][2]}
          />
        )}
        {page && <AgentButton compact/>}
        <Tool
          icon={available ? "ellipsis-vertical" : "more-horizontal"}
          label="More"
          action={() => show("commands")}
        />
      </header>
      <section class="canvas yc-document">
        {!page ? (
          available ? <AndroidHome/> : <Welcome />
        ) : page.unsupported ? (
          <div class="welcome">
            <Icon name="file" />
            <b>{page.path}</b>
            <p>
              This file syncs in the background. Open it from the folder to view
              it.
            </p>
          </div>
        ) : available && page.url && /\.(jpg|jpeg|png|gif|webp)$/i.test(page.path) ? (
          <MobilePhoto key={page.path} page={page} files={files} open={open} Tool={Tool}/>
        ) : page.url ? (
          <div class="media">
            {/\.(mp4|webm|wav|mp3)$/i.test(page.path) ? (
              <video src={page.url} controls />
            ) : (
              <img src={page.url} />
            )}
          </div>
        ) : reading ? (
          <Reading page={page} actions={actions} />
        ) : (
          <Editor
            page={page}
            actions={actions}
            live={prefs.live !== "off"}
            spellcheck={prefs.spelling === "on"}
          />
        )}
      </section>
      {page &&
        !reading &&
        !page.url &&
        !page.unsupported &&
        prefs.toolbar !== "off" && (
          <div
            class="format"
            role="toolbar"
            onMouseDown={(e) => e.preventDefault()}
          >
            {formats.map((item) => (
              <Tool
                icon={item[0]}
                label={item[1]}
                action={() => format(actions.view, item)}
              />
            ))}
            <Tool
              icon="paperclip"
              label="Attach file"
              action={() => document.getElementById("attach").click()}
            />
          </div>
        )}
      {dock || <footer class="mobile dock">
        <Tool
          label="Home"
          action={() =>
            file("index.md") ? open("index.md") : settingsPage("Boxes")
          }
        >
          ~
        </Tool>
        <Tool label="Quick switcher" action={() => show("switch")}>
          cd
        </Tool>
        <Tool label="New note" icon="square-pen" action={fresh} />
        <Tool
          label="Settings"
          icon="settings"
          action={() => settingsPage(mobile.matches ? null : "Editor")}
        />
        <Sync />
      </footer>}
    </main>
  );
}
function Row({ name, info, children }) {
  return (
    <div class="row">
      <div>
        <b>{name}</b>
        {info && <small>{info}</small>}
      </div>
      {children}
    </div>
  );
}
function Toggle({ name, info, id, enabled = prefs[id] !== "off" }) {
  return (
    <Row name={name} info={info}>
      <button
        class="toggle"
        role="switch"
        aria-label={name}
        aria-checked={enabled}
        onClick={() => setting(id, enabled ? "off" : "on")}
      />
    </Row>
  );
}
async function restoreFolder(id) {
  const granted = await request("create", { pick: true, restore: id });
  if (!granted) return;
  if (box.id === id) await switchBox(id);
  say("Folder access restored.");
}
function Boxes() {
  return (
    <>
      {store.boxes.map((b) => (
        <Row name={b.name} info={b.path}>
          {available && b.path.startsWith("content://") && (
            <button class="minor" onClick={() => restoreFolder(b.id)}>
              Restore access
            </button>
          )}
          <button
            class="minor"
            onClick={() => (b.id === box.id ? close() : switchBox(b.id))}
          >
            {b.id === box.id ? "Current" : "Open"}
          </button>
        </Row>
      ))}
      <Row name="Connected clouds" info="Manage sync for all your boxes.">
        <button class="minor" onClick={() => settingsPage("Sync")}>
          Manage
        </button>
      </Row>
      <Row
        name="Open a folder"
        info="Use existing files in place. Choose /mnt/horeb if you’ve set it up."
      >
        <button class="minor" onClick={() => add({ pick: true })}>
          Browse
        </button>
      </Row>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add({ name: e.currentTarget.elements.boxName.value });
        }}
      >
        <label>
          New local box
          <input name="boxName" required placeholder="Box name" />
        </label>
        <button class="primary">Create box</button>
      </form>
    </>
  );
}
async function publication() {
  const url = new URL("/dav/docs/", connection?.url || defaultUrl).href;
  const name = "Documentation";
  const previous = store.boxes.find((b) => b.name === name);
  if (previous) {
    const remote = await forBox(previous.id)("connection");
    if (!remote && !(await forBox(previous.id)("list")).length) {
      await switchBox(previous.id);
      store.connect = url;
      settingsPage("Sync");
      return;
    }
    if (remote?.url !== url)
      throw Error(
        "A different box already uses Documentation. Use Boxes to create a new one.",
      );
    await switchBox(previous.id);
    return;
  }
  await add({ name });
  if (files.length || connection)
    throw Error("Start with an empty box for publication.");
  store.connect = url;
  settingsPage("Sync");
}
// Account metadata is local. A disconnected drive or an unreachable
// server must not prevent removing a connection from the list.
function ConnectedClouds({ busy, setBusy }) {
  const [others, setOthers] = useState([]);
  const [pending, confirm] = useState(null);
  const [message, report] = useState("");
  useEffect(() => {
    let gone = false;
    const load = async (b) => {
      const remote = await forBox(b.id)("connection");
      return remote && { ...b, ...remote };
    };
    Promise.allSettled(store.boxes.filter((b) => b.id !== box.id).map(load))
      .then((results) => {
        if (gone) return;
        setOthers(results.map((r) => r.value).filter(Boolean));
        if (results.some((r) => r.status === "rejected"))
          report("Some saved connections could not be read.");
      });
    return () => {
      gone = true;
    };
  }, [box.id]);
  async function disconnect(id) {
    setBusy(true);
    report("");
    try {
      // Use the same lock as sync. Keep the local folder, unsynced edits
      // and reconciliation history so reconnecting is safe.
      await forBox(id)("connect", { url: "" });
      if (id === box.id) {
        clearTimeout(syncTimer);
        connection = null;
        store.connect = null;
      }
      Object.assign(status(id), { icon: "hard-drive", label: "Local only" });
      setOthers((rows) => rows.filter((b) => b.id !== id));
      confirm(null);
      update();
    } catch (e) {
      report(e.message);
    } finally {
      setBusy(false);
    }
  }
  const rows = connection ? [{ ...box, ...connection }, ...others] : others;
  if (!rows.length && !message) return null;
  return (
    <>
      <h3>Connected clouds</h3>
      {rows.map(({ id, name, url, user }) => (
        <div key={id}>
          <Row name={name + " · " + user} info={url}>
            <button
              class="minor"
              aria-label={"Remove cloud from " + name}
              disabled={busy || (id === box.id && status(id).running)}
              onClick={() => confirm(id)}
            >
              Remove
            </button>
          </Row>
          {pending === id && (
            <div class="disconnect">
              <p>
                Stop syncing <b>{name}</b> and forget its sign-in on this device?
                Local files, unsynced edits and server files will stay in place.
              </p>
              <button disabled={busy} onClick={() => confirm(null)}>Cancel</button>
              <button class="minor" disabled={busy} onClick={() => disconnect(id)}>
                Disconnect
              </button>
            </div>
          )}
        </div>
      ))}
      {message && <p role="alert">{message}</p>}
    </>
  );
}
function Cloud() {
  const [busy, setBusy] = useState(false);
  const job = status(box.id);
  async function connect(e) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    let url = new URL(
      form.url.includes("://") ? form.url : "https://" + form.url,
    );
    if (url.pathname === "/") url.pathname = "/dav/main/";
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    if (url.pathname === "/dav/") throw Error("Choose one box under /dav/");
    if (
      /^\/dav\/docs(?:\/|$)/i.test(decodeURIComponent(url.pathname)) &&
      !e.currentTarget.elements.confirmPublic?.checked
    ) {
      e.currentTarget.querySelector(".public").hidden = false;
      return;
    }
    const target = box,
      io = call;
    setBusy(true);
    try {
      await save();
      if (box !== target) return;
      await io("connect", { ...form, url: url.href });
      const remote = await io("connection");
      if (box !== target) return;
      connection = remote;
      store.connect = null;
      await syncNow();
    } finally {
      setBusy(false);
      update();
    }
  }
  return (
    <>
      <Row
        name={
          connection ? "Exodus · " + connection.user : "Genesis · Local only"
        }
        info={connection ? connection.url : box.path}
      >
        <Sync />
      </Row>
      {connection && (
        <>
          <Row
            name={job.label}
            info={
              connection.temporary
                ? "No system keyring available. Enter the password again after restarting."
                : "Files stay on this device when disconnected."
            }
          >
            <button class="minor" disabled={job.running} onClick={syncNow}>
              Sync now
            </button>
          </Row>
          {job.label.startsWith("Review ") &&
            job.label.includes("deletions") && (
              <button onClick={() => show("confirmDeletes")}>
                Review deletions
              </button>
            )}
          <Row
            name="Remote box"
            info="Inspect the server copy and Git history in the web editor."
          >
            <button class="minor" onClick={() => openUrl(remoteUrl())}>
              Sign in
            </button>
          </Row>
        </>
      )}
      <ConnectedClouds busy={busy} setBusy={setBusy} />
      {(!connection || job.icon === "cloud-off" || connection.temporary) && (
        <form onSubmit={connect}>
          <h3>Connect to a cloud</h3>
          <label>
            WebDAV box URL
            <input
              name="url"
              required
              defaultValue={connection?.url || store.connect || defaultUrl}
              autoCapitalize="none"
              spellcheck={false}
            />
          </label>
          <label>
            Username
            <input
              name="user"
              required
              defaultValue={connection?.user || ""}
              autoCapitalize="none"
              autoComplete="username"
            />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </label>
          <p>
            Sync every visible file in <b>{box.name}</b> both ways, including
            deletions. Different edits are saved as conflict copies.
          </p>
          <label
            class="public"
            hidden={
              (store.connect || connection?.url) !==
              new URL(
                "/dav/docs/",
                connection?.url || store.connect || defaultUrl,
              ).href
            }
          >
            <input type="checkbox" name="confirmPublic" /> I want every file in
            this box to be public.
          </label>
          <button class="primary" disabled={busy || job.running}>
            Connect and sync
          </button>
        </form>
      )}
      <Row name="Web editor" info="Sign in without linking this box.">
        <button
          class="minor"
          onClick={() =>
            window.AndroidCloud ? request("server") : openUrl(remoteUrl())
          }
        >
          Open
        </button>
      </Row>
      <SetupPlan />
      <Row name="Host your own server">
        <button
          class="minor"
          onClick={() => openUrl("https://cloud.digitalocean.com/droplets/new")}
        >
          DigitalOcean
        </button>
      </Row>
    </>
  );
}
function SetupPlan() {
  const [domain, setDomain] = useState("");
  const host = domain.trim().toLowerCase();
  const valid =
    host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host);
  return (
    <details>
      <summary>Plan a new server</summary>
      <label>
        Hostname in Cloudflare
        <input
          placeholder="notes.example.org"
          autoCapitalize="none"
          autoCorrect="off"
          value={domain}
          onInput={(e) => setDomain(e.target.value)}
        />
      </label>
      {valid ? (
        <>
          <p>
            Private sync at https://{host}/dav/main/
            <br />
            Public site at https://{host}/docs/
          </p>
          <p>
            Run this preview from the YHWH Cloud source folder. Setup requires a
            registered domain and a paid DigitalOcean server.
          </p>
          <pre>python3 scripts/provision-cloud.py {host} --json</pre>
          <button
            class="minor"
            onClick={() => openUrl("https://yhwhs.cloud/docs/Hosting")}
          >
            Setup instructions
          </button>
        </>
      ) : (
        <p>
          {host
            ? "Use a full hostname without a path."
            : "Preview the addresses and setup command. No purchase or DNS changes."}
        </p>
      )}
    </details>
  );
}

// A private source never syncs directly to the public destination. Stage the
// exact copies in memory for review before writing to a second local box.
function PublishNotes() {
  const [targets, setTargets] = useState([]);
  const [id, select] = useState("");
  const [query, filter] = useState("");
  const [chosen, choose] = useState(new Set());
  const [review, preview] = useState(null);
  const [busy, working] = useState(false);
  const [message, report] = useState("");
  const target = targets.find((b) => b.id === id);
  useEffect(() => {
    let gone = false;
    Promise.all(
      store.boxes
        .filter((b) => b.id !== box.id)
        .map(async (b) => {
          const c = await forBox(b.id)("connection").catch(() => null);
          return c && new URL(c.url).pathname === "/dav/docs/"
            ? { ...b, ...c }
            : null;
        }),
    ).then((list) => {
      if (gone) return;
      const connected = list.filter(Boolean);
      setTargets(connected);
      select(connected[0]?.id || "");
    });
    return () => {
      gone = true;
    };
  }, [box.id]);
  if (!target) return null;
  const matches = files.filter(
    (f) => canPublish(f) && f.path.toLowerCase().includes(query.toLowerCase()),
  );
  async function prepare() {
    const io = call;
    working(true);
    report("");
    try {
      await save();
      if (io !== call) return;
      const existing = new Map(
        (await forBox(target.id)("list")).map((f) => [f.path, f]),
      );
      const drafts = [];
      let total = 0;
      for (const path of chosen) {
        const f = file(path);
        if (!f || (total += f.size) > 8 * 1024 * 1024)
          throw Error("Review up to 8 MiB at a time.");
        const text = publicCopy(
          f,
          decode(await io("read", { path, expected: f })),
        );
        drafts.push({ path, text, expected: existing.get(path) ?? null });
      }
      preview(drafts);
    } catch (e) {
      report(e.message);
    } finally {
      working(false);
    }
  }
  async function publish() {
    working(true);
    const io = forBox(target.id);
    let written = 0;
    try {
      const c = await io("connection");
      if (c?.url !== target.url || c.user !== target.user)
        throw Error("Server changed. Reopen Publish.");
      for (const { path, text, expected } of review) {
        await io("write", { path, data: encode(text), expected });
        written++;
      }
      report(
        "Saved to " +
          target.name +
          ". Check Sync in that box for upload status.",
      );
    } catch (e) {
      report(written + " of " + review.length + " saved. " + e.message);
    } finally {
      if (written) run(target.id, hooks);
      preview(null);
      choose(new Set());
      working(false);
    }
  }
  return (
    <details>
      <summary>Publish selected notes</summary>
      <p>
        Copy Markdown to <b>{target.name}</b> at {target.url}. Only selected
        notes are copied. Frontmatter is removed. Linked files stay behind.
      </p>
      {message && <p role="status">{message}</p>}
      {review ? (
        <>
          {review.map(({ path, text, expected }) => (
            <details key={path}>
              <summary>
                {expected ? "Replace" : "Add"} · {path}
              </summary>
              <pre>{text}</pre>
            </details>
          ))}
          <p>
            Anyone can read these copies after sync. Private edits made later
            stay in this box.
          </p>
          <button class="primary" disabled={busy} onClick={publish}>
            Publish {review.length} {review.length === 1 ? "note" : "notes"}{" "}
            publicly
          </button>
          <button disabled={busy} onClick={() => preview(null)}>
            Back
          </button>
        </>
      ) : (
        <>
          {targets.length > 1 && (
            <select
              aria-label="Public box"
              value={id}
              disabled={busy}
              onChange={(e) => select(e.target.value)}
            >
              {targets.map((t) => (
                <option value={t.id}>
                  {t.name} · {t.url}
                </option>
              ))}
            </select>
          )}
          <input
            placeholder="Filter notes…"
            value={query}
            onInput={(e) => filter(e.target.value)}
          />
          <div class="publish-list">
            {matches.slice(0, 100).map(({ path }) => (
              <label key={path}>
                <input
                  type="checkbox"
                  checked={chosen.has(path)}
                  disabled={busy}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(path);
                    else next.delete(path);
                    choose(next);
                  }}
                />
                {path}
              </label>
            ))}
            {matches.length > 100 && (
              <small>Showing the first 100. Filter to narrow this list.</small>
            )}
            {!matches.length && <small>No matching notes</small>}
          </div>
          <button
            class="primary"
            disabled={!chosen.size || busy}
            onClick={prepare}
          >
            Review {chosen.size || ""} selected
          </button>
        </>
      )}
    </details>
  );
}
function Source({ global }) {
  const [text, setText] = useState(global ? store.personal : config);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        await writes;
        if (global) {
          await request("global", { text });
          store = await request("boxes");
        } else {
          await call("configure", { text });
          config = text;
        }
        apply();
        say("Settings saved");
      }}
    >
      <p>
        {global
          ? store.primary || "Global settings"
          : box.path + "/.yhwh/settings"}
      </p>
      <textarea
        aria-label="Settings source"
        spellcheck={false}
        placeholder={"size 18\nlive on\nwidth readable"}
        value={text}
        onInput={(e) => setText(e.target.value)}
      />
      <button class="primary">Save settings</button>
    </form>
  );
}
const groups = [
  ["sliders-horizontal", "Editor"],
  ["palette", "Appearance"],
  ["box", "Boxes"],
  ["keyboard", "Hotkeys"],
  ["refresh-cw", "Sync"],
  ["globe", "Publish"],
  ["file-text", "Box settings"],
  ["terminal", "Global settings"],
  ["circle-help", "About"],
];
function Settings() {
  const name = modal.name;
  return (
    <div class={"settings " + (name ? "section" : "")}>
      <nav>
        <header>
          <b>Settings</b>
          <div class="space" />
          <Tool cls="mobile" label="Close settings" icon="x" action={close} />
        </header>
        <AgentButton/>
        {available && <Tool icon="arrow-down-to-line" label={window.YhwhIOS ? "App updates" : "Update All"} action={() => request("updates")}>{window.YhwhIOS ? "App updates" : "Update All"}</Tool>}
        {groups.map(([icon, label]) => (
          <Tool
            icon={icon}
            label={label}
            active={name === label}
            action={() => settingsPage(label)}
          >
            {label}
          </Tool>
        ))}
        <div class="space" />
        <small>
          {box.name} · {mode()}
        </small>
      </nav>
      <section key={name}>
        <header>
          <Tool
            cls="mobile"
            label="All settings"
            icon="chevron-left"
            action={() => settingsPage(null)}
          />
          <strong>{name}</strong>
          <div class="space" />
          <Tool label="Close settings" icon="x" action={close} />
        </header>
        <div class="scroll">
          {name === "Editor" && (
            <>
              <Toggle
                name="Live preview"
                info="Reveal Markdown syntax on the active line."
                id="live"
              />
              <Toggle
                name="Spellcheck"
                id="spelling"
                enabled={prefs.spelling === "on"}
              />
              <Toggle name="Formatting toolbar" id="toolbar" />
              <Row name="Readable line length">
                <select
                  value={prefs.width || "readable"}
                  onChange={(e) => setting("width", e.target.value)}
                >
                  <option value="readable">Readable</option>
                  <option value="wide">Full width</option>
                </select>
              </Row>
              <Row name="Local files" info={box.path}>
                <button class="minor" onClick={() => settingsPage("Boxes")}>
                  Manage
                </button>
              </Row>
            </>
          )}
          {name === "Appearance" && (
            <>
              <Row name="Theme" info={available ? "YHWH Mobile" : "Everforest Dark"}>
                <div class="swatches">
                  {(available ? ["#17171c", "#c5b3f3", "#d8bc86", "#f0a7a7", "#eae7ef"] : ["#22282c", "#a7c080", "#dbbc7f", "#e67e80", "#7fbbb3"]).map(
                    (color) => (
                      <i style={{ background: color }} />
                    ),
                  )}
                </div>
              </Row>
              <Row name="Text size" info={(prefs.size || 18) + " px"}>
                <input
                  aria-label="Text size"
                  type="range"
                  min="12"
                  max="32"
                  value={prefs.size || 18}
                  onInput={(e) => setting("size", e.target.value)}
                />
              </Row>
              <Toggle name="Wadi el-Hol tracing" id="art" />
              <Row
                name="CSS snippets"
                info="Read styles from .obsidian/snippets and .yhwh/snippets."
              >
                <button class="minor" onClick={() => reloadStyles(call)}>
                  Reload
                </button>
              </Row>
              {snippetNames().map((id) => (
                <Toggle
                  name={id}
                  key={id}
                  info={localStyles.has(id) ? "Box style" : ""}
                  id={snippetKey(id)}
                />
              ))}
            </>
          )}
          {name === "Boxes" && <Boxes />}
          {name === "Hotkeys" &&
            [
              ...commands,
              ...noteCommands(),
              ["", "Save", "", "S"],
              ["", "Find", "", "F"],
              ["", "Bold", "", "B"],
              ["", "Italic", "", "I"],
              ["", "Wiki link", "", "K"],
            ]
              .filter((c) => c[3])
              .map(([, label, , key]) => (
                <Row name={label}>
                  <kbd>
                    {/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} + {key}
                  </kbd>
                </Row>
              ))}
          {name === "Sync" && <Cloud />}
          {name === "Publish" && (
            <>
              <p>
                Use a separate box for public writing. Files in a public box are
                readable by anyone with the address.
              </p>
              <Row
                name="Documentation"
                info={
                  "Open a separate local box and connect it to " +
                  new URL("/dav/docs/", connection?.url || defaultUrl).href
                }
              >
                <button class="minor" onClick={publication}>
                  Set up
                </button>
              </Row>
              <PublishNotes />
              <Row
                name="Choose a publishing box"
                info="Keep private work in a different box."
              >
                <button class="minor" onClick={() => settingsPage("Boxes")}>
                  Boxes
                </button>
              </Row>
              <Row
                name="Server permissions"
                info="In your server dashboard, give readers read access only to the box you want to share."
              >
                <button class="minor" onClick={() => openUrl(remoteUrl())}>
                  Manage
                </button>
              </Row>
              <SetupPlan />
              <Row name="Domain and DNS">
                <button
                  class="minor"
                  onClick={() => openUrl("https://dash.cloudflare.com/")}
                >
                  Cloudflare
                </button>
              </Row>
              {connection && (
                <Row
                  name="Box address"
                  info={connection.url.replace("/dav/", "/")}
                >
                  <button
                    class="minor"
                    onClick={() =>
                      openUrl(connection.url.replace("/dav/", "/"))
                    }
                  >
                    Visit
                  </button>
                </Row>
              )}
            </>
          )}
          {(name === "Box settings" || name === "Global settings") && (
            <Source global={name === "Global settings"} />
          )}
          {name === "About" && (
            <>
              <img class="sinai" src="sinai.png" alt="Sinai" />
              <h3>YHWH Cloud · {mode()}</h3>
              <p>
                {connected()
                  ? "Mo. The b*sh is burning. I’ll meet you at /mnt/horeb."
                  : "Dave. I’m in the box. Please stop knocking on the lid."}
              </p>
              <button
                onClick={() =>
                  openUrl("https://github.com/new-human-shell/yhwh-cloud")
                }
              >
                Source code <Icon name="arrow-up-right" />
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
function Search({ target }) {
  const [query, search] = useState("");
  const [matches, setMatches] = useState([]);
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    const needle = query.trim().toLowerCase();
    let cancelled = false;
    setMatches([]);
    setLooking(!!needle || !!target);
    if (!needle && !target) return;
    const resolve = links();
    const timer = setTimeout(async () => {
      const results = [];
      const read = call;
      for (const f of files) {
        if (cancelled || results.length >= 100) break;
        if (f.path === target) continue;
        if (!/\.(?:md|txt|markdown)$/i.test(f.path) || f.size > 3 * 1024 * 1024)
          continue;
        try {
          const text =
            f.path === page?.path
              ? page.text
              : decode(await read("read", { path: f.path }));
          const i = target
            ? backlink(text, f.path, target, resolve)
            : text.toLowerCase().indexOf(needle);
          if (i < 0) continue;
          results.push({
            path: f.path,
            excerpt: text.slice(Math.max(0, i - 36), i + 80),
          });
          if (!cancelled && results.length % 5 === 1) setMatches([...results]);
        } catch {
          /* An external editor can move a file during search. */
        }
      }
      if (!cancelled) {
        setLooking(false);
        setMatches(results);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, target, box.id]);
  return (
    <div class={"palette" + (target ? " backlinks" : "")}>
      {!target && (
        <input
          autoFocus
          placeholder="Search all notes…"
          onInput={(e) => search(e.target.value)}
        />
      )}
      <small>
        {looking
          ? "Searching…"
          : matches.length +
            (matches.length === 100 ? "+" : "") +
            (matches.length === 1 ? " matching file" : " matching files")}
      </small>
      <div class="scroll">
        {matches.map(({ path, excerpt }) => (
          <button class="match" onClick={() => open(path)}>
            <b>{path}</b>
            <small>{excerpt}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
function Palette() {
  const [query, search] = useState("");
  const [selected, select] = useState(0);
  const notes = modal.kind === "switch";
  const rows = (
    notes
      ? files.map((f) => ["file-text", f.path, () => open(f.path)])
      : [...noteCommands(), ...commands]
  )
    .filter((c) => c[1].toLowerCase().includes(query.toLowerCase()))
    .slice(0, 100);
  const choose = (i) => {
    if (rows[i]) {
      close();
      rows[i][2]();
    }
  };
  return (
    <div class="palette">
      <input
        autoFocus
        placeholder={notes ? "Find a file…" : "Type a command…"}
        onInput={(e) => {
          search(e.target.value);
          select(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") choose(selected);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            select(
              Math.max(
                0,
                Math.min(
                  rows.length - 1,
                  selected + (e.key === "ArrowDown" ? 1 : -1),
                ),
              ),
            );
            requestAnimationFrame(() =>
              document
                .querySelector(".palette .active")
                ?.scrollIntoView({ block: "nearest" }),
            );
          }
        }}
      />
      <div class="scroll">
        {rows.map(([icon, label, , key], i) => (
          <Tool
            icon={icon}
            label={label}
            active={selected === i}
            action={() => choose(i)}
          >
            <span>{label}</span>
            {key && <kbd>{key}</kbd>}
          </Tool>
        ))}
        {!rows.length && <p>No matches</p>}
      </div>
    </div>
  );
}
function Dialog() {
  const { kind, value } = modal;
  const ref = useRef();
  useLayoutEffect(() => {
    ref.current.showModal();
    const field = ref.current.querySelector("[autofocus]");
    if (field) {
      field.focus();
      field.select();
    }
  }, []);
  async function submit(e) {
    e.preventDefault();
    const name = e.currentTarget.elements.note?.value;
    if (kind === "delete") {
      await save();
      const path = page.path;
      await call("remove", { path, expected: page.stat });
      files = files.filter((f) => f.path !== path);
      await drop(path);
      schedule();
    } else if (kind === "recover") {
      const doc = modal.doc;
      const stat = await call("write", {
        path: name,
        data: encode(doc.text),
        expected: null,
      });
      files = files.concat(stat);
      doc.dirty = false;
      await open(name);
      schedule();
    } else if (kind === "confirmDeletes") {
      close();
      run(box.id, hooks, true);
    } else await createNote(name, "", kind === "rename" ? page : null);
  }
  return (
    <dialog
      ref={ref}
      aria-label={kind === "settings" ? "Settings" : kind}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      {kind === "settings" ? (
        <Settings />
      ) : kind === "create" ? (
        <section class="palette">
          <header><strong>New</strong><div class="space"/><Tool icon="x" label="Close menu" action={close}/></header>
          <Tool icon="file-plus" label="File" action={fresh}>File</Tool>
          <Tool icon="folder-plus" label="Folder with note" action={() => show("new", {value: folder + "Folder/Nameless"})}>Folder with note</Tool>
        </section>
      ) : kind === "search" ? (
        <Search />
      ) : kind === "commands" || kind === "switch" ? (
        <Palette />
      ) : (
        <form class="prompt" onSubmit={submit}>
          <header>
            <strong>
              {
                {
                  new: "New note",
                  rename: "Rename or move",
                  delete: "Move to trash?",
                  recover: "File changed on disk",
                  confirmDeletes: "Apply deletions?",
                }[kind]
              }
            </strong>
            <div class="space" />
            <Tool icon="x" label="Cancel" action={close} />
          </header>
          {kind === "recover" && (
            <p>Save this draft separately to keep both versions.</p>
          )}
          {kind === "delete" ? (
            <p>
              {page.path}{" "}
              {connection && "will also be removed from the server."}
            </p>
          ) : kind === "confirmDeletes" ? (
            <p>
              {status(box.id).label}. This will remove missing files from the
              other side.
            </p>
          ) : (
            <input
              name="note"
              aria-label="Note name"
              autoFocus
              required
              defaultValue={value || page?.path + " (draft).md"}
            />
          )}
          <button class="primary">
            {kind === "delete"
              ? "Move to trash"
              : kind === "new"
                ? "Create"
                : kind === "confirmDeletes"
                  ? "Apply"
                  : "Save"}
          </button>
        </form>
      )}
      {toast && (
        <div role="status" class="toast">
          {toast}
        </div>
      )}
    </dialog>
  );
}
function App() {
  return (
    <>
      <div class="layout">
        <nav class="rail desktop">
          <Tool label="About YHWH" action={() => settingsPage("About")}>
            <img src="favicon.svg" alt="LD" />
          </Tool>
          {[0, 1, 2, 9, 6].map((i) => (
            <Tool
              icon={commands[i][0]}
              label={commands[i][1]}
              action={commands[i][2]}
            />
          ))}
          <div class="space" />
          <Tool
            icon="boxes"
            label="Open another box"
            action={() => settingsPage("Boxes")}
          />
          <Tool
            icon="settings"
            label="Settings"
            action={() => settingsPage(mobile.matches ? null : "Editor")}
          />
        </nav>
        {(sidebar || right) && (
          <div
            class="scrim mobile"
            onClick={() => {
              sidebar = right = false;
              update();
            }}
          />
        )}
        {sidebar && (
          <Files
            key={box.id}
            list={files}
            active={page?.path}
            folder={folder}
          />
        )}
        <Workspace />
        {right && <Outline />}
      </div>
      <footer class="status desktop">
        <button onClick={() => settingsPage("About")}>𐤉𐤄𐤅𐤄　{mode()}</button>
        <span>{page?.path}</span>
        <div class="space" />
        {page && !page.url && !page.unsupported && (
          <span>{page.text.match(/\S+/g)?.length || 0} words</span>
        )}
        <Sync />
      </footer>
      <input
        id="attach"
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files[0];
          if (f) attach(f);
          e.target.value = "";
        }}
      />
      {modal && <Dialog key={modal.kind} />}
      {toast && !modal && (
        <div role="status" class="toast">
          {toast}
        </div>
      )}
    </>
  );
}
window.boxBack = () => {
  if (modal) {
    if (modal.kind === "settings" && mobile.matches && modal.name)
      settingsPage(null);
    else close();
  } else if (mobile.matches && (sidebar || right)) {
    sidebar = right = false;
    update();
  } else if (available && mobileView === "home") {
    const cancel = document.querySelector(".welcome-line-edit [aria-label='Cancel editing']");
    if (!cancel) return false;
    cancel.click();
  } else if (available && mobileView === "recent") {
    goDirectory(directories[directoryIndex], false);
  } else if (available && mobileView === "browse") {
    if (directoryIndex === 0) goHome();
    else goDirectory(directories[--directoryIndex], false);
  } else if (reading) {
    reading = false;
    update();
  } else if (available && page) {
    goDirectory(page.path.slice(0, page.path.lastIndexOf("/") + 1));
  } else if (index > 0) navigate(-1);
  else return false;
  return true;
};
document.addEventListener("keydown", (e) => {
  if (modal || !box) return;
  if (e.key === "Escape" && (sidebar || right) && mobile.matches) {
    window.boxBack();
    return;
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = (e.shiftKey ? "Shift+" : "") + e.key.toUpperCase();
  const action = [
    ...commands,
    ...noteCommands(),
    ["", "", () => save(), "S"],
  ].find((c) => c[3] === key);
  if (action) {
    e.preventDefault();
    action[2]();
  }
});
let touch;
document.addEventListener(
  "touchstart",
  (e) => {
    touch = e.touches.length === 1 && !e.target.closest?.(".phone-photo") ? e.touches[0] : null;
  },
  { passive: true },
);
document.addEventListener(
  "touchend",
  (e) => {
    if (!touch || !mobile.matches || modal) return;
    const end = e.changedTouches[0],
      dx = end.clientX - touch.clientX;
    if (Math.abs(end.clientY - touch.clientY) > 50 || Math.abs(dx) < 65) return;
    if (dx > 0 && (touch.clientX < 38 || right)) {
      sidebar = !right;
      right = false;
      update();
    }
    if (dx < 0 && (touch.clientX > innerWidth - 38 || sidebar)) {
      right = !sidebar;
      sidebar = false;
      update();
    }
  },
  { passive: true },
);
mobile.addEventListener("change", () => {
  sidebar = !mobile.matches;
  right = false;
  update();
});
async function main() {
  store = await request("boxes");
  observeAgent(() => { if (box) { apply(); update(); } });
  await switchBox(store.active, true);
}
// A revoked grant may mean the first successful open is a manual restore.
let watching = false;
function watchBoxes() {
  if (watching) return;
  watching = true;
  for (const b of store.boxes) if (b.id !== box.id) run(b.id, hooks);
  const all = () => store.boxes.forEach((b) => run(b.id, hooks));
  setInterval(all, 30000);
  window.addEventListener("online", all);
  window.addEventListener("focus", () => refresh().catch(error));
}
const initialized = main();
if (window.YhwhIOS) {
  window.refreshIOSBoxes = async () => {
    await initialized;
    await window.flushBox();
    let succeeded = true;
    for (const {id} of store.boxes) {
      while (status(id).running) await new Promise(resolve => setTimeout(resolve, 200));
      await run(id, hooks);
      if (status(id).icon === "cloud-off") succeeded = false;
    }
    return succeeded;
  };
}
initialized.catch((e) => {
  app.textContent = "Cannot open this box · " + e.message;
  if (store) {
    box = store.boxes.find((b) => b.id === store.active) || store.boxes[0];
    if (box) {
      call = forBox(box.id);
      settingsPage("Boxes");
      say(e.message);
    }
  }
});
