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

host = "notes.example.test"
password = secrets.token_urlsafe(20)
auth = "Basic " + base64.b64encode(f"editor:{password}".encode()).decode()
binary = Path(
    sys.argv[1] if len(sys.argv) > 1 else "target/release/silverbullet"
).resolve()
env = {k: v for k, v in os.environ.items() if not k.startswith("SB_")}
env.update(YHWH_WEBDAV="1", SB_UPDATE_CHECK="0")
if os.environ.get("YHWH_TEST_LARGE"):
    env["YHWH_DAV_MAX_MIB"] = "66"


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


def web(method, path, data=None, cookie=None):
    connection = HTTPConnection("127.0.0.1", port, timeout=30)
    headers = {"Host": host, "X-Forwarded-Proto": "https",
               "Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = cookie
    connection.request(method, path, data, headers)
    response = connection.getresponse()
    content = response.read()
    connection.close()
    assert response.status == 200, (method, path, response.status, content[:160])
    return content, response.headers


def tag(data):
    return '"sha256:' + hashlib.sha256(data).hexdigest() + '"'


def listing(path):
    xml, _ = call("PROPFIND", path, 207, Depth="1")
    return {unquote(node.text) for node in XML.fromstring(xml).iter("{DAV:}href")}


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
    assert headers["etag"] == tag(b"Hello there")
    xml, _ = call("PROPFIND", "main/alpha/", 207, Depth="1")
    assert tag(b"Hello there") in {n.text for n in XML.fromstring(xml).iter("{DAV:}getetag")}
    call("PUT", path, 412, b"oops", **{"If-None-Match": "*"})
    assert call("GET", path, 206, Range="bytes=2-4")[0] == b"llo"
    old = headers["etag"]
    _, headers = call("PUT", path, 204, b"Changed", **{"If-Match": old})
    assert headers["etag"] != old
    call("PUT", path, 412, b"stale", **{"If-Match": old})
    assert disk.read_bytes() == b"Changed"
    old_mtime = disk.stat().st_mtime_ns
    disk.write_bytes(b"Changed".upper())
    os.utime(disk, ns=(old_mtime, old_mtime))
    assert call("GET", path, 200)[1]["etag"] == tag(b"CHANGED")
    call("DELETE", path, 412, **{"If-Match": headers["etag"]})
    call("PUT", path, 412, b"ignored", **{"If-Match": headers["etag"]})
    assert disk.read_bytes() == b"CHANGED"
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

    call("PUT", "main/Makefile", 201, b"hello", **{"If-None-Match": "*"})
    assert "/dav/main/Makefile" in listing("main/")
    call("DELETE", "main/Makefile", 204, **{"If-Match": tag(b"hello")})
    call("GET", "main/.yhwh/settings", 403)
    print("Private box extensionless files and hidden paths passed")

    # Ensure the first request has time to evaluate its precondition and
    # start consuming the body before a second client edits via /.fs.
    login = json.dumps({"username": "editor", "password": password})
    _, headers = web("POST", "/.dashboard/api/login", login)
    cookie = headers["Set-Cookie"].split(";")[0]
    appearance = json.loads(web("GET", "/main/.yhwh", cookie=cookie)[0])
    assert appearance == {"settings": "font-size=17\n", "snippets": {"test.css": "h1 {}"}}
    request = HTTPConnection("127.0.0.1", port, timeout=20)
    request.putrequest("PUT", "/dav/main/index.md", skip_host=True)
    for key, value in {"Host": host, "Authorization": auth, "X-Forwarded-Proto": "https",
                       "If-Match": tag(b"Hello"), "Content-Length": "4"}.items():
        request.putheader(key, value)
    request.endheaders(b"sl")
    time.sleep(0.5)
    web("PUT", "/main/.fs/index.md", b"browser", cookie)
    request.send(b"ow")
    response = request.getresponse()
    assert response.status == 412, response.status
    request.close()
    assert call("GET", "main/index.md", 200)[0] == b"browser"
    print("Browser settings, snippets and a concurrent browser/DAV edit passed")

    if os.environ.get("YHWH_TEST_RCLONE"):
        # Only on loopback: mimic the TLS terminator on the test listener.
        secret = subprocess.check_output(["rclone", "obscure", "-"], input=password.encode())
        client = dict(env, RCLONE_CONFIG_BOX_TYPE="webdav",
                      RCLONE_CONFIG_BOX_VENDOR="other",
                      RCLONE_CONFIG_BOX_URL=f"http://{host}/dav/main/",
                      RCLONE_CONFIG_BOX_USER="editor",
                      RCLONE_CONFIG_BOX_PASS=secret.decode().strip())

        def rclone(*args):
            return subprocess.check_output(["rclone", "--config", os.devnull, "--retries", "1",
                                            "--header", "X-Forwarded-Proto: https",
                                            "--header", f"Referer: https://{host}/dav/main/", *args],
                                           env=client, timeout=30)

        assert b"index.md" in rclone("lsf", "box:")
        sample = root / "sample.md"
        sample.write_bytes(b"WebDAV round trip")
        rclone("copyto", str(sample), "box:round trip.md")
        assert rclone("cat", "box:round trip.md") == sample.read_bytes()
        rclone("deletefile", "box:round trip.md")
        print("rclone directory listing, upload, read and delete passed")

    if os.environ.get("YHWH_TEST_LARGE"):
        payload = bytes(65 * 1024 * 1024)
        revision = tag(payload)
        assert call("PUT", "main/large.mp4", 201, payload)[1]["etag"] == revision
        assert call("GET", "main/large.mp4", 200)[0] == payload
        call("DELETE", "main/large.mp4", 204, **{"If-Match": revision})
        del payload
        print("65 MiB video upload, readback and conditional delete passed")

    if not os.environ.get("YHWH_TEST_LFS"):
        return
    folder = root / "spaces/main"
    video = b"Sample binary\0" * 90000
    call("PUT", "main/sample.mp4", 201, video)
    web("POST", "/main/.revisions/", cookie=cookie)
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=folder)

    head = git("rev-parse", "HEAD").decode().strip()
    assert git("show", "HEAD:index.md") == b"browser"
    assert b"oid sha256:" in git("show", "HEAD:sample.mp4")
    oid = hashlib.sha256(video).hexdigest()
    obj = folder / ".git/lfs/objects" / oid[:2] / oid[2:4] / oid
    assert obj.samefile(folder / "sample.mp4")
    call("PUT", "main/sample.mp4", 204, b"Updated", **{"If-Match": tag(video)})
    web("POST", "/main/.revisions/", cookie=cookie)
    assert obj.read_bytes() == video
    assert web("GET", "/main/.revisions/sample.mp4?rev=" + head, cookie=cookie)[0] == video
    assert call("GET", "main/sample.mp4", 200)[0] == b"Updated"
    git("lfs", "fsck")
    print("Managed Git revisions, LFS deduplication and recovery passed")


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
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    if os.environ.get("YHWH_TEST_RCLONE"):
        host = f"127.0.0.1:{port}"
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
    (root / "spaces.json").write_text(json.dumps(spaces))
    main = root / "spaces/main"
    (main / ".yhwh").mkdir()
    (main / ".yhwh/settings").write_text("font-size=17\nprivate=redacted\n")
    (main / ".obsidian/snippets").mkdir(parents=True)
    (main / ".obsidian/snippets/test.css").write_text("h1 {}")
    if os.environ.get("YHWH_TEST_LFS"):
        subprocess.run([sys.executable, Path(__file__).with_name("enable-box-history.py"),
                        root, "main", "--apply"], check=True, env=env)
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
