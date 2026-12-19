#!/usr/bin/env python3
"""Enable managed Git/LFS for one dedicated, stopped YHWH Cloud box.

No changes unless --apply. Install the hook below only in a new repository
or an existing YHWH-managed one. Never change a user's global Git settings.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import uuid

MEDIA = ("mp4 m4v mov mkv avi webm wav flac mp3 m4a ogg opus jpg jpeg png gif "
         "webp heic heif tif tiff raw dng pdf zip gz xz 7z tar iso apk bin").split()
MARKER = "# YHWH Cloud managed media v1"


def git(*args, cwd=None, check=True):
    return subprocess.run(["git", *args], check=check, cwd=cwd, stdout=subprocess.PIPE)


def digest(stream):
    h = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(block)
    return h.hexdigest()


def share(path):
    """Share the worktree inode with the verified LFS object, never the reverse.

    Server writes always create an independent file, replacing the old name
    atomically. No write to a worktree path can overwrite a newer DAV save.
    """
    if path.suffix[1:].lower() not in MEDIA or not path.is_file():
        return
    if any(p.is_symlink() for p in (path, *path.parents)):
        raise ValueError("Refusing symlink in media path")
    with path.open("rb") as stream:
        old = os.fstat(stream.fileno())
        if not stat.S_ISREG(old.st_mode) or old.st_nlink != 1 or old.st_size == 0:
            return
        oid = digest(stream)
        cache = Path(".git/lfs/objects") / oid[:2] / oid[2:4] / oid
        if (not cache.is_file() or cache.stat().st_size != old.st_size
                or any(p.is_symlink() for p in (cache, *cache.parents))):
            raise ValueError("No matching local LFS object")
        tmp = cache.with_name(f".yhwh-{uuid.uuid4().hex}")
        os.link(path, tmp, follow_symlinks=False)
        try:
            linked = tmp.lstat()
            if (not os.path.samestat(old, linked) or old.st_mtime_ns != linked.st_mtime_ns
                    or old.st_size != linked.st_size):
                raise ValueError("Media changed while linking, retaining the LFS copy")
            # Never mutate a historical object through a writable live file.
            os.fchmod(stream.fileno(), stat.S_IMODE(old.st_mode) & ~0o222)
            os.replace(tmp, cache)
        finally:
            tmp.unlink(missing_ok=True)


def hook():
    paths = git("diff-tree", "--root", "--no-commit-id", "--name-only", "-r",
                "--no-renames", "--diff-filter=AM", "-z", "HEAD").stdout.split(b"\0")
    failures = []
    for raw in filter(None, paths):
        try:
            share(Path(os.fsdecode(raw)))
        except (OSError, ValueError) as exc:
            failures.append(f"{raw!r}: {exc}")
    log = Path(".git/yhwh-lfs-warnings")
    if failures:
        with log.open("a") as stream:
            print(*failures, sep="\n", file=stream)
        print(f"Retained separate LFS copies. Review {log}", file=sys.stderr)


def atomic_write(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.fsync(f.fileno())
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def setup():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("space_id")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    data = args.data.resolve(strict=True)
    config = data / "spaces.json"
    if config.is_symlink():
        sys.exit("Expected a regular spaces.json")
    original = config.read_bytes()
    spaces = json.loads(original)
    space = spaces.get(args.space_id)
    if not space or space.get("readOnly") or space.get("mounts"):
        sys.exit("Choose a writable, standalone box")
    if (space.get("gitSync") or {}).get("mode", "off") != "off":
        sys.exit("Use a dedicated box without a separate Git push/pull remote")
    path = (data / (space.get("folder") or f"spaces/{args.space_id}")).resolve(strict=True)
    if path == data or data.is_relative_to(path) or not path.is_dir():
        sys.exit("Choose a separate box, never the server data directory")
    repo = path / ".git"
    if repo.is_symlink() or (repo.exists() and not repo.is_dir()):
        sys.exit("Expected a standalone repository")
    if any((parent / ".git").exists() for parent in path.parents):
        sys.exit("Refusing a box inside another repository")
    git("lfs", "version", cwd=path)
    if git("config", "--get", "core.hooksPath", cwd=path, check=False).returncode == 0:
        sys.exit("Refusing a custom Git hooks directory")
    if repo.exists():
        if git("config", "--local", "--get", "silverbullet.managed",
               cwd=path, check=False).stdout.strip() != b"true":
            sys.exit("Refusing to take over an unmanaged repository")
        if git("diff", "--cached", "--quiet", cwd=path, check=False).returncode:
            sys.exit("Refusing to include staged changes")
        if git("diff", "--quiet", cwd=path, check=False).returncode:
            sys.exit("Commit existing worktree edits before converting media")
    post = repo / "hooks/post-commit"
    for item in (post, repo / "info/attributes", repo / "info/exclude"):
        if item.is_symlink() or item.parent.is_symlink():
            sys.exit("Refusing linked Git metadata")
    if post.exists() and post.read_bytes() != Path(__file__).read_bytes():
        sys.exit("Refusing to replace an existing post-commit hook")
    print(f"{path}: managed Git history, local Git LFS, read-only media hardlinks")
    if not args.apply:
        print("Preview only. Stop the server and rerun with --apply to enable.")
        return
    os.umask(0o077)
    if not repo.exists():
        git("init", "-q", cwd=path)
        git("config", "--local", "silverbullet.managed", "true", cwd=path)
    git("lfs", "install", "--local", "--skip-repo", cwd=path)
    post.parent.mkdir(exist_ok=True)
    atomic_write(post, Path(__file__).read_bytes(), 0o700)
    patterns = []
    for ext in MEDIA:
        glob = "".join(f"[{c}{c.upper()}]" if c.isalpha() else c for c in ext)
        patterns.append(f"*.{glob} filter=lfs diff=lfs merge=lfs -text")
    for name, lines in (("attributes", patterns), ("exclude", [".*"])):
        dest = repo / "info" / name
        dest.parent.mkdir(exist_ok=True)
        existing = dest.read_text() if dest.exists() else ""
        if MARKER not in existing.splitlines():
            text = existing + "\n" + MARKER + "\n" + "\n".join(lines) + "\n"
            atomic_write(dest, text.encode(), 0o600)
    # Convert tracked media in a new commit. Never rewrite old history.
    git("add", "--renormalize", "--", ".", cwd=path)
    if git("diff", "--cached", "--quiet", cwd=path, check=False).returncode == 1:
        git("-c", "user.name=YHWH Cloud", "-c", "user.email=cloud@localhost",
            "-c", "commit.gpgsign=false", "commit", "-qm", "Store media with Git LFS", cwd=path)
    atomic_write(repo / "yhwh-lfs-v1", b"local\n", 0o600)
    if config.read_bytes() != original:
        sys.exit("spaces.json changed during setup, rerun with the server stopped")
    space["revisions"] = "managed"
    atomic_write(config, (json.dumps(spaces, ensure_ascii=False, indent=2) + "\n").encode(),
                 stat.S_IMODE(config.stat().st_mode))
    print("Ready. Start the server to take the first snapshot.")


if __name__ == "__main__":
    if Path(__file__).name == "post-commit":
        hook()
    else:
        setup()
