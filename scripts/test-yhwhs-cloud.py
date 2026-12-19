#!/usr/bin/env python3
"""Verify the parallel deployment on loopback without root, systemd or a DNS change."""
import http.client
import json
import os
from pathlib import Path
import runpy
import secrets
import socket
import subprocess
import sys
import tempfile
from urllib.parse import quote

here = Path(__file__).resolve().parent
installer = runpy.run_path(str(here / "install-yhwhs-cloud.py"))
binary = Path(sys.argv[1] if len(sys.argv) > 1 else here.parent / "target/release/silverbullet")
env = {k: v for k, v in os.environ.items() if not k.startswith("SB_")}
env.update(YHWH_WEBDAV="1", SB_UPDATE_CHECK="0", SB_SHELL_BACKEND="disabled")

with tempfile.TemporaryDirectory() as folder:
    base = Path(folder)
    data = base / "data"
    data.mkdir()
    (base / "silverbullet").symlink_to(binary.resolve())
    (base / "enable-box-history.py").symlink_to(here / "enable-box-history.py")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    installer["initialize"](data, base, port, secrets.token_urlsafe(32))
    private = data / "spaces/horeb/Private.md"
    private.write_text("My unpublished note")
    pages = installer["public_pages"]()
    installer["publish_docs"](data, base, pages)
    public = {"/docs/.fs/" + quote(rel.as_posix()): source.read_bytes()
              for source, rel in pages}
    boxes = json.loads((data / "spaces.json").read_text())
    assert len(boxes) == 2
    assert boxes["documentation"]["readOnly"]
    assert (private.parent / ".git/yhwh-lfs-v1").exists()
    process = subprocess.Popen(
        [base / "silverbullet", data, "-L", "127.0.0.1", "-p", str(port)],
        env=env, stdout=subprocess.DEVNULL)
    try:
        assert installer["ready"](port)
        headers = {"Host": installer["HOST"], "X-Forwarded-Proto": "https"}
        cases = (
            ("GET", "/horeb/", 200),  # public app shell only
            ("GET", "/horeb/.fs", 401),
            ("GET", "/horeb/.config", 401),
            ("GET", "/horeb/Private", 302),
            ("PROPFIND", "/dav/horeb/", 401),
            ("GET", "/docs/", 200),
            *(("GET", path, 200) for path in public),
            ("GET", "/docs/.fs/Private.md", 404),
            ("PUT", "/docs/.fs/index.md", 401),
        )
        for method, path, status in cases:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
            conn.request(method, path, headers=headers)
            res = conn.getresponse()
            payload = res.read()
            conn.close()
            assert res.status == status, (method, path, res.status)
            assert b"My unpublished note" not in payload
            if status == 200 and path in public:
                assert payload == public[path]
            if path == "/docs/":
                assert b"YHWH Cloud" in payload
            if status == 302:
                assert "/horeb/.auth" in res.getheader("Location")
        print("Private Horeb, account login, public documentation and denied writes passed")
    finally:
        process.terminate()
        process.wait(timeout=15)
