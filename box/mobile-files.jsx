// Android uses the file row, directory controls and default dock from YHWH Mobile.
// The entries here come from the active Cloud box, including its offline copy.
import { useMemo } from "preact/hooks";

function sizeLabel(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function children(files, prefix) {
  const folders = new Map(), leaves = [];
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue;
    const name = file.path.slice(prefix.length).split("/")[0];
    const path = prefix + name;
    if (path === file.path) {
      leaves.push(file);
      continue;
    }
    const subpath = path + "/";
    if (!folders.has(subpath)) folders.set(subpath, new Set());
    folders.get(subpath).add(file.path.slice(subpath.length).split("/")[0]);
  }
  const order = (a, b) => a.path.localeCompare(b.path, undefined, {numeric: true});
  return [
    ...Array.from(folders, ([path, entries]) => ({path, count: entries.size})).sort(order),
    ...leaves.sort(order)
  ];
}

function fileIcon(path) {
  if (path.endsWith("/")) return "folder";
  if (/\.(jpg|jpeg|png|gif|webp|svg)$/i.test(path)) return "file-image";
  if (/\.(mp4|webm)$/i.test(path)) return "file-video";
  if (/\.(mp3|wav)$/i.test(path)) return "audio-lines";
  return "file-text";
}

export function MobileFiles({Icon, Tool, files, recent, box, prefix, browse, go, step, canBack, canForward,
  anchor, pin, open, menu, search, drawer, refresh, more}) {
  const rows = useMemo(() => {
    if (browse) return children(files, prefix);
    const byPath = new Map(files.map(f => [f.path, f]));
    return recent.map(p => byPath.get(p)).filter(Boolean);
  }, [files, prefix, browse, recent]);

  return <>
    <header class="bar phone-bar">
      <Tool icon="menu" label="Show files" action={drawer} />
      <div class="phone-title" role="heading" aria-level="1">{browse ? <>
        <button onClick={() => go("")}>{box.name}</button>
        {prefix.split("/").filter(Boolean).map((name, i, parts) =>
          <button key={i} onClick={() => go(parts.slice(0, i + 1).join("/") + "/")}><Icon name="chevron-right" />{name}</button>)}
      </> : "History"}</div>
      <Tool icon="search" label="Search files" action={search} />
      <Tool icon="ellipsis-vertical" label="Browse menu" action={more} />
    </header>
    {browse && <nav class="dir-actions" aria-label="Directory navigation">
      {[
        ["Goto","Go to working bookmark", "＠", () => go(anchor), anchor === null],
        ["Back","Back", "chevron-left", () => step(-1), !canBack],
        ["Forward","Forward", "chevron-right", () => step(1), !canForward],
        ["Up","Parent directory", "chevron-up", () => go(prefix.replace(/[^/]+\/$/, "")), !prefix],
        ["Home","Home directory", "～", () => go(""), false],
        ["Set","Set working bookmark", "＠", pin, false],
      ].map(([caption, label, icon, click, disabled]) =>
        <button key={label} aria-label={label} onClick={click} disabled={disabled}>
          <small>{caption}</small>{icon.length === 1 ? <b>{icon}</b> : <Icon name={icon}/>}
        </button>)}
    </nav>}
    <div class="browse-count"><small>{rows.length} {rows.length === 1 ? "item" : "items"}</small>
      <Tool label="Refresh files" icon="refresh-cw" action={refresh}/></div>
    <div key={browse ? prefix : "recent"} class="scroll mobile-file-list" aria-label={browse ? "Files in this folder" : "Recently opened files"}>
      {rows.map(row => {
        const directory = row.path.endsWith("/");
        const name = row.path.split("/").filter(Boolean).at(-1);
        const detail = directory ? row.count + (row.count === 1 ? " item" : " items") :
          !browse && row.path.includes("/") ? row.path : sizeLabel(row.size);
        return <div key={row.path} class="mobile-file-row">
          <button class="entry" onClick={() => directory ? go(row.path) : open(row.path)}
            aria-label={name} onContextMenu={e => { if (!directory) {e.preventDefault(); menu(row.path);} }}>
            <i class={"entry-icon" + (directory ? " directory" : "")}><Icon name={fileIcon(row.path)}/></i>
            <span><b>{name}</b><small>{detail}</small></span>
          </button>
          {!directory && <Tool icon="ellipsis-vertical" label={"Actions for " + name} action={() => menu(row.path)} />}
        </div>;
      })}
      {!rows.length && <p class="muted">{browse ? "This folder is empty." : "Files you open appear here."}</p>}
    </div>
  </>;
}

export function MobileDock({ Tool, Sync, view, browse, places, history, create, settings }) {
  return <footer class="phone-dock">
    {[
      ["folder", "~", "Home", browse, view === "browse"],
      ["bookmark", "cd", "Places", places, false],
      ["clock", "history", "History", history, view === "recent"],
      ["plus", "New", "New", create, false],
      ["settings", "Settings", "Settings", settings, false]
    ].map(([icon, caption, label, click, active]) =>
      <Tool key={label} icon={icon} label={label} action={click} active={active}><span>{caption}</span></Tool>)}
    <Sync />
  </footer>;
}
