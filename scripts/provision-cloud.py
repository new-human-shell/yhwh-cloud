#!/usr/bin/env python3
"""Plan a private YHWH Cloud host. Only --apply may create billable resources."""
import argparse
import getpass
import ipaddress
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import socket
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

HERE = Path(__file__).resolve().parent
DO = "https://api.digitalocean.com/v2"
CF = "https://api.cloudflare.com/client/v4"
IMAGE = "ubuntu-24-04-x64"
DATA = "/var/lib/yhwh-cloud/data"
BIN = "/usr/local/bin/yhwh-cloud-server"


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise RuntimeError("Unexpected redirect from provider")


def request(base, path, data=None):
    key = "DIGITALOCEAN_ACCESS_TOKEN" if base == DO else "CLOUDFLARE_API_TOKEN"
    req = Request(base + path, data=None if data is None else json.dumps(data).encode(),
                  headers={"Content-Type": "application/json", "Authorization": "Bearer " + os.environ[key]})
    try:
        with build_opener(NoRedirects()).open(req, timeout=45) as response:
            obj = json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f"{req.get_method()} {path} returned HTTP {exc.code}") from None
    if base == CF:
        if not obj.get("success"):
            raise RuntimeError(f"Cloudflare could not complete {path}")
        return obj["result"]
    return obj


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("host", nargs="?", default="yhwhs.cloud", help="zone apex or a subdomain (default yhwhs.cloud)")
    parser.add_argument("--zone-id", help="Cloudflare zone ID")
    parser.add_argument("--ssh-key-id", type=int, help="existing DigitalOcean SSH key ID")
    parser.add_argument("--region", default="nyc3")
    parser.add_argument("--size", default="s-1vcpu-2gb")
    parser.add_argument("--binary", type=Path, default=HERE.parent / "target/release/silverbullet",
                        help="Linux x86-64 server binary compatible with Ubuntu 24.04")
    parser.add_argument("--resume", type=int, metavar="DROPLET_ID", help="resume an interrupted install")
    parser.add_argument("--apply", action="store_true", help="create the Droplet and DNS record, billable")
    args = parser.parse_args(argv)
    args.host = args.host.lower().rstrip(".")
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if len(args.host) > 253 or "." not in args.host or args.host.split(".")[-1].isdigit() or not all(
            re.fullmatch(label, part) for part in [*args.host.split("."), args.region, args.size]):
        parser.error("Use an ASCII hostname such as notes.example.org and valid region and size slugs")
    if args.zone_id and not re.fullmatch(r"[a-fA-F0-9]{32}", args.zone_id):
        parser.error("Expected a Cloudflare zone ID")
    if args.resume is not None and args.resume <= 0:
        parser.error("Invalid Droplet ID")
    if args.apply and (not args.zone_id or (not args.resume and (args.ssh_key_id or 0) <= 0)):
        parser.error("--apply requires --zone-id and either --ssh-key-id or --resume")
    return args


def lookup(host):
    for page in range(1, 501):
        response = request(DO, f"/droplets?per_page=200&page={page}")
        for droplet in response["droplets"]:
            if droplet["name"].lower() == host:
                raise RuntimeError(f"Droplet {droplet['id']} already uses {host}. Check it before resuming.")
        if not response.get("links", {}).get("pages", {}).get("next"):
            return
    raise RuntimeError("Could not check all existing Droplets")


def create(args):
    lookup(args.host)
    print(f"Creating one billable {args.size} Droplet in {args.region}", flush=True)
    data = {"name": args.host, "image": IMAGE, "size": args.size, "region": args.region,
            "ssh_keys": [args.ssh_key_id], "backups": False, "ipv6": False,
            "user_data": "#!/bin/sh\nset -eu\nprintf '%s\\n' '" + args.host + "' > /etc/yhwh-provision-host\n"}
    droplet_id = request(DO, "/droplets", data)["droplet"]["id"]
    print(f"Droplet {droplet_id} created. If interrupted, rerun with --resume {droplet_id}.", flush=True)
    return droplet_id


def address(host, droplet_id):
    for _ in range(90):
        droplet = request(DO, f"/droplets/{droplet_id}")["droplet"]
        if droplet["name"] != host:
            raise RuntimeError("Droplet name does not match this host")
        if droplet["status"] == "active":
            for network in droplet["networks"]["v4"]:
                if network["type"] == "public":
                    return str(ipaddress.IPv4Address(network["ip_address"]))
        time.sleep(3)
    raise RuntimeError("Droplet did not report a public IPv4 address")


