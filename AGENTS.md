# YHWH Cloud

Use master on new-human-shell/yhwh-cloud. Track silverbulletmd/silverbullet on upstream/main. Preserve the SilverBullet plugin, Lua, CLI and server interfaces when changing user-facing labels.

Open a plain local directory with ./yhwh-cloud DIRECTORY. Only seed an empty directory. Keep server control files outside user notes. Serve accounts with ./yhwh-cloud server DATA. Keep offline editing and sync enabled by default, including attachments. Verify an offline edit across a reload, reconnection and disk read. Never erase an existing browser database to force an update.

Keep the tree and outline in view.defaults and the palette in the standard Everforest Dark theme. Keep the LD mark, YHWH Mobile Wadi el-Hol tracing and Sinai artwork in client/images. Use the native command registry for both the ribbon and shortcuts. Preserve the docked Workbench alongside the settings dialog.

Run npm ci, make build-rs, npm run check and npm test. Use android/README.md to build and sign the APK. Keep signing keys, credentials, live configuration, models, notes and deployment snapshots out of the repository.

For hosted file access use /dav/ on the primary HTTPS origin with YHWH_WEBDAV=1. Derive the directory list from account grants and URL prefixes. Keep mutations on the application's file routes so per-user permissions, history, offline sync and search stay consistent. Never add a separate password database. Run python3 scripts/test-webdav.py with the built server and check a mounted client before publishing changes.

Open Android at the server chooser on first use. Keep returning users' saved location and offline copy. Send credentials only through the selected server's normal sign-in page.
