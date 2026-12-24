# YHWH Cloud

A **box** is an ordinary folder. Open it, write Markdown, and link notes
with `[[double brackets]]`. Both installed apps open local files without
a network login. Connecting a box is optional.

## Android tools

If Android removes folder access, open **Settings → Boxes → Restore access** and choose the original folder. The app checks that it is the same folder before resuming sync.

Open **Connect agent** to describe a change. Saved tools appear in **My tools**.

Choose **Apply with ChatGPT** to add a tool from a description. The app checks the reply before saving it. **Preview first** lets you try the result before installing it. Requests can use credits. A tool can add inputs, buttons, calculations and lists. It can only call actions the app supports. For a file list, choose a folder on your phone. The list stays local.

Open **My snippets** to edit a tool or use **Undo**. **Version history** keeps up to ten previous sets of tools on the device, depending on size and available space. **Export all** saves the current set and its values. Keep that file private. Use **Import** in the same app on another phone to restore it. The export omits older versions and sign-in details.

## Desktop and Android

```sh
npm ci
make desktop
make appimage
make install-desktop  # optional Linux x86-64 application menu
```

Use Node 24 and npm. Choose **Open a box** for an existing folder or
**New note** to write in the first box. Press Ctrl+O for files, Ctrl+Shift+F
to search inside notes, Ctrl+P for commands and Ctrl+, for settings. Use
Cmd on a Mac. Open Outline and choose Backlinks to see incoming links. On Android use the folder drawer, **cd** and the gear.
Try **Reading view** to follow links and see embedded pictures. Files over
3 MiB sync without opening in the text editor. For large attachments, copy
the file into the folder. In-app attachment selection is limited to 12 MiB.

