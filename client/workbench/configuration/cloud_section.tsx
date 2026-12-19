import { encodePageURI } from "@silverbulletmd/silverbullet/lib/ref";
import { Button, Icon } from "@silverbulletmd/silverbullet/ui";
import { useEffect, useState } from "preact/hooks";
import type { Client } from "../../client.ts";
import { copyToClipboard } from "../../clipboard.ts";
import { dashboardUrl } from "../../dashboard_navigation.ts";
import { saveCurrentEditor } from "../../logout.ts";

type Props = {
  client: Client;
  onClose?: () => void;
};

// Keep these in the native command registry. In particular Share: Page must
// continue through the provider chooser and the user's own share transforms.
function Command({
  client,
  onClose,
  command,
  label,
  icon,
}: Props & {
  command: string;
  label: string;
  icon: string;
}) {
  const action = client.ui.viewState.commands.get(command);
  if (!action || (action.requireMode === "rw" && client.isReadOnlyMode()))
    return null;
  return (
    <Button
      onClick={() => {
        onClose?.();
        void client
          .runCommandByName(command)
          .catch((e) => client.reportError(e, label));
      }}
    >
      <Icon name={icon} size={15} />
      {label}
    </Button>
  );
}

function CopyAddress({ address, label }: { address: string; label: string }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3200);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div class="yh-address">
      <label>
        {label}
        <input
          readOnly
          value={address}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <Button
        onClick={async () => {
          try {
            await copyToClipboard(address);
            setMessage("Copied");
          } catch {
            setMessage("Select the address and copy it manually.");
          }
        }}
      >
        <Icon name="copy" size={15} />
        Copy
      </Button>
      {message && <small role="status">{message}</small>}
    </div>
  );
}

/** Only offer addresses the server actually advertises. Login stays on the server. */
function WebDAV() {
  const [address, setAddress] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const probe = async () => {
      const response = await fetch("/dav/", {
        method: "OPTIONS",
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
      });
      if (!response.headers.get("DAV")?.trim() || controller.signal.aborted)
        return;
      const path = new URL(document.baseURI).pathname;
      // Only single-prefix boxes have a DAV mapping. Others may still access
      // their available folders by browsing the account root.
      const prefix = /^\/[^/]+\/$/.test(path) ? path.slice(1) : "";
      setAddress(location.origin + "/dav/" + prefix);
    };
    void probe().catch(() => {}); // Optional service, or currently offline.
    return () => controller.abort();
  }, []);
  if (!address) return null;
  return (
    <>
      <CopyAddress label="WebDAV address" address={address} />
      <p>
        On another device, choose Sync and sign in with your server account.
        Keep each local copy in a separate folder.
      </p>
    </>
  );
}

const previewLimit = 16_000;

// A Markdown file can include large embedded data. Stop downloading once
// the preview is full, keeping one extra character to indicate truncation.
async function previewText(result: Response) {
  const reader = result.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length <= previewLimit) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      text += decoder.decode(value, { stream: true });
    }
    return text;
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function ServerCopy({ path }: { path: string }) {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const inspect = async () => {
    setLoading(true);
    setText("");
    setStatus("");
    try {
      const result = await fetch(
        new URL(".fs/" + encodePageURI(path), document.baseURI),
        {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            "X-Sync-Mode": "true",
            "X-YHWH-Server": "1",
            Accept: "application/octet-stream",
          },
        },
      );
      if (result.status === 404) {
        setStatus("The server has no copy of this note.");
        return;
      }
      if (!result.ok || !result.headers.has("x-silverbullet-revision"))
        throw Error();
      const body = await previewText(result);
      setStatus(
        !body.length
          ? "This note is empty on the server."
          : body.length > previewLimit
            ? "Server copy · first 16,000 characters"
            : "Server copy · " + path,
      );
      setText(body.slice(0, previewLimit).replace(/[\uD800-\uDBFF]$/, ""));
    } catch {
      setStatus(
        "Couldn’t read the server copy. Check your connection and sign-in.",
      );
    } finally {
      setLoading(false);
    }
  };
  return (
    <div class="yh-server-copy">
      <Button onClick={inspect} disabled={loading}>
        <Icon name="cloud" size={15} />
        {loading ? "Reading…" : "View server copy"}
      </Button>
      {status && <p role="status">{status}</p>}
      {text && <pre>{text}</pre>}
    </div>
  );
}

