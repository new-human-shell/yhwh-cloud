# Local boxes

From the repository root, use Node 24 and npm.

```sh
npm ci
make desktop
make appimage
make install-sync PREFIX="$HOME/.local"
```

The last command installs the optional shell helper. Put the chosen prefix's bin directory on PATH for YHWH El. Run `npm --prefix boxes run pack` on macOS or Windows for that platform. For Android, see [the Android build](../android/README.md). An AppImage is a Linux executable. Mark it executable after downloading. On a machine without FUSE, use the AppImage's `--appimage-extract-and-run` option.

## First run

Desktop starts with `~/YHWH/Genesis`. You can pass `--box=/absolute/path` or select **Open a folder as a box**. The default Android folder is private to the app. Use a shared folder if another editor should see it too. The editor stays inside one box at a time. The shell file managers have no such requirement.

- Ctrl or Cmd with N creates a note, O finds one, E toggles reading, P opens commands and comma opens settings.
- Link with `[[Title]]` or `[[Title|label]]`. Follow a link with Ctrl/Cmd-click on desktop or a tap on mobile. For a new folder use a path like `Journal/Today.md`.
- **Sync** expects an HTTPS server origin such as `https://yhwhs.cloud` and the same account as the website. Select a WebDAV folder in the account. Use a different local box for each remote. **Open hosted editor** opens the website and its own login.
- **Publish** on desktop exports selected Markdown and explicitly included media to a new website folder. The export excludes drafts and private paths. Read the export before uploading it anywhere.

## Storage

The desktop reads `settings` in each absolute `$PREFIXES` entry's `etc/yhwh-cloud/` in reverse search order, then `~/.config/yhwh-cloud/`, then `$PREFIX/etc/yhwh-cloud/` when present. The first search prefix wins over later ones. A writable `$PREFIX` receives app-owned global files first, followed by atomic background copies into the home directory. No symlinks are required. Without a writable prefix, the app writes under the home directory. Box options override global defaults. The app stores each option as a key, a tab, and a value followed by a newline. It also reads key=value settings.

The box's `.yhwh/settings` and optional local CSS are device-local. The desktop's global `boxes` file records the folder, server and account, and `secrets` stores encrypted credentials when a secure OS keyring is available. With no secure keyring you can sign in for the session. Android uses its Keystore. The desktop keeps browser data and WebDAV comparisons under `~/.cache/yhwh-cloud`. Removing the sync state starts another initial comparison. It cannot reconstruct prior deletions.

A note is saved locally after a short typing pause, and on blur or close. A failed compare against a newer disk revision creates a recovery copy. Desktop sync runs while the app is open. Android requests additional background runs from the OS. Both clients scan local files and the remote listing, compare with a saved baseline, then upload or download changed files. Transfers use conditional writes. A stopped or failed run can be retried. Both sides changing creates a conflict copy. Changes beat deletions. Bulk deletions pause for inspection. Local removals go to `.trash`. A folder must contain a file to sync. Dot paths, symlinks and executable shell settings stay out of sync. Avoid platform-reserved filenames and case-only name differences.

History is centralized. Enable [Git and Git LFS](../docs/Box-history.md) on the host. Local-only boxes can be ordinary Git working directories. The app never initializes or commits an existing local repository on its own. Keep independent backups, especially before connecting an existing box.

## Test

```sh
make boxes-ui
npm --prefix boxes test
YHWH_BROWSER=/path/to/chromium npm --prefix boxes test
```

The UI test drives both phone and laptop layouts and verifies real files across reload, a concurrent edit, settings and links. The HTTP tests use a temporary authenticated WebDAV fixture. Server integration checks are in [the host guide](../deploy/yhwhs.cloud/README.md).
