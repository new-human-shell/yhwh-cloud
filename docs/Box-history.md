# Hosted box history

The web editor and WebDAV share one directory, one account policy and one Git history. The clients keep ordinary files. The server commits snapshots of changed paths after the configured quiet period. An edit saved several times inside that period produces one revision. Push/pull to an external Git host is optional and separate from device sync.

## Enable history on a dedicated Linux server

Use the account that runs the service. Install Git, Git LFS and Python 3.10 or later. Give the server a dedicated writable box on a filesystem supporting hard links. Keep its WebDAV and web editor as the only writers of media files. The public WebDAV URL for a box with prefix `/main` is `https://your-domain/dav/main/`.

1. Back up the data directory, including dotfiles. Stop the service.
2. Look up the box ID in `DATA/spaces.json`. It can differ from its URL prefix.
3. Preview the folder and apply once. This example uses a box with ID `main`.

   ```sh
   python3 scripts/enable-box-history.py DATA main
   python3 scripts/enable-box-history.py DATA main --apply
   YHWH_WEBDAV=1 ./yhwh-cloud server DATA
   ```

4. After startup, check the initial snapshot and LFS store in the box directory.

   ```sh
   git log -3 --stat
   git lfs ls-files
   git lfs fsck
   ```

Keep the existing HTTPS reverse proxy and server account configuration. Keep the server's private listener inaccessible to the internet. Only the trusted proxy should supply the original Host and X-Forwarded-Proto headers. Preserve WebDAV methods, Depth, If-Match, If-None-Match, Authorization and strong ETags without transformation. The primary URL must match the HTTPS origin.

The installer refuses a nested repository, custom hooks, unmanaged Git history, staged or modified tracked files, and boxes configured for Git push/pull. A plain box with no repository is fine. The helper adds local Git LFS attributes, excludes untracked dotfiles, installs a private post-commit hook and sets `revisions` to `managed` only on the selected box. Existing tracked media are converted in a new commit. Older Git objects stay intact. The server's usual managed Git mode without this helper still works but can duplicate media.

## What occupies disk space

Notes stay as normal Git blobs. Common image, audio, video, archive and document formats use standard Git LFS pointers. The extension list is in `scripts/enable-box-history.py`. After a commit, a hook checks the content hash and shares one read-only inode between the current media file and its LFS object. Git LFS temporarily needs room to create the object. Changing a movie through WebDAV or the web editor atomically replaces its live file. The old version stays recoverable in LFS. Independent live copies at different paths can still take separate space.

Never chmod a shared file writable or edit it in place. That could change a historical object. Use a separate copy and atomic rename for any manual media replacement. Check `.git/yhwh-lfs-warnings` for files where the hook kept both copies. Keep backups of the **entire server box**, including `.git/lfs/objects`, `.git/info` and `.git/hooks`. An ordinary clone omits server-local settings and may lack media. Never run LFS prune without a separate verified backup.

The history API reads and verifies local LFS objects before returning historical media. No network fetch is made. A missing or corrupt object produces an error. Recover an earlier movie to a fresh file from the server box with

```sh
git show REVISION:folder/movie.mp4 | git lfs smudge > /tmp/recovered-movie.mp4
```

## Sync behavior and limits

Use Depth 1 to list each directory. Individual file tags are quoted SHA-256 content digests. Create with `If-None-Match: *`, replace or delete with the last strong `If-Match` tag. A stale operation gets HTTP 412 and changes nothing. The server checks again after receiving the request body, under the same path lock used by browser saves. A directory digest failure returns an error so a client can retry instead of interpreting a partial listing as a deletion.

Private standalone account boxes on a WebDAV-enabled server include extensionless files. Dotfiles and the Git store stay invisible to DAV. Authenticated readers can fetch a limited presentation profile from the box's `/.yhwh` route. It includes display settings and regular CSS files installed locally under `.obsidian/snippets`. Only install trusted stylesheets.

The default WebDAV limit is 64 MiB per file. Set `YHWH_DAV_MAX_MIB` between 1 and 1024 to change it. Invalid values use the default. Requests are still buffered in memory. Allow for concurrent uploads, the previous version during a conditional write and the reverse proxy's body limit. A larger cap does not enable resumable transfers.

## Verify a build

```sh
python3 scripts/test-webdav.py
YHWH_TEST_LFS=1 YHWH_TEST_RCLONE=1 python3 scripts/test-webdav.py
YHWH_TEST_LARGE=1 python3 scripts/test-webdav.py
```

These tests create disposable loopback servers. The optional checks use Git LFS, rclone and a 65 MiB test payload, respectively. They leave real accounts and boxes alone.
