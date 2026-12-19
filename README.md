# YHWH Cloud

Open a directory. Write Markdown. Link notes with `[[double brackets]]`. The files belong to you.

```sh
npm ci
make build-rs
./yhwh-cloud ~/Notes
```

Build with Node 24, npm, stable Rust and a C toolchain. The launcher uses Python 3.10+ and opens a loopback-only editor. An empty directory gets two editable examples. Your notes and attachments stay in the chosen folder. The search index and local settings for the server live under `$XDG_STATE_HOME/yhwh-cloud` (normally `~/.local/state/yhwh-cloud`). Use a trusted, single-user computer for this unauthenticated local mode. Use `--no-browser` to print the address or `--port` to change ports.

For a multi-user server, run `./yhwh-cloud server ./data` and finish account setup locally before putting it behind HTTPS. Open **/home** to choose a directory. A regular login keeps an offline copy after initial sync. Wait for **Ready offline** in the bottom bar, then bookmark that directory and open it directly when offline. Edits sync back to regular files in the server directory. Shared computer sessions skip offline storage. A separate local folder is independent of hosted directories.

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