# Password is supplied on SSH stdin to the loopback-only wizard. Never put it
# in a command argument, cloud-init user data, the DNS request or a unit file.
SETUP = r"""
import http.client, json, os, pathlib, subprocess, sys, time
os.umask(0o077)
data = pathlib.Path(sys.argv[1])
binary = sys.argv[2]
port = int(sys.argv[3]) if len(sys.argv) > 3 else 4545
if any(data.iterdir()):
    sys.exit("Refusing to initialize a nonempty data folder")
payload = sys.stdin.buffer.read()
proc = subprocess.Popen([binary, str(data), "-L", "127.0.0.1", "-p", str(port)],
                        env={**os.environ, "SB_UPDATE_CHECK": "0"}, stdout=subprocess.DEVNULL)
try:
    for _ in range(150):
        if proc.poll() is not None:
            sys.exit("Setup process failed")
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        try:
            conn.connect()
            break
        except ConnectionRefusedError:
            time.sleep(0.2)
    else:
        sys.exit("Setup timed out")
    conn.request("POST", "/.setup/api/complete", payload, {"Content-Type":"application/json"})
    resp = conn.getresponse()
    if resp.status != 200 or json.load(resp).get("status") != "ok":
        sys.exit("Account setup failed")
finally:
    proc.terminate()
    proc.wait(timeout=15)
"""


def setup_request(host, password):
    return json.dumps({"primaryUrl": "https://" + host, "adminUsername": "admin", "adminPassword": password,
                       "space": {"name": "Horeb", "prefix": "/horeb", "folder": "spaces/horeb",
                                 "starter": {"type": "none"}, "revisions": "managed"}}).encode()


def service():
    return f"""[Unit]
Description=YHWH Cloud
After=network.target
[Service]
User=yhwh-cloud
Group=yhwh-cloud
WorkingDirectory=/var/lib/yhwh-cloud
Environment=YHWH_WEBDAV=1
Environment=SB_UPDATE_CHECK=0
ExecStartPre=/usr/bin/test -s {DATA}/users.json
ExecStartPre=/usr/bin/test -s {DATA}/spaces.json
ExecStart={BIN} {DATA} -L 127.0.0.1 -p 4545
Restart=on-failure
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/yhwh-cloud
[Install]
WantedBy=multi-user.target
"""


def install(args, ip, password):
    for _ in range(60):
        try:
            with socket.create_connection((ip, 22), timeout=3):
                break
        except OSError:
            time.sleep(3)
    else:
        raise RuntimeError("SSH is not ready yet")
    # Use the user's OpenSSH host key verification, key agent and prompts.
    def ssh(command, payload=None, capture=False):
        stream = {"stdin": payload} if hasattr(payload, "read") else {"input": payload}
        env = {k: v for k, v in os.environ.items() if k not in ("DIGITALOCEAN_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN")}
        return subprocess.run(["ssh", "-T", "-o", "ConnectTimeout=20", "-o", "ForwardAgent=no",
                               f"root@{ip}", "set -eu\n" + command], check=True, env=env,
                              stdout=subprocess.PIPE if capture else None, **stream).stdout

    state = ssh(f"""cloud-init status --wait >/dev/null
test "$(cat /etc/yhwh-provision-host)" = "{args.host}"
test ! -e /etc/yhwh-provision-complete
if [ -s {DATA}/users.json ]; then echo configured; else echo new; fi""", capture=True)
    if state.strip() == b"new":
        ssh(f"""export DEBIAN_FRONTEND=noninteractive
systemctl mask caddy.service
apt-get update -q
apt-get install -qy caddy git git-lfs python3 curl
id yhwh-cloud >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/yhwh-cloud --shell /usr/sbin/nologin yhwh-cloud
install -d -m 700 -o yhwh-cloud -g yhwh-cloud /var/lib/yhwh-cloud {DATA}""")
        with args.binary.open("rb") as stream:
            ssh(f"cat > {BIN}.new\nchmod 755 {BIN}.new\nmv {BIN}.new {BIN}", stream)
        ssh("cat > /usr/local/bin/yhwh-box-history\nchmod 755 /usr/local/bin/yhwh-box-history",
            (HERE / "enable-box-history.py").read_bytes())
        ssh(f"cd /var/lib/yhwh-cloud\nrunuser -u yhwh-cloud -- python3 -c {shlex.quote(SETUP)} {DATA} {BIN} 4545",
            setup_request(args.host, password))
    elif state.strip() != b"configured" or not args.resume:
        raise RuntimeError("This machine has already been configured")
    # Stop a retry from mutating a running installation.
    if ssh("if systemctl is-active --quiet yhwh-cloud; then echo running; fi", capture=True).strip() != b"running":
        ssh(f"""cd /var/lib/yhwh-cloud
test -s {DATA}/users.json
space=$(python3 -c 'import json; s=json.load(open("{DATA}/spaces.json")); assert len(s)==1; print(next(iter(s)))')
runuser -u yhwh-cloud -- python3 /usr/local/bin/yhwh-box-history {DATA} "$space" --apply""")
        ssh("cat > /etc/systemd/system/yhwh-cloud.service\nsystemctl daemon-reload\n"
            "systemctl enable --now yhwh-cloud", service().encode())
    ssh(f"""for n in $(seq 1 30); do
  if curl -fsS -X OPTIONS -H 'Host: {args.host}' -H 'X-Forwarded-Proto: https' -o /dev/null http://127.0.0.1:4545/dav/; then exit 0; fi
  sleep 1
done
exit 1""")
    return ssh


