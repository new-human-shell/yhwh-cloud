#!/usr/bin/env python3
"""Exercise an isolated copy of the multi-user server with a temporary root."""

import base64
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as XML
from urllib.parse import unquote

mount = os.getenv("YHWH_TEST_MOUNT") == "1"
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
host = f"127.0.0.1:{port}" if mount else "notes.example.test"
password = secrets.token_urlsafe(20)
auth = "Basic " + base64.b64encode(f"editor:{password}".encode()).decode()
binary = Path(
    sys.argv[1] if len(sys.argv) > 1 else "target/release/silverbullet"
).resolve()
env = {k: v for k, v in os.environ.items() if not k.startswith("SB_")}
env.update(YHWH_WEBDAV="1", SB_UPDATE_CHECK="0")
media = env.get("YHWH_IMMUTABLE_MEDIA") == "1"


def call(method, path, expected, data=b"", *, user=True, **extra):
    connection = HTTPConnection("127.0.0.1", port, timeout=15)
    headers = {"Host": host, "X-Forwarded-Proto": "https", **extra}
    if user:
        headers["Authorization"] = auth
    connection.request(method, "/dav/" + path, data, headers)
    response = connection.getresponse()
    content = response.read()
    connection.close()
    assert response.status == expected, (method, path, response.status, content[:160])
    return content, response.headers


def listing(path):
    xml, _ = call("PROPFIND", path, 207, Depth="1")
    return {unquote(node.text) for node in XML.fromstring(xml).iter("{DAV:}href")}


def racing_put():
    path = "main/concurrent.md"
    _, start = call("PUT", path, 201, b"Version A", **{"If-None-Match": "*"})
    tag = start["etag"]
    assert tag == '"sha256:' + hashlib.sha256(b"Version A").hexdigest() + '"'
    assert tag == call("GET", path, 200)[1]["etag"]
    xml, _ = call("PROPFIND", path, 207, Depth="0")
    assert tag == XML.fromstring(xml).findtext(".//{DAV:}getetag")
    call("PUT", path, 412, b"Version B", **{"If-None-Match": "*"})
    # Begin an upload and let the other device finish before the body arrives.
    phone = HTTPConnection("127.0.0.1", port, timeout=30)
    phone.putrequest("PUT", "/dav/" + path, skip_host=True)
    for name, value in {
        "Host": host,
        "X-Forwarded-Proto": "https",
        "Authorization": auth,
        "Content-Length": "9",
        "If-Match": tag,
        "Expect": "100-continue",
    }.items():
        phone.putheader(name, value)
    phone.endheaders()
    ready = b""
    while not ready.endswith(b"\r\n\r\n"):
        chunk = phone.sock.recv(1024)
        assert chunk, "Missing 100 Continue"
        ready += chunk
    assert ready.startswith(b"HTTP/1.1 100 "), ready
    phone.send(b"Version ")
    _, latest = call("PUT", path, 204, b"Version C", **{"If-Match": tag})
    phone.send(b"B")
    response = phone.getresponse()
    assert response.status == 412, response.status
    response.read()
    phone.close()
    call("DELETE", path, 412, **{"If-Match": tag})
    assert call("GET", path, 200)[0] == b"Version C"
    call("DELETE", path, 204, **{"If-Match": latest["etag"]})
    print("Matching WebDAV revisions and two-device conditional writes passed")


def check_media(box):
    # Raising the DAV request limit also exercises a transfer larger than
    # the default cap. Keep the ordinary test small.
    size = 65 if int(env.get("YHWH_DAV_MAX_MIB", "64")) >= 65 else 1
    header = b"\x00\x00\x00 ftypisom"
    payload = header + os.urandom(size * 1024 * 1024 - len(header))
    digest = hashlib.sha256(payload).hexdigest()
    obj = box / ".git/lfs/objects" / digest[:2] / digest[2:4] / digest
    path = "main/Film.Mp4"
    _, first = call("PUT", path, 201, payload)
    call("PUT", "main/copy.mov", 201, payload)
    call("PUT", "main/copy.mov", 204, payload)
    assert not list(box.glob(".copy.mov.sb-write-*"))
    assert obj.samefile(box / "Film.Mp4") and obj.samefile(box / "copy.mov")
    assert obj.stat().st_mode & 0o222 == 0
    assert call("GET", path, 200)[0] == payload
    # Wait through the configured quiet period, then inspect the real commit.
    for _ in range(60):
        pointer = subprocess.run(
            ["git", "-C", box, "show", "HEAD:Film.Mp4"],
            capture_output=True,
        )
        if pointer.returncode == 0:
            break
        time.sleep(0.5)
    assert pointer.returncode == 0, pointer.stderr
    assert pointer.stdout == (
        f"version https://git-lfs.github.com/spec/v1\noid sha256:{digest}\n"
        f"size {len(payload)}\n"
    ).encode()
    assert obj.samefile(box / "Film.Mp4")
    call("PUT", path, 204, b"new content", **{"If-Match": first["etag"]})
    assert obj.read_bytes() == payload
    assert (box / "copy.mov").read_bytes() == payload
    assert (box / "Film.Mp4").read_bytes() == b"new content"
    print("Git LFS pointer, single-copy object and preserved previous version passed")


