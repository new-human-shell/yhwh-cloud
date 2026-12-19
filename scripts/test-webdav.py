#!/usr/bin/env python3
"""Exercise an isolated copy of the multi-user server with a temporary root."""

import base64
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
    (root / "spaces.json").write_text(json.dumps(spaces))
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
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