def routing_records(endpoint, host):
    query = endpoint + "?" + urlencode({"name": host, "per_page": 100})
    records = request(CF, query)
    if len(records) >= 100:
        raise RuntimeError("Too many DNS records at this name to verify safely")
    # An apex can already handle mail and domain verification. Preserve
    # those records and refuse to replace existing routing or delegation.
    return [r for r in records if r["type"] not in {"TXT", "MX", "CAA", "SPF"}]


def apply(args):
    for key in ("DIGITALOCEAN_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN"):
        if not os.getenv(key):
            raise RuntimeError(f"Set {key} locally")
    if not shutil.which("ssh"):
        raise RuntimeError("Install OpenSSH first")
    with args.binary.open("rb") as binary:
        header = binary.read(20)
        if len(header) < 20 or header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\x3e\x00":
            raise RuntimeError("Build the Linux x86-64 server binary first")
    if not (HERE / "enable-box-history.py").is_file():
        raise RuntimeError("Missing enable-box-history.py")
    zone = "/zones/" + args.zone_id
    details = request(CF, zone)
    apex = details["name"].lower().rstrip(".")
    if details["status"] != "active" or not (args.host == apex or args.host.endswith("." + apex)):
        raise RuntimeError("Choose the apex or a subdomain of an active Cloudflare zone")
    endpoint = zone + "/dns_records"
    old = routing_records(endpoint, args.host)
    if old and not args.resume:
        raise RuntimeError("That DNS name is already in use")
    password = getpass.getpass("New YHWH Cloud admin password (ignored if already initialized): ")
    if not password or password != getpass.getpass("Confirm admin password: "):
        raise RuntimeError("Choose a nonempty password and enter it twice")
    droplet_id = args.resume or create(args)
    ip = address(args.host, droplet_id)
    print(f"Connecting to {ip}. Verify the SSH host key against the Droplet console.", flush=True)
    ssh = install(args, ip, password)
    records = routing_records(endpoint, args.host)
    if not records:
        result = request(CF, endpoint, {"type": "A", "name": args.host, "content": ip,
                                        "ttl": 300, "proxied": False})
        print(f"Created DNS record {result['id']}", flush=True)
    elif not (args.resume and len(records) == 1 and records[0]["type"] == "A"
              and records[0]["content"] == ip and not records[0]["proxied"]):
        raise RuntimeError("DNS name already occupied. No record overwritten.")
    ssh("cat > /etc/caddy/Caddyfile\nsystemctl unmask caddy.service\n"
        "systemctl enable caddy.service\nsystemctl restart caddy.service\ntouch /etc/yhwh-provision-complete",
        (args.host + " {\n    reverse_proxy 127.0.0.1:4545\n}\n").encode())
    print(f"Sign in as admin at https://{args.host}/.dashboard/ once DNS and HTTPS are ready.")
    print(f"Sync the first box via https://{args.host}/dav/horeb/")


def main(argv):
    args = arguments(argv)
    task = f"Resume Droplet {args.resume}" if args.resume else f"Create one billable {args.size} Droplet in {args.region}"
    print(f"{task} for {args.host} ({IMAGE}).")
    print(f"Install {args.binary}, private Horeb box, Git/LFS, WebDAV and HTTPS.")
    print(f"Add a DNS-only Cloudflare A record for {args.host}. No domain purchase.")
    if not args.apply:
        print("Plan only. No credentials needed and no network requests made.")
        return
    try:
        apply(args)
    except (OSError, ValueError, RuntimeError, KeyError, URLError, subprocess.CalledProcessError, KeyboardInterrupt) as exc:
        print(f"Stopped. {exc}", file=sys.stderr)
        sys.exit("Check the provider dashboards before retrying. A created Droplet remains billable.")


if __name__ == "__main__":
    main(sys.argv[1:])
