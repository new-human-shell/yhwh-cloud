import { Icon } from "@silverbulletmd/silverbullet/ui";
import {
  getNameFromPath,
  type Path,
} from "@silverbulletmd/silverbullet/lib/ref";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client.ts";
import { toggleView } from "../navigator/navigator.ts";
import { dashboardUrl } from "../dashboard_navigation.ts";
import { saveCurrentEditor } from "../logout.ts";
import { keyboardHint } from "../../plug-api/lib/shortcut.ts";

type Tool = [icon: string, label: string, command: string];
const tools: Tool[] = [
  ["file-plus", "New note", "Page: New"],
  ["search", "Search all notes", "Space: Search"],
  ["book", "Quick switcher", "Navigate: Page Picker"],
  ["share-2", "Graph view", "Graph: Explore"],
  ["calendar", "Daily note", "Journal: Today"],
  ["layers", "Templates", "Page: From Template"],
  ["hash", "Tags", "Navigate: Tag Picker"],
  ["terminal", "Command palette", "Open Command Palette"],
  ["database", "Query builder", "Workbench: Data"],
  ["library-big", "Libraries", "Workbench: Libraries"],
  ["code", "Scripts and styles", "Workbench: Code"],
  ["refresh-cw", "Sync now", "Sync: Space"],
  ["clock", "Note history", "Revision: Page History"],
];
const mobileCommands = new Set([
  "Page: New",
  "Space: Search",
  "Navigate: Page Picker",
  "Configuration: Open",
]);

const formats: Tool[] = [
  ["heading", "Heading", "Text: Heading 2"],
  ["bold", "Bold", "Text: Bold"],
  ["italic", "Italic", "Text: Italic"],
  ["strikethrough", "Strikethrough", "Text: Strikethrough"],
  ["pen-line", "Highlight", "Text: Marker"],
  ["code", "Inline code", "Text: Code"],
  ["list", "Bullets", "Text: Listify Selection"],
  ["list-ordered", "Numbered list", "Text: Number Listify Selection"],
  ["list-checks", "Task", "Text: Taskify Line"],
  ["link", "Link to note", "Text: Wiki Link"],
  ["external-link", "Web link", "Text: Link Selection"],
  ["paperclip", "Attach file", "File: Upload"],
  ["message-square", "Comment", "Comment: Add"],
];
type Props = { client: Client };

function ToolButton({ client, tool }: Props & { tool: Tool }) {
  const [icon, label, command] = tool;
  const cmd = client.ui.viewState.commands.get(command);
  if (!cmd || (cmd.requireMode === "rw" && client.bootConfig.readOnly))
    return null;
  const hint = keyboardHint(cmd);
  return (
    <button
      type="button"
      title={hint ? label + " · " + hint : label}
      aria-label={label}
      data-compact={mobileCommands.has(command) || undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() =>
        void client
          .runCommandByName(command)
          .catch((error) => client.reportError(error, label))
      }
    >
      <Icon name={icon} size={18} />
    </button>
  );
}

export function Ribbon({ client }: Props) {
  const more = async () => {
    const actions = tools
      .filter(([, , command]) => {
        const entry = client.ui.viewState.commands.get(command);
        return (
          entry &&
          !mobileCommands.has(command) &&
          (entry.requireMode !== "rw" || !client.isReadOnlyMode())
        );
      })
      .map(([, name, command], orderId) => ({ name, command, orderId }));
    const selected = await client.ui.filterBox("Box tools", actions);
    if (selected?.command) await client.runCommandByName(selected.command);
  };
  const home = async () => {
    await saveCurrentEditor(client);
    location.assign(await dashboardUrl());
  };
  return (
    <nav class="yc-ribbon yc-controls" aria-label="Tools">
      {client.bootConfig.accountManaged ? (
        <button
          class="yc-home"
          type="button"
          title="Switch box · /home"
          aria-label="Switch box"
          onClick={() => void home().catch((e) => client.reportError(e))}
        >
          <img src=".client/favicon.svg" alt="LD" />
        </button>
      ) : (
        <button
          type="button"
          class="yc-home"
          title="Home"
          aria-label="Home"
          onClick={() => void client.open(null)}
        >
          <img src=".client/favicon.svg" alt="LD" />
        </button>
      )}
      <ToolButton
        client={client}
        tool={["settings", "Settings", "Configuration: Open"]}
      />
      <button
        type="button"
        title="Files"
        aria-label="Files"
        onClick={() => void toggleView("std.spaceTree")}
      >
        <Icon name="folder" size={18} />
      </button>
      {tools.map((tool) => (
        <ToolButton key={tool[2]} client={client} tool={tool} />
      ))}
      <button
        type="button"
        class="yc-more"
        aria-label="More tools"
        title="More tools"
        onClick={() => void more().catch((e) => client.reportError(e))}
      >
        <Icon name="ellipsis" size={20} />
      </button>
      <div class="yc-grow" />
    </nav>
  );
}