def mounted_client(root):
    # Exercise a real DAV client over loopback in the disposable server only.
    mountpoint = root.parent / "mounted"
    mountpoint.mkdir()
    config = {
        **env,
        "RCLONE_CONFIG": os.devnull,
        "RCLONE_CONFIG_BOX_TYPE": "webdav",
        "RCLONE_CONFIG_BOX_URL": f"http://{host}/dav/",
        "RCLONE_CONFIG_BOX_VENDOR": "other",
        "RCLONE_CONFIG_BOX_USER": "editor",
        "RCLONE_CONFIG_BOX_PASS": subprocess.check_output(
            ["rclone", "obscure", "-"], input=password.encode()
        )
        .decode()
        .strip(),
    }
    client = subprocess.Popen(
        [
            "rclone",
            "mount",
            "box:",
            str(mountpoint),
            "--webdav-headers",
            f"X-Forwarded-Proto,https,Referer,https://{host}/dav/",
            "--cache-dir",
            str(root.parent / "cache"),
        ],
        env=config,
    )
    try:
        for _ in range(100):
            if client.poll() is not None:
                raise RuntimeError("Mount failed")
            if os.path.ismount(mountpoint):
                break
            time.sleep(0.1)
        assert os.path.ismount(mountpoint)
        assert (mountpoint / "main/index.md").read_text() == "Hello"
        (mountpoint / "main/mounted.md").write_text("WebDAV")
        assert (root / "spaces/main/mounted.md").read_text() == "WebDAV"
        print("Mounted rclone read and write passed")
    finally:
        if os.path.ismount(mountpoint):
            subprocess.run(["fusermount3", "-u", mountpoint], check=True)
        if client.poll() is None:
            client.terminate()
        client.wait(10)


def exercise(root):
    _, headers = call("OPTIONS", "", 200, user=False)
    assert "DAV" in headers
    _, headers = call("PROPFIND", "", 401, user=False, Depth="1")
    assert headers["WWW-Authenticate"].startswith("Basic ")
    assert listing("") == {"/dav/", "/dav/main/", "/dav/shared/"}
    assert listing("main/") == {"/dav/main/", "/dav/main/index.md"}
    assert call("GET", "shared/index.md", 200)[0] == b"Hello"
    call("PUT", "shared/read-only.md", 403, b"read only")
    print("Directory listing and read-only membership passed")

    call("MKCOL", "main/alpha/", 201)
    path = "main/alpha/Field%20notes%20%CE%B2.md"
    disk = root / "spaces" / unquote(path)
    _, headers = call("PUT", path, 201, b"Hello there")
    assert disk.read_bytes() == b"Hello there"
    assert call("GET", path, 206, Range="bytes=2-4")[0] == b"llo"
    old = headers["etag"]
    _, headers = call("PUT", path, 204, b"Changed", **{"If-Match": old})
    assert headers["etag"] != old
    call("PUT", path, 412, b"stale", **{"If-Match": old})
    assert disk.read_bytes() == b"Changed"
    disk.write_bytes(b"Local edit")
    assert call("GET", path, 200)[0] == b"Local edit"
    print("PUT, conditional save, range read and on-disk edit passed")

    dest = f"https://{host}/dav/main/"
    call("COPY", path, 201, Destination=dest + "copy.md")
    call("MOVE", "main/copy.md", 201, Destination=dest + "moved.md")
    assert call("GET", "main/moved.md", 200)[0] == b"Local edit"
    call("MOVE", "main/alpha/", 201, Destination=dest + "beta/")
    assert "/dav/main/beta/Field notes β.md" in listing("main/beta/")
    call("DELETE", "main/moved.md", 204)
    call("DELETE", "main/beta/", 204)
    assert listing("main/") == {"/dav/main/", "/dav/main/index.md"}
    print("Copy, rename, directory move and delete passed")
    call("PUT", "main/oversized.mp4", 413, **{"Content-Length": str(2**31)})
    assert not (root / "spaces/main/oversized.mp4").exists()
    racing_put()
    if env.get("YHWH_TEST_BOX") == "1":
        subprocess.run(
            ["node", Path(__file__).with_name("test-box-sync.mjs")],
            input=json.dumps(
                {"root": str(root), "host": host, "port": port, "auth": auth}
            ),
            text=True,
            check=True,
        )
    if media:
        check_media(root / "spaces/main")
    if mount:
        mounted_client(root)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp) / "data"
    subprocess.run(
        [binary, "setup", root, "--admin", "editor:" + password],
        check=True,
        env=env,
        stdout=subprocess.DEVNULL,
    )
    users = json.loads((root / "users.json").read_text())
    users["editor"]["admin"] = False
    (root / "users.json").write_text(json.dumps(users))
    (root / "server.json").write_text(json.dumps({"primaryUrl": "https://" + host}))
    spaces = {}
    for name, role in (("main", "write"), ("shared", "read"), ("private", None)):
        folder = "spaces/" + name
        (root / folder).mkdir(parents=True)
        (root / folder / "index.md").write_text("Hello")
        spaces[name] = {
            "name": name.title(),
            "folder": folder,
            "access": "none",
            "binding": {"prefix": "/" + name},
            "members": {"editor": {"role": role}} if role else {},
        }
    if media:
        # A temporary directory can itself be inside a checkout.
        subprocess.run(["git", "init", "-q", root / "spaces/main"], check=True)
        spaces["main"].update(revisions="managed", revisionsCommit={"quietSecs": 5})
    (root / "spaces.json").write_text(json.dumps(spaces))
    process = subprocess.Popen(
        [binary, root, "-L", "127.0.0.1", "-p", str(port)],
        env=env,
        stdout=subprocess.DEVNULL,
    )
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError("Server exited during startup")
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                time.sleep(0.1)
        exercise(root)
    finally:
        process.terminate()
        process.wait(10)
