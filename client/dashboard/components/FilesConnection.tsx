import { CopyButton, Icon } from "@silverbulletmd/silverbullet/ui";
import { useEffect, useState } from "preact/hooks";
import { copyToClipboard } from "../../clipboard.ts";

const DAV_ROOT = "/dav/";

function Address({ label, url }: { label: string; url: string }) {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  return (
    <div role="group" aria-label={label}>
      <div class="yc-files-label">
        {label}
        <span role="status">{status}</span>
      </div>
      <div class="sb-copy-field">
        <pre>{url}</pre>
        <CopyButton
          copied={status === "Copied"}
          onClick={async () => {
            try {
              await copyToClipboard(url);
              setStatus("Copied");
            } catch {
              setStatus("Select the address to copy it manually.");
            }
          }}
        />
      </div>
    </div>
  );
}

/** Only advertise mounts on hosts that explicitly offer WebDAV. */
export function FilesConnection({ username }: { username: string }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const probe = new AbortController();
    fetch(DAV_ROOT, {
      method: "OPTIONS",
      credentials: "omit",
      redirect: "error",
      signal: probe.signal,
    })
      .then((response) => {
        if (!probe.signal.aborted && response.headers.get("DAV")?.trim()) {
          setAvailable(true);
        }
      })
      .catch(() => {
        // Optional on local installations. The directory list works without it.
      });
    return () => probe.abort();
  }, []);

  if (!available) return null;
  const url = location.origin + DAV_ROOT;
  return (
    <details class="yc-files-connection">
      <summary>
        <Icon name="folder-open" size={18} />
        Connect from Files
        <Icon name="chevron-down" size={16} />
      </summary>
      <p>
        In your file manager, add a server and choose <strong>WebDAV</strong> or{" "}
        <strong>Other</strong>. Paste the address and sign in as{" "}
        <code>{username}</code> with your account password.
      </p>
      <Address label="WebDAV" url={url} />
      <Address
        label="Linux · Nemo (Ctrl+L)"
        url={url.replace(/^http/, "dav")}
      />
    </details>
  );
}