[Android APK](https://thedynamiclinker.com/yhwh/android/yhwh-cloud.apk) ·
[Android build](android/README.md) · [Desktop builds and paths](desktop/README.md)

### Sync a private box

Choose **Settings → Sync**. Use a single WebDAV collection, for example
`https://yhwhs.cloud/dav/main/`, and the account you use in the
[web editor](https://yhwhs.cloud/home). Only sign in to a server you trust.
Use an empty second box to download files onto another device. A populated
box merges both ways, including visible subfolders. Hidden paths stay local.
Sync runs while the application is open, shortly after saves, on reconnect
and every 30 seconds. While the editor is closed, Android can also run
a scheduled job about every 15 minutes, subject to battery restrictions.
Tap the lower-right icon for details. The server
records Git history. Local-only boxes use ordinary files and a trash folder.

To stop syncing a box, open **Settings → Sync → Connected clouds**.
Choose **Remove** beside its name and confirm **Disconnect**. The app forgets
the sign-in on this device. Local files, offline edits, server files and
other connections stay in place.

Sync compares local size and modification time and the server's strong
ETag with the previous pair. If both changed, the server version is kept
as a sibling named `(cloud conflict …)` before the local copy is uploaded.
Review both. A changed note wins over a deletion. Deletions otherwise
propagate, with local removals going to `.yhwh/trash`. Back up folders
before first sync. An external tool that preserves exact timestamps and
sizes can hide changes. Keep one sync engine active per local folder.

### Publish a separate box

[Host your own server](hosting/README.md) with private `main` and public
`docs`. Choose **Settings → Publish → Set up** for a separate Documentation
box. Confirm the public destination, sign in and edit `index.md`.
**All visible files in the public box are public**, including attachments.
The server administrator controls reader access.

To share a snapshot of selected notes, return to a private box. In
**Publish → Publish selected notes**, review each Markdown copy, including
any replacements, then confirm. Frontmatter and linked files stay behind.
Check for private details in the text. The public copies sync separately.
[Read the guide](https://yhwhs.cloud/docs/Publish) or edit the
[example documentation box](hosting/Documentation-box/index.md).

[Preview a DigitalOcean and Cloudflare setup](docs/Provisioning.md). The
installer requires an explicit apply step. Register the domain separately.

### Change the defaults

Edit **Box settings** or **Global settings** as text. For example, in
`.yhwh/settings` these lines select an 18 px editor, a readable line length,
live preview and a visible toolbar.

```text
size 18
width readable
live on
toolbar on
```

Notes use Inter by default. Live preview draws Markdown rules such as
`---` and reveals the source when you edit that line. Spellcheck starts off.
Enable it in **Settings → Editor** or set `spelling on` in the settings file.
Set `art off` to hide the artwork. Use `snippet.ld off` to
disable heading colors. Both installed apps include the styles under
`box/snippets/`. Put additional CSS in `.obsidian/snippets/` or
`.yhwh/snippets/`, then choose **Appearance → Reload**. Later names win.
Only note typography and layout rules are imported. External URLs and
at-rules are ignored. The browser maps styles to its editor using
`client/styles/_box_snippets.scss`. Hidden files are local to each copy.
The app includes a Phoenician font. Other ancient scripts use system fonts.

Run `make test-box desktop-test test-box-ui` (set `CHROMIUM_PATH` for
an existing Chrome installation) and see [the native interface](box/bridge.md)
and [server storage tests](docs/Administration/Server/YHWH%20Cloud%20storage.md).

## Browser and server

```sh
npm ci
make build-rs
./yhwh-cloud ~/Notes
```

Build with Node 24, npm, stable Rust and a C toolchain. The launcher uses Python 3.10+ and opens a loopback-only editor. An empty directory gets two editable examples. Your notes and attachments stay in the chosen folder. The search index and local settings for the server live under `$XDG_STATE_HOME/yhwh-cloud` (normally `~/.local/state/yhwh-cloud`). Use a trusted, single-user computer for this unauthenticated local mode. Use `--no-browser` to print the address or `--port` to change ports.

For a multi-user server, run `./yhwh-cloud server ./data` and finish account setup locally before putting it behind HTTPS. Open **/home** to choose a directory. A regular login keeps an offline copy after initial sync. Wait for **Ready offline** in the bottom bar, then bookmark that directory and open it directly when offline. Edits sync back to regular files in the server directory. Shared computer sessions skip offline storage. A folder opened by this loopback launcher is independent of hosted directories.

| Action | Shortcut |
| --- | --- |
| New note | Ctrl+N or Ctrl+Alt+N |
| Quick switcher | Ctrl+O |
| Commands | Ctrl+P |
| Settings | Ctrl+, |
| Link | Ctrl+K |
| Source / live preview | Ctrl+Alt+E |

Use Cmd on macOS. The left ribbon opens the graph, daily journal, templates, tags, libraries, data and scripts. Use the right-hand buttons for backlinks, linked tasks and the outline. The toolbar formats selected text. Settings keeps its own searchable list of key bindings. The Workbench can still dock alongside a note.

[Android build and download](android/README.md) · [SilverBullet upstream](https://github.com/silverbulletmd/silverbullet) · [Storage and sync](docs/Features/Sync.md)

## Network login

On Android, choose **Settings → Sync → Web editor → Open**, enter the server domain and tap **Continue**. Use the same username and password as in the browser. Tap the server name to switch, or **Account** for your profile. Updates keep the last directory so offline startup still works.

In the web directory chooser open **Connect from Files**. In Nemo press **Ctrl+L** and paste the address starting with `davs://`. Other WebDAV clients use the HTTPS address, for example `https://notes.example.org/dav/`. Choose a generic WebDAV connection. A successful sign-in shows the account's folders. Open one and edit the Markdown files in place. Keep your own local directory or the browser's offline copy for disconnected work. A WebDAV mount needs a connection.

### Run the file service

Set `primaryUrl` to the HTTPS origin in server.json. Run the server on a private interface behind a reverse proxy that preserves Host, sets X-Forwarded-Proto to https, and passes WebDAV methods and headers. Enable the route on the account server with `YHWH_WEBDAV=1 ./yhwh-cloud server DATA`. Reserve `/dav/` for this service. The loopback directory launcher stays independent.

The file service uses the server's local account passwords, login throttling, membership and path permissions. It exposes plain single-prefix directories without nested mounts. Names follow the URL prefixes. Dot files, internal Git history and bundled library files stay out of the listing. The default transfer limit is 64 MiB per file. Set `YHWH_DAV_MAX_MIB` to adjust it. COPY needs a new name. Move within one directory tree, and copy via a local folder to transfer between roots. A move copies the destination first and only removes the matching source revision. Interrupted moves can leave both copies. Locks coordinate WebDAV clients during a server run. Web editor changes can still arrive while a file is open.

After building, run `python3 scripts/test-webdav.py` to test a disposable account server. Pass a different server binary as the first argument if needed.

## Upstream documentation

![GitHub Repo stars](https://img.shields.io/github/stars/silverbulletmd/silverbullet)
![Docker Pulls](https://img.shields.io/docker/pulls/zefhemel/silverbullet)
![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/silverbulletmd/silverbullet/total)
![GitHub contributors](https://img.shields.io/github/contributors/silverbulletmd/silverbullet)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/silverbulletmd/silverbullet)

# SilverBullet
SilverBullet is a knowledge base that scales from keeping just a few personal notes, to maintaining a product’s full documentation, to your hyper customized team’s wiki with custom workflows. It supports both single-user and multi-player editing. And builds all this on top of a folder with _markdown_ files, turbo charged with (Space) Lua, fully under your (versioned) control.


## Installing SilverBullet
Check out the [instructions](https://docs.silverbullet.md/Install).

## Developing SilverBullet
SilverBullet's frontend ("client") is written in [TypeScript](https://www.typescriptlang.org/) and built on top of the excellent [CodeMirror 6](https://codemirror.net/) editor component. Additional UI is built using [Preact](https://preactjs.com). [ESBuild](https://esbuild.github.io) is used to build the frontend.

The server backend is written in [Rust](https://www.rust-lang.org/). It serves the pre-built client bundle, the file/space HTTP API, authentication, and a headless-Chrome runtime for server-side Lua.

## Code structure
* `bin/silverbullet/`: The standalone `silverbullet` server binary (Rust) (this is the one you generally run)
* `bin/sb/`: The `sb` CLI client (Rust)
* `bin/plug-compile.ts`: the plug compiler
* `client/`: The SilverBullet client (browser, TypeScript)
* `server/`: The SilverBullet server library (Rust): HTTP router, handlers, auth, runtime seam
* `server-common/`: Shared Rust crate (space primitives, shared types)
* `server-runtime-chrome/`: Headless-Chrome runtime backend (Rust)
* `plugs`: Set of built-in plugs (TypeScript) that are distributed with SilverBullet
* `libraries`: A set of libraries (space scripts, page templates, slash templates) distributed with SilverBullet (Space Lua)
* `plug-api/`: Useful APIs for use in plugs and published to NPM
  * `lib/`: Useful libraries to be used in plugs
  * `syscalls/`: TypeScript wrappers around syscalls
  * `types/`: Various (client) types that can be references from plugs
* `scripts/`: Useful scripts
* `docs/`: documentation (published as docs.silverbullet.md and bundled as Desktop's Help)

### Requirements
* [Node.js](https://nodejs.org/) 24+ and npm 10+: Used to build the frontend (client) and plugs
* [Rust](https://www.rust-lang.org/tools/install) (stable, via `rustup`): Used to build the server

The project includes `.nvmrc` and `.node-version` files. If you use [nvm](https://github.com/nvm-sh/nvm) or another Node version manager, it will automatically use the correct Node.js version:

```shell
nvm use  # If using nvm
```

First, install dependencies:

```shell
make setup
```

To create a (release) build:

```shell
make
```

This will produce `silverbullet` and `cli` binaries in `./target/release/`, run `./target/release/silverbullet` to run the server.

### Development workflow

SilverBullet has two halves you rebuild **independently**:

* The **client** (TypeScript: `client/`) is built by ESBuild into `client_bundle/`, which the server then serves.
* The **server** (Rust: `server/`, `server-common/`, `server-runtime-chrome/`, `bin/silverbullet/`) is a compiled binary.

Run the server in development with `cargo run`. A **debug** build serves the client bundle **live from `client_bundle/` on disk** (a release build embeds it instead):

```shell
npm run build
cargo run <PATH-TO-YOUR-DATA-FOLDER>
```

**When you change only the client** (TypeScript in `client/`): you do **not** need to restart the server. Rebuild just the client bundle and reload the page in your browser — the debug server serves the freshly-built bundle straight from disk:

```shell
npm run build
```

To build a self-contained **release** binary (with the client bundle embedded), and run it:

```shell
make
./target/release/silverbullet <PATH-TO-YOUR-DATA-FOLDER>
```

### Useful development tasks

```shell
# Clean all generated files
make clean
# Typecheck and lint all code
make check
# Format all code
make fmt
# Run all tests
make test
# Run benchmarks
make bench
```

### Build a docker container
Note, you do not need Node.js nor Rust locally installed for this to work:

```shell
docker build -t silverbullet .
```

To run:
```shell
docker run -p 3000:3000 -v <PATH-TO-YOUR-DATA-FOLDER>:/data silverbullet
```

## Tools from chat

A tool can include a JavaScript function body in a `plugin` block. It gets a copy of its own saved data and the current event. It returns rows for the app to draw. Running code in a short-lived worker keeps it away from the page, Android bridge and account credentials. The app checks the first view before saving. Bad code leaves the old tool in place. Changes to app settings go through the app's own checks.

Choose a tool's location button to request approximate location, or its file button to pick a text file to read or save. Sharing opens the system chooser. Only use tools you trust with the data you give them. Use history to restore older tools. Restoring a tool cannot take back a file sent or saved outside the app. Adding a new Android capability that the app does not yet expose requires a new build.
