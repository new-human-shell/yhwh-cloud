# Bring another device

1. Start with one folder on your phone or laptop. Check the files inside, including subfolders. Back it up.
2. Choose **Settings → Sync**. Enter the address of one WebDAV box, such as `https://yhwhs.cloud/dav/main/`, and your server username and password.
3. Choose **Connect and sync**. Keep writing while the arrows turn. Tap the lower-right icon to see the status.
4. On the second device, make an empty local box. Connect it to the same address and account. Wait for the check before editing a note already open on the first device.

You can work offline at any time. The desktop syncs while the app runs. Android can also sync in the background when the system allows it. Reopen the app to catch up after a force-stop.

## Which copy is which?

Use [the web editor](https://yhwhs.cloud/home) to see your boxes. In an open note, **Settings → Sync → View server copy** reads the latest text the server has received.

When two offline edits meet, the local version keeps the original filename and the remote edit is saved beside it with “cloud conflict” in the name. Read both before removing the extra copy. A deletion can travel to your other devices. Local removals go to `.yhwh/trash`. Git history on the server records earlier snapshots.

The server at yhwhs.cloud accepts WebDAV uploads up to 128 MiB per file. Put large files directly into the folder and let the app transfer them. Hidden files and folders stay local.

[[index|YHWH Cloud]] · [[Publish]]
