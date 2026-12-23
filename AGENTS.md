# YHWH Cloud

Use master on new-human-shell/yhwh-cloud. Track silverbulletmd/silverbullet on upstream/main. Preserve the SilverBullet plugin, Lua, CLI and server interfaces when changing user-facing labels.

Open a plain local directory with ./yhwh-cloud DIRECTORY. Only seed an empty directory. Keep server control files outside user notes. Serve accounts with ./yhwh-cloud server DATA. Keep offline editing and sync enabled by default, including attachments. Verify an offline edit across a reload, reconnection and disk read. Never erase an existing browser database to force an update.

Keep the tree and outline in view.defaults and the palette in the standard Everforest Dark theme. Keep the LD mark, YHWH Mobile Wadi el-Hol tracing and Sinai artwork in client/images. Use the native command registry for both the ribbon and shortcuts. Preserve the docked Workbench alongside the settings dialog.

Install and build with npm ci and make build-rs as needed. Reserve long test suites (including full Rust, frontend and end-to-end CI) for explicit requests. Use android/README.md to build and sign the APK. Keep signing keys, credentials, live configuration, models, notes and deployment snapshots out of the repository.

For hosted file access use /dav/ on the primary HTTPS origin with YHWH_WEBDAV=1. Derive the directory list from account grants and URL prefixes. Keep mutations on the application's file routes so per-user permissions, history, offline sync and search stay consistent. Never add a separate password database. Run python3 scripts/test-webdav.py with the built server and check a mounted client before publishing changes.

Start installed clients in their local box. Keep Android's previous website, cookies and offline storage available through the separate Web editor. Never expose the native bridge to the remote origin. The website and DAV use the same server account. Keep device credentials out of settings.

Build the shared local editor from box/ with make box-ui. Preserve Genesis for local work, Exodus for connected boxes, Samuel's box boundary and the unobtrusive lower-right sync indicator. Keep changes to the shared DAV reconciler in box/sync.mjs and refresh the YHWH Mobile copy with its Make target. Verify an offline edit after restart, multiple devices, stale writes, nested attachments, missing listings and conflicting edits. Keep network transfers off the local editor queue.

Use .yhwh/settings for line-oriented box preferences. Use ~/.config/yhwh-cloud for global files and ~/.cache/yhwh-cloud for caches. Read defaults from PREFIXES and give PREFIX/etc/yhwh-cloud priority when present, mirroring writes to home in the background without symlinks. Suggest /mnt/horeb only as a dedicated folder. Leave unrelated files untouched.

The default private endpoint is https://yhwhs.cloud/dav/main/. Keep /dav/docs/ separate and explicitly public through /docs/. Store no personal content or access data in Git. Keep all production Git LFS media writes atomic. Follow hosting/README.md for new installations. Never initialize an existing data directory.

Keep publishing opt-in. Review selected Markdown copies before writing to a different public box. Leave links and attachments behind, strip private metadata, and show which files will be replaced. Treat every visible file under the public box as published. Keep the sample documentation editable under hosting/Documentation-box. Never link the unlisted APK page from public documentation.

Read local presentation CSS in .obsidian/snippets and then .yhwh/snippets. Apply only note styles in the content pane. Keep file access restricted to regular CSS files and selected display keys. For explicitly requested full editor checks, run make test-box and make test-box-ui and smoke-test the packaged app on a temporary box.
