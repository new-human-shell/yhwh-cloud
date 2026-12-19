#!/usr/bin/env python3
"""Install an independent yhwhs.cloud service on an existing Linux server.

Default to a local plan. --apply installs a new loopback service only.
DNS and the existing reverse proxy remain under the host operator's control.
"""
import argparse
import getpass
import http.client
import json
import os
from pathlib import Path
import pwd
import runpy
import shutil
import socket
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
TEMPLATES = HERE.parent / "deploy/yhwhs.cloud"
HOST = "yhwhs.cloud"
PORT = 4646
NAME = "yhwhs-cloud"
STATE = Path("/var/lib") / NAME
LIB = Path("/usr/local/lib") / NAME
UNIT = Path("/etc/systemd/system") / (NAME + ".service")


def initialize(data, lib, port, password, prefix=()):
    helper = runpy.run_path(str(HERE / "provision-cloud.py"))
    request = helper["setup_request"](HOST, password)

    def run(*argv, **opts):
        subprocess.run([*prefix, "/usr/bin/python3", *argv], check=True, cwd=data.parent, **opts)

    run("-c", helper["SETUP"], data, lib / "silverbullet", str(port), input=request)
    config = json.loads((data / "server.json").read_text())
    spaces = json.loads((data / "spaces.json").read_text())
    if config.get("primaryUrl") != "https://" + HOST or len(spaces) != 1:
        sys.exit("Unexpected setup result. The service has not been started.")
    key, box = next(iter(spaces.items()))
    if box["binding"]["prefix"] != "/horeb" or box.get("access", "none") != "none":
        sys.exit("Expected one private Horeb box. The service has not been started.")
    run(lib / "enable-box-history.py", data, key, "--apply")


def public_pages():
    root = TEMPLATES / "Documentation-box"
    if root.is_symlink() or not (root / "index.md").is_file():
        sys.exit("Expected a trusted Documentation-box/index.md")
    pages = []
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        if path.is_symlink() or any(p.startswith(".") for p in rel.parts):
            sys.exit(f"Refusing linked or hidden documentation path {rel}")
        if path.is_file() and path.suffix == ".md":
            pages.append((path, rel))
    return pages


def publish_docs(data, lib, pages):
    # Copy a vetted documentation tree, never a subdirectory of the private
    # box. The service cannot write to the root-owned installation tree.
    target = lib / "Documentation-box"
    target.mkdir(mode=0o755)
    target.chmod(0o755)
    for source, rel in pages:
        dest = target / rel
        for directory in reversed(rel.parents):
            (target / directory).mkdir(exist_ok=True)
            (target / directory).chmod(0o755)
        shutil.copyfile(source, dest)
        dest.chmod(0o644)
    config = data / "spaces.json"
    boxes = json.loads(config.read_text())
    if "documentation" in boxes or len(boxes) != 1:
        sys.exit("Expected just the private box before adding documentation.")
    boxes["documentation"] = {
        "name": "Documentation", "folder": str(target), "binding": {"prefix": "/docs"},
        "access": "read", "readOnly": True, "indexPage": "index", "revisions": "disabled",
    }
    info = config.stat()
    with tempfile.NamedTemporaryFile(dir=data, delete=False) as stream:
        stream.write((json.dumps(boxes, indent=2) + "\n").encode())
        stream.flush()
        if os.geteuid() == 0:
            os.fchown(stream.fileno(), info.st_uid, info.st_gid)
        os.fsync(stream.fileno())
    os.replace(stream.name, config)


def ready(port):
    for _ in range(60):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            conn.request("PROPFIND", "/dav/", headers={
                "Host": HOST, "X-Forwarded-Proto": "https", "Depth": "1"})
            res = conn.getresponse()
            return res.status == 401 and res.getheader("WWW-Authenticate", "").startswith("Basic ")
        except ConnectionRefusedError:
            time.sleep(0.25)
        finally:
            conn.close()
    return False


def install(binary, pages):
    if os.geteuid() != 0:
        sys.exit("Run --apply as root on the target server.")
    for item in (STATE, UNIT, LIB):
        if item.exists() or item.is_symlink():
            sys.exit(f"Existing path {item}. No changes made.")
    try:
        pwd.getpwnam(NAME)
    except KeyError:
        pass
    else:
        sys.exit(f"Existing account {NAME}. No changes made.")
    for command in ("git", "git-lfs", "systemctl", "useradd", "runuser", "install"):
        if not shutil.which(command):
            sys.exit(f"Missing {command}")
    if not Path("/run/systemd/system").exists():
        sys.exit("A running systemd host is required.")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", PORT))
    if not binary.is_file() or not os.access(binary, os.X_OK):
        sys.exit(f"Expected an executable Linux server at {binary}.")
    password = getpass.getpass("Choose the admin password for yhwhs.cloud: ")
    if not password or password != getpass.getpass("Confirm password: "):
        sys.exit("Expected matching, nonempty passwords.")
    data = STATE / "data"

    def run(*argv):
        subprocess.run(argv, check=True)

    run("useradd", "--system", "--user-group", "--home-dir", STATE,
        "--shell", "/usr/sbin/nologin", NAME)
    run("install", "-d", "-m", "700", "-o", NAME, "-g", NAME, STATE, data)
    run("install", "-d", "-m", "755", LIB)
    run("install", "-m", "755", binary, LIB / "silverbullet")
    run("install", "-m", "644", HERE / "enable-box-history.py", LIB)
    run("install", "-m", "644", TEMPLATES / "Caddyfile", LIB)
    initialize(data, LIB, PORT, password, ("runuser", "-u", NAME, "--"))
    if pages:
        publish_docs(data, LIB, pages)
    run("install", "-m", "644", TEMPLATES / UNIT.name, UNIT)
    run("systemctl", "daemon-reload")
    run("systemctl", "enable", "--now", UNIT.name)
    if not ready(PORT):
        sys.exit(f"Keep the proxy unchanged. Check journalctl -u {NAME}.")
    print("WebDAV is requesting authentication. Configure the yhwhs.cloud proxy and DNS.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, default=HERE.parent / "target/release/silverbullet")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--publish-docs", action="store_true",
                        help="serve only the bundled documentation at /docs/ as public read-only pages")
    args = parser.parse_args()
    print(f"New private box https://{HOST}/horeb/ and WebDAV https://{HOST}/dav/horeb/")
    print(f"Loopback 127.0.0.1:{PORT}, data under {STATE}, Git LFS enabled")
    pages = public_pages() if args.publish_docs else []
    if pages:
        print("Public https://yhwhs.cloud/docs/ pages:")
        for _, rel in pages:
            print("  " + str(rel))
    if args.apply:
        install(args.binary.resolve(), pages)
    else:
        print("Plan only. No changes made.")