export function FormatBar({ client }: Props) {
  const state = client.ui.viewState;
  if (
    state.uiOptions.forcedROMode ||
    !state.uiOptions.markupBar ||
    !state.current?.path.endsWith(".md") ||
    client.isReadOnlyMode()
  )
    return null;
  return (
    <div class="yc-format yc-controls" role="toolbar" aria-label="Format note">
      {formats.map((tool) => (
        <ToolButton key={tool[2]} client={client} tool={tool} />
      ))}
    </div>
  );
}

// Keep only paths in the tab strip. The normal navigator saves the outgoing
// buffer, restores cursor/scroll and resolves files moved on disk.
export function NoteTabs({ client, path }: Props & { path?: Path }) {
  const [tabs, setTabs] = useState<Path[]>([]);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (path) setTabs((old) => (old.includes(path) ? old : [...old, path]));
  }, [path]);
  useEffect(
    () =>
      active.current?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    [tabs, path],
  );
  const close = async (item: Path) => {
    const remaining = tabs.filter((t) => t !== item);
    if (path === item) {
      const next =
        remaining[Math.min(tabs.indexOf(item), remaining.length - 1)];
      await client.open(next ? { path: next } : null);
    }
    setTabs((old) => old.filter((t) => t !== item));
  };
  return (
    <div class="yc-tabs yc-controls">
      <button
        type="button"
        title="Back"
        aria-label="Back"
        onClick={() => history.back()}
      >
        <Icon name="chevron-left" />
      </button>
      <button
        type="button"
        title="Forward"
        aria-label="Forward"
        onClick={() => history.forward()}
      >
        <Icon name="chevron-right" />
      </button>
      <nav aria-label="Open notes">
        {tabs.map((item) => (
          <div key={item} class="yc-tab" data-current={item === path}>
            <button
              type="button"
              ref={item === path ? active : undefined}
              aria-current={item === path ? "page" : undefined}
              title={item}
              onClick={() => void client.open({ path: item })}
            >
              <Icon name="file-text" size={14} />
              <span>{getNameFromPath(item).split("/").pop()}</span>
            </button>
            {(tabs.length > 1 || item !== client.getIndexRef().path) && (
              <button
                type="button"
                aria-label={"Close " + item}
                onClick={() =>
                  void close(item).catch((e) => client.reportError(e))
                }
              >
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        ))}
      </nav>
      <ToolButton client={client} tool={["plus", "Create note", "Page: New"]} />
      <div class="yc-grow" />
      <ToolButton
        client={client}
        tool={["eye", "Reading view", "Editor: Toggle Read Only Mode"]}
      />
      <ToolButton
        client={client}
        tool={[
          "text",
          "Live preview / source",
          "Editor: Toggle Markdown Syntax Rendering",
        ]}
      />
      <button
        type="button"
        title="Backlinks"
        aria-label="Backlinks"
        onClick={() => void toggleView("std.linkedMentions")}
      >
        <Icon name="link" size={17} />
      </button>
      <button
        type="button"
        title="Linked tasks"
        aria-label="Linked tasks"
        onClick={() => void toggleView("std.linkedTasks")}
      >
        <Icon name="list-checks" size={17} />
      </button>
      <button
        type="button"
        title="Outline"
        aria-label="Outline"
        onClick={() => void toggleView("std.toc")}
      >
        <Icon name="list" size={17} />
      </button>
    </div>
  );
}

// Rendering and indexing can finish before the worker has copied the files.
// Wait for this directory's first complete sync, including on a slow network.
export function OfflineStatus({ client }: Props) {
  const [ready, setReady] = useState(client.fullSyncCompleted);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { disableServiceWorker, ephemeralStorage } = client.bootConfig;
  const {
    unsavedChanges,
    isOnline,
    commands,
    progressType,
    progressPercentage,
  } = client.ui.viewState;
  useEffect(() => {
    if (disableServiceWorker || ephemeralStorage) return;
    // A full scan can finish normally after resolving a write into a
    // conflict copy. Keep its warning until a subsequent clean scan.
    let issueThisScan = false;
    const issue = (message: string) => {
      issueThisScan = true;
      setError(message);
    };
    const events = {
      "space-sync-complete": () => {
        setReady(true);
        if (!issueThisScan) setError("");
        issueThisScan = false;
      },
      "sync-busy": ({ busy }: { busy: boolean }) => {
        if (busy) issueThisScan = false;
        setBusy(busy);
      },
      "sync-error": ({ message }: { message: string }) =>
        setError(message || "Sync interrupted"),
      "write-refused": () => issue("Write refused"),
      "sync-conflict": () => issue("Check conflicting copies"),
    };
    const hooks = Object.entries(events);
    for (const [event, handler] of hooks) {
      client.eventHook.addLocalListener("service-worker:" + event, handler);
    }
    if (client.fullSyncCompleted) setReady(true);
    return () => {
      for (const [event, handler] of hooks) {
        client.eventHook.removeLocalListener(
          "service-worker:" + event,
          handler,
        );
      }
    };
  }, [client, disableServiceWorker, ephemeralStorage]);

  const syncing = !ready || busy || unsavedChanges;
  let label = "Ready offline";
  let icon = "check";
  if (ephemeralStorage || disableServiceWorker) {
    label = ephemeralStorage ? "Shared session" : "Offline storage unavailable";
    icon = "cloud";
  } else if (!isOnline) {
    label = "Offline";
    icon = "cloud-off";
  } else if (error && !busy) {
    label = "Check sync";
    icon = "triangle-alert";
  } else if (syncing) {
    label = !ready
      ? "Preparing offline copy…"
      : unsavedChanges
        ? "Saving…"
        : "Syncing…";
    if (progressType === "sync" && progressPercentage !== undefined) {
      label = "Syncing " + progressPercentage + "%";
    }
    icon = "refresh-cw";
  }
  const command = "Sync: Space";
  const canSync =
    !disableServiceWorker && !ephemeralStorage && commands.has(command);
  const title = (error || label) + (canSync ? " · Sync now" : "");
  return (
    <>
      <span class="yc-offline" role="status">
        {label}
      </span>
      <button
        type="button"
        class="yc-sync"
        title={title}
        aria-label={title}
        data-icon={icon}
        disabled={!canSync}
        onClick={() =>
          void client
            .runCommandByName(command)
            .catch((e) => client.reportError(e, "Sync"))
        }
      >
        <Icon name={icon} size={16} />
      </button>
    </>
  );
}

export function Status({ client }: Props) {
  const { current, unsavedChanges, isOnline, isLoading } = client.ui.viewState;
  const [words, setWords] = useState(0);
  useEffect(() => {
    if (!current || isLoading) return;
    const timer = setTimeout(() => {
      const text = client.editorView?.state.doc.toString() ?? "";
      setWords(text.match(/\S+/g)?.length ?? 0);
    }, 250);
    return () => clearTimeout(timer);
  }, [current?.path, isLoading, unsavedChanges, client]);
  return (
    <footer class="yc-status">
      <strong>
        <Icon name="box" size={14} />{" "}
        {client.bootConfig.spaceName || "YHWH Cloud"}
      </strong>
      <span>{current?.path}</span>
      <div class="yc-grow" />
      {current?.path.endsWith(".md") && (
        <span>
          {words} {words === 1 ? "word" : "words"}
        </span>
      )}
      {isOnline && (
        <span>
          {isLoading
            ? "Opening…"
            : unsavedChanges
              ? "Editing…"
              : client.isReadOnlyMode() ||
                  client.ui.viewState.uiOptions.forcedROMode
                ? "Read only"
                : "Markdown"}
        </span>
      )}
      <OfflineStatus client={client} />
    </footer>
  );
}
