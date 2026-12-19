# Android Cloud

Start BoxActivity from the launcher. Only the assets produced by `make box-ui`
run with the AndroidCloud bridge. Keep the existing server chooser, cookies and
offline data in CloudActivity, which has no native file bridge.

Keep editor operations on the disk queue and WebDAV requests on the network
queue. Obtain shared folders from Android's system picker. Keep device-only
credentials in Android Keystore encrypted storage and never return the
password through the bridge. Use a disposable emulator for `make device-check`.

Keep JobScheduler and the editor on the same bundled reconciliation code,
origin, IndexedDB and per-box Web Lock. Never block an editor save behind
a transfer. Keep the task entry point in `box/background.mjs`. Read local
CSS from `.obsidian/snippets` then `.yhwh/snippets` with the same basename
overriding the original. Leave hidden files out of all WebDAV listings.
