# YHWH Cloud desktop

From the repository root, use Node 24, npm and GNU Make.

```sh
npm ci
make desktop
```

Open **Settings → Boxes** to select an existing folder. New boxes are
ordinary directories under `Documents/YHWH Cloud`. **Sync** links the
current folder to one WebDAV collection. Every visible file participates,
including attachments. Hidden paths and symlinks stay local. Keep Cloud
running to sync changes you make in El or another editor. Closing the
window flushes local edits. The next launch catches up with the server.

Choose a dedicated folder for each cloud. The picker starts at
`/mnt/horeb` when that directory exists. It never mounts over, clears or
formats that directory. Reconnect removable drives before opening their
boxes. A missing `.yhwh/settings` file stops sync so a disconnected drive
cannot look like an empty box.

## CLI

```sh
node desktop/start.cjs --folder "$HOME/Notes"
node desktop/start.cjs --folder "$HOME/Notes" --connect https://yhwhs.cloud/dav/main/
```

The directory must already exist. `--connect` opens the Sync form. It
doesn't authorize transfers until you sign in. Packaged executables take
the same arguments. Point El's `YHWH_CLOUD_DESKTOP` at your executable
or install it as `yhwh-cloud-desktop` on PATH.

## Inspect the files

- `.yhwh/settings` holds local preferences, one key and value per line.
  `.yhwh/trash` keeps removed files under unique directories with their
  relative names intact.
- Edit local styles in `.yhwh/snippets/*.css`. Cloud also reads existing
  `.obsidian/snippets/*.css`. A local name overrides the bundled snippet
  of the same name, and `.yhwh` wins when both folders contain it. Snippets
  stay on this device. Use **Settings → Appearance → Reload** after edits.
- Global defaults come from each `etc/yhwh-cloud/settings` under the
  shell search list `PREFIXES`. Earlier prefixes take precedence. User
  settings override those defaults, then each box overrides user settings.
  **Settings → Global settings** edits the personal layer.
- The personal directory is `~/.config/yhwh-cloud`. A writable `PREFIX`
  makes `$PREFIX/etc/yhwh-cloud` primary. Missing files are seeded from
  home. Writes go there first. A background rsync mirrors those files to
  home, with atomic file copies on platforms without rsync.
- `boxes` contains a tab-separated ID and path per line, `active` contains
  one ID and `clouds` maps IDs to URLs and user names. Close Cloud before
  changing those three files manually.
- WebDAV passwords are encrypted using Electron safeStorage, separately
  from settings. Without a system keyring, passwords live in memory only.
  Local state under `~/.local/share/yhwh-cloud` includes the encrypted
  keyring and Chromium profile. Keep the IndexedDB sync history across
  upgrades. The HTTP disk cache lives under `~/.cache/yhwh-cloud`.

## Build and test

```sh
make desktop-test
make desktop-ui
CLOUD_SERVER=target/release/silverbullet make desktop-ui
make appimage
```

The UI checks need a display. They close the app immediately after typing,
check the edit on restart, reload a local CSS file and open a second box
in the running app from the command line. The server test creates a disposable
account and holds an upload open for 4.5 seconds while checking a second
edit on local disk. It then simulates an outage, edits a note, reconnects
and checks both disks.
On NixOS the launcher uses nixpkgs Electron. For the UI checks set
`YHWH_ELECTRON` to your system Electron binary.

Packages go to `dist/desktop/`. On Linux mark the AppImage executable
before launching. Use `make desktop-package` on each host for its native
format. `make desktop-windows` targets an x64 portable executable and
`make desktop-mac` targets separate Apple Silicon and Intel ZIPs. Release
signing and notarization require the corresponding platform credentials.

On NixOS, run a Linux build with

```sh
"$(nix-build '<nixpkgs>' -A appimage-run --no-out-link)/bin/appimage-run" dist/desktop/*.AppImage
```

For a quick unsigned cross-build on a Linux machine, use the same builder
with a stored Windows payload and ordinary ZIP archives. Keep Mac symlinks
intact. The binaries require testing and signing on their target OS before
public release.

```sh
make box-ui desktop-test
cd desktop
npm run package -- --win portable --x64 --config.compression=store --publish never
npm run package -- --mac dir --arm64 --x64 --publish never
version=$(node -p "require('./package.json').version")
cd ../dist/desktop
(cd mac && zip -1qry "../YHWH-Cloud-$version-x64.zip" "YHWH Cloud.app")
(cd mac-arm64 && zip -1qry "../YHWH-Cloud-$version-arm64.zip" "YHWH Cloud.app")
```

## Linux application menu

On x86-64 Linux run `make appimage` and then `make install-desktop`. The
second target installs the current package or builds a missing one. Start
**YHWH Cloud** from the applications menu or use
`~/.local/bin/yhwh-cloud-desktop --folder "$HOME/Notes"`. The launcher
selects appimage-run on NixOS. It does not start on login.

To remove the program, delete `~/.local/opt/yhwh-cloud`, the launcher
under `~/.local/bin` and `yhwh-cloud-desktop.desktop` under
`$XDG_DATA_HOME/applications` (normally `~/.local/share/applications`).
Your boxes and preferences live separately.
