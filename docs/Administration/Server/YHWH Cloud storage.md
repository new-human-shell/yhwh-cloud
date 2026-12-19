# Hosting a box

A browser and a WebDAV client use the same account, box and file permissions.
For a box at `https://notes.example.org/main/`, enter
`https://notes.example.org/dav/main/` in Sync on each device. A file manager
can open `davs://notes.example.org/dav/` to choose among the account's boxes.
Keep the box private unless you intend to publish it.

## Run the server

Build with `make build-rs`. Install Git and Git LFS on the Unix server. With
the service stopped, back up the entire data directory before changing an
existing installation. Include hidden files and preserve hard links.

```sh
YHWH_WEBDAV=1 YHWH_IMMUTABLE_MEDIA=1 ./yhwh-cloud server ./data -L 127.0.0.1
```

Complete account setup locally. Set `primaryUrl` to the public HTTPS origin.
Forward the original Host, set `X-Forwarded-Proto` to `https`, and forward
WebDAV methods and conditional headers through your HTTPS reverse proxy.
Keep the underlying HTTP listener private. Use a single URL prefix and a
dedicated directory for each box. Select **Managed** Git history in the
server's settings (`"revisions": "managed"` in `spaces.json`). Initial setup
defaults to managed history. Leave Git remote sync off for a single-copy box.

Each WebDAV PUT represents a complete file. The server buffers the request
and accepts up to 64 MiB by default. `YHWH_DAV_MAX_MIB` accepts an integer
from 1 to 1024. Budget memory for concurrent transfers and check your proxy
and device limits before raising it. Larger files remain visible in listings.
The WebDAV client can send `If-None-Match: *` to create a file or the current
`If-Match` tag to update or delete it. A competing update returns 412.
The tag is the same quoted SHA-256 revision in PROPFIND, GET and PUT.

## Inspect history and disk usage

Git batches edits into snapshots attributed to accounts. By default the
server commits after 30 quiet seconds or five minutes of continuous editing.
Run these commands in the server's box directory after the first commit.

```sh
git log --oneline --stat
git lfs ls-files --long
git show HEAD:Film.mp4
stat -c '%i %h %n' Film.mp4
```

With `YHWH_IMMUTABLE_MEDIA=1`, a newly uploaded MP4 is a read-only file in
the server's working tree. Its Git LFS object under `.git/lfs/objects/`
shares the same inode. The commit records a short pointer. Another copy of
the same bytes in this box reuses the same object. A replacement gets a new
inode and preserves the earlier payload. Deduplication applies to new
uploads. Enabling this option leaves previously stored files and historical
Git blobs in place.

The extension list and generated Git attributes live in
`server-common/src/space/media.rs`. To change the list, stop the service,
move the generated `.git/info/attributes` aside, then start the new build.
The server refuses to overwrite custom attributes.

**Use this option only on a dedicated filesystem managed through the server.**
Hard links require the working directory and Git objects to be on the same
filesystem. Never change file permissions to edit the server's media files
in place. Doing so could change historical bytes too. Edit the local copy
on a device or use the server API, which replaces files atomically.
Keep Git LFS installed. Back up the entire directory including
`.git/lfs/objects` and `.git/info/attributes`. A plain Git clone alone omits
the payloads. Avoid pruning Git LFS objects needed by earlier revisions.

## Test on an empty temporary server

The following command needs Git LFS, rclone and FUSE 3. It creates disposable
credentials and checks two simultaneous writers, an actual mounted client,
a Git commit, an MP4 replacement and inode sharing. Omit `YHWH_TEST_MOUNT`
on hosts without FUSE. Set `YHWH_DAV_MAX_MIB=96` to exercise a 65 MiB upload.
Omit `YHWH_IMMUTABLE_MEDIA` for the ordinary DAV test.

```sh
YHWH_TEST_MOUNT=1 YHWH_IMMUTABLE_MEDIA=1 python3 scripts/test-webdav.py
```

To exercise the same sync code used by both native apps, install the client
dependencies with `npm ci` and Chromium with `npx playwright install chromium`.
Alternatively, set `CHROMIUM_PATH` to your existing Chrome executable.
The test uses two separate folders and checks offline conflicts, server and
local edits during a transfer, an interrupted rename, and deletion.

```sh
YHWH_TEST_BOX=1 python3 scripts/test-webdav.py
```