export function CloudSection(
  props: Props & { page: "Sync" | "Publish" | "Box" },
) {
  const { client, page } = props;
  const {
    accountManaged,
    disableServiceWorker,
    ephemeralStorage,
    revisions,
    spaceName,
    publicUrl,
  } = client.bootConfig;
  const note = client.ui.viewState.current?.path;
  const home = async () => {
    await saveCurrentEditor(client);
    location.assign(await dashboardUrl());
  };
  if (page === "Box") {
    const mode =
      document.documentElement.dataset.yhMode ??
      (accountManaged ? "exodus" : "genesis");
    const [title, greeting] =
      mode === "samuel"
        ? ["Samuel", "Dave. I’m in the box."]
        : mode === "exodus"
          ? ["Exodus", "Mo. The b*sh is burning."]
          : [
              "Genesis",
              "Ah! There you are. Hey Abe, can I stay with you for a bit?",
            ];
    return (
      <section class="yh-cloud-section">
        <h3 class="sb-wb-cfg-title">{spaceName || "This box"}</h3>
        <p>
          {accountManaged
            ? "This box lives on " + location.host + "."
            : "This box uses a folder on this computer."}
        </p>
        <div class="yh-actions">
          {accountManaged && (
            <Button
              onClick={() => void home().catch((e) => client.reportError(e))}
            >
              <Icon name="box" size={15} />
              Switch box
            </Button>
          )}
          <Command
            {...props}
            label="Find a note"
            command="Navigate: Page Picker"
            icon="search"
          />
          {revisions && revisions !== "disabled" && (
            <Command
              {...props}
              label="Git history"
              command="Revision: Page History"
              icon="history"
            />
          )}
        </div>
        <div class="yh-guide">
          <img alt="YHWH" src=".client/wadi-el-hol.png" />
          <div>
            <strong>{title}</strong>
            <p>{greeting}</p>
          </div>
        </div>
      </section>
    );
  }
  if (page === "Publish") {
    return (
      <section class="yh-cloud-section">
        <h3 class="sb-wb-cfg-title">Publish</h3>
        {accountManaged && publicUrl !== null && (
          <>
            <p>
              Share the address of this note with someone who already has
              access. Copying it keeps this box’s permissions intact.
            </p>
            <CopyAddress
              label="Note link"
              address={location.origin + location.pathname}
            />
          </>
        )}
        <h4>Share a copy</h4>
        {note?.endsWith(".md") ? (
          <>
            <p>
              Choose a provider for a new share or update the existing copy. The
              provider controls who can read it. Stopping updates leaves that
              copy in place.
            </p>
            <div class="yh-actions">
              {!client.isReadOnlyMode() && (
                <Command
                  {...props}
                  command="Share: Page"
                  label="Share or update note"
                  icon="share-2"
                />
              )}
              <Command
                {...props}
                command="Share: Copy Link"
                label="Copy shared link"
                icon="link"
              />
              <Command
                {...props}
                command="Share: Open Remote"
                label="View shared copy"
                icon="external-link"
              />
              <Command
                {...props}
                command="Share: Unshare"
                label="Stop updates"
                icon="unlink"
              />
            </div>
          </>
        ) : (
          <p>Open a Markdown note to share a copy.</p>
        )}
      </section>
    );
  }
  return (
    <section class="yh-cloud-section">
      <h3 class="sb-wb-cfg-title">Sync</h3>
      <p>
        {ephemeralStorage
          ? "This shared session keeps no offline copy."
          : disableServiceWorker
            ? "This browser has offline storage turned off."
            : "This browser saves changes locally. Keep the tab open to sync them to the server. Tap the status icon at bottom right to check again."}
      </p>
      <div class="yh-actions">
        {!disableServiceWorker && !ephemeralStorage && (
          <Command
            {...props}
            label="Sync now"
            command="Sync: Space"
            icon="refresh-cw"
          />
        )}
        {revisions && revisions !== "disabled" && (
          <Command
            {...props}
            label="Note history"
            command="Revision: Page History"
            icon="history"
          />
        )}
        <Command
          {...props}
          label="Check for problems"
          command="Workbench: Maintenance"
          icon="wrench"
        />
      </div>
      {note?.endsWith(".md") && <ServerCopy key={note} path={note} />}
      {accountManaged && <WebDAV />}
    </section>
  );
}
