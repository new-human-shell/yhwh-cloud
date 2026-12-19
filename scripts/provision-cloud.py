#!/usr/bin/env python3
"""Plan a private YHWH Cloud host. Only --apply may create billable resources."""

import argparse
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

HERE = Path(__file__).resolve().parent
DO = "https://api.digitalocean.com/v2"
CF = "https://api.cloudflare.com/client/v4"
IMAGE = "ubuntu-24-04-x64"
HOSTING = HERE.parent / "hosting"
REMOTE = "/opt/yhwh-cloud"
IMAGE_TAG = "yhwh-cloud:local"
DO_TOKEN = "DIGITALOCEAN_ACCESS_TOKEN"
CF_TOKEN = "CLOUDFLARE_API_TOKEN"


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise RuntimeError("Unexpected redirect from provider")


def request(base, path, data=None):
    key = DO_TOKEN if base == DO else CF_TOKEN
    req = Request(
        base + path,
        data=None if data is None else json.dumps(data).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + os.environ[key],
        },
    )
    try:
        with build_opener(NoRedirects()).open(req, timeout=45) as response:
            obj = json.load(response)
    except HTTPError as exc:
        raise RuntimeError(
            f"{req.get_method()} {path} returned HTTP {exc.code}"
        ) from None
    if base == CF:
        if not obj.get("success"):
            raise RuntimeError(f"Cloudflare could not complete {path}")
        return obj["result"]
    return obj


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("host", help="zone apex or a subdomain, e.g. notes.example.org")
    parser.add_argument("--zone-id", help="Cloudflare zone ID")
    parser.add_argument(
        "--ssh-key-id", type=int, help="existing DigitalOcean SSH key ID"
    )
    parser.add_argument("--region", default="nyc3")
    parser.add_argument("--size", default="s-1vcpu-2gb")
    parser.add_argument(
        "--binary",
        type=Path,
        default=HERE.parent / "silverbullet-amd64",
        help="same Linux x86-64 server binary used to build yhwh-cloud:local",
    )
    parser.add_argument(
        "--resume", type=int, metavar="DROPLET_ID", help="resume an interrupted install"
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--json", action="store_true", help="print the offline plan as JSON"
    )
    mode.add_argument(
        "--apply",
        action="store_true",
        help="create the Droplet and DNS record, billable",
    )
    args = parser.parse_args(argv)
    args.host = args.host.lower().rstrip(".")
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if (
        len(args.host) > 253
        or "." not in args.host
        or args.host.split(".")[-1].isdigit()
        or not all(
            re.fullmatch(label, part)
            for part in [*args.host.split("."), args.region, args.size]
        )
    ):
        parser.error(
            "Use an ASCII hostname such as notes.example.org and valid region and size slugs"
        )
    if args.zone_id and not re.fullmatch(r"[a-fA-F0-9]{32}", args.zone_id):
        parser.error("Expected a Cloudflare zone ID")
    if args.resume is not None and args.resume <= 0:
        parser.error("Invalid Droplet ID")
    if args.apply and (
        not args.zone_id or (not args.resume and (args.ssh_key_id or 0) <= 0)
    ):
        parser.error("--apply requires --zone-id and either --ssh-key-id or --resume")
    if args.ssh_key_id is not None and args.ssh_key_id <= 0:
        parser.error("Invalid SSH key ID")
    data_home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    if not data_home.is_absolute():
        data_home = Path.home() / ".local/share"
    args.local = data_home / "yhwh-cloud/hosts" / args.host
    return args


def lookup(host):
    for page in range(1, 501):
        response = request(DO, f"/droplets?per_page=200&page={page}")
        for droplet in response["droplets"]:
            if droplet["name"].lower() == host:
                raise RuntimeError(
                    f"Droplet {droplet['id']} already uses {host}. Check it before resuming."
                )
        if not response.get("links", {}).get("pages", {}).get("next"):
            return
    raise RuntimeError("Could not check all existing Droplets")


def create(args):
    print(f"Creating one billable {args.size} Droplet in {args.region}", flush=True)
    data = {
        "name": args.host,
        "image": IMAGE,
        "size": args.size,
        "region": args.region,
        "ssh_keys": [args.ssh_key_id],
        "backups": False,
        "ipv6": False,
        "user_data": "#!/bin/sh\nset -eu\nprintf '%s\\n' '"
        + args.host
        + "' > /etc/yhwh-provision-host\n",
    }
    droplet_id = request(DO, "/droplets", data)["droplet"]["id"]
    print(
        f"Droplet {droplet_id} created. If interrupted, rerun with --resume {droplet_id}.",
        flush=True,
    )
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


def routing_records(endpoint, host):
    query = endpoint + "?" + urlencode({"name": host, "per_page": 100})
    records = request(CF, query)
    if len(records) >= 100:
        raise RuntimeError("Too many DNS records at this name to verify safely")
    # An apex can already handle mail and domain verification. Preserve
    # those records and refuse to replace existing routing or delegation.
    return [r for r in records if r["type"] not in {"TXT", "MX", "CAA", "SPF"}]


def plan(args):
    origin = "https://" + args.host
    return {
        "host": args.host,
        "droplet": {
            "resume": args.resume,
            "region": args.region,
            "size": args.size,
            "image": IMAGE,
            "billable": True,
        },
        "dns": {"type": "A", "name": args.host, "proxied": False, "ttl": 300},
        "domainPurchase": False,
        "image": IMAGE_TAG,
        "loginFile": str(args.local / "owner.login"),
        "web": origin + "/home",
        "sync": origin + "/dav/main/",
        "publish": origin + "/dav/docs/",
        "public": origin + "/docs/",
    }


# Keep provider tokens out of every child process, including SSH and Docker.
def run(command, **options):
    env = {k: v for k, v in os.environ.items() if k not in (DO_TOKEN, CF_TOKEN)}
    return subprocess.run(command, check=True, env=env, **options)


def preflight(args):
    for key in (DO_TOKEN, CF_TOKEN):
        if not os.getenv(key):
            raise RuntimeError(f"Set {key} locally")
    for tool in ("ssh", "docker"):
        if not shutil.which(tool):
            raise RuntimeError(f"Install {tool} first")
    if args.resume:
        return
    if args.local.exists():
        raise RuntimeError(
            f"Found a previous setup in {args.local}. Check it before resuming."
        )
    with args.binary.open("rb") as binary:
        header = binary.read(20)
        if header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\x3e\x00":
            raise RuntimeError("Build the Linux x86-64 server binary first")
    image = run(
        [
            "docker",
            "image",
            "inspect",
            "--format",
            "{{.Os}}/{{.Architecture}}",
            IMAGE_TAG,
        ],
        stdout=subprocess.PIPE,
    )
    if image.stdout.strip() != b"linux/amd64":
        raise RuntimeError(f"Build {IMAGE_TAG} for linux/amd64")
    for filename in ("compose.yaml", "Caddyfile", "init.py"):
        if not (HOSTING / filename).is_file():
            raise RuntimeError(f"Missing hosting/{filename}")


def verify_dns(args, endpoint, ip=None):
    records = routing_records(endpoint, args.host)
    if not records:
        return False
    if (
        args.resume
        and len(records) == 1
        and records[0]["type"] == "A"
        and records[0]["content"] == ip
        and not records[0]["proxied"]
    ):
        return True
    raise RuntimeError("That DNS name is already in use. No record overwritten.")


def prepare(args):
    # Use exactly the same initializer as a hand-built installation. Keep the
    # empty server and local login separate so an interrupted upload can resume.
    args.local.mkdir(mode=0o700, parents=True)
    run(
        [
            sys.executable,
            str(HOSTING / "init.py"),
            str(args.binary),
            str(args.local / "data"),
            str(args.local / "owner.login"),
            "https://" + args.host,
        ]
    )


def bundle(args, stream):
    # The login and any unexpected files at either end must stay out of the archive.
    data = args.local / "data"
    if (
        json.loads((data / "server.json").read_text())["primaryUrl"]
        != "https://" + args.host
    ):
        raise RuntimeError("Prepared host does not match")
    with tarfile.open(fileobj=stream, mode="w") as archive:
        for name in ("Caddyfile", "compose.yaml"):
            archive.add(HOSTING / name, arcname=name, recursive=False)
        for name in ("server.json", "users.json", "spaces.json"):
            path = data / name
            if not path.is_file() or path.is_symlink():
                raise RuntimeError("Missing or invalid prepared configuration")
            archive.add(path, arcname="data/" + name, recursive=False)
    stream.seek(0)


def connect(ip):
    for _ in range(60):
        try:
            with socket.create_connection((ip, 22), timeout=3):
                break
        except OSError:
            time.sleep(3)
    else:
        raise RuntimeError("SSH is not ready yet")

    def ssh(command, stream=None):
        return run(
            [
                "ssh",
                "-T",
                "-o",
                "ConnectTimeout=20",
                "-o",
                "ForwardAgent=no",
                f"root@{ip}",
                "set -eu\n" + command,
            ],
            stdin=stream or subprocess.DEVNULL,
            stdout=subprocess.PIPE,
        ).stdout.strip()

    return ssh


def install(args, ip):
    print(
        f"Connecting to {ip}. Verify the SSH host key against the Droplet console.",
        flush=True,
    )
    ssh = connect(ip)
    state = ssh(f"""cloud-init status --wait >/dev/null
test "$(cat /etc/yhwh-provision-host)" = "{args.host}"
test ! -e /etc/yhwh-provision-complete
if [ -e {REMOTE} ]; then
    test "$(cat {REMOTE}/.env)" = "DOMAIN={args.host}"
    test -s {REMOTE}/data/users.json
    echo installed
else
    echo new
fi""")
    if state == b"new":
        # Transfer the image and the three initial config files separately.
        # Publish a complete directory by rename. Never replace live data.
        with tempfile.TemporaryFile() as setup, tempfile.TemporaryFile() as image:
            bundle(args, setup)
            run(["docker", "image", "save", IMAGE_TAG], stdout=image)
            image.seek(0)
            ssh("""export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy docker.io docker-compose-v2
systemctl enable --now docker""")
            ssh("docker image load", image)
            ssh(
                f"""umask 077
stage=$(mktemp -d /opt/.yhwh-cloud.XXXXXXXX)
cd "$stage"
tar xf -
mkdir -p data/spaces/main data/spaces/docs
chown -R 1000:1000 data
printf 'DOMAIN=%s\\n' '{args.host}' > .env
docker compose config -q
test ! -e {REMOTE}
mv -T "$stage" {REMOTE}""",
                setup,
            )
    elif state != b"installed" or not args.resume:
        raise RuntimeError("Refusing to replace existing server data")
    ssh(f"""cd {REMOTE}
docker compose pull gateway
docker compose up -d --wait boxes
docker compose exec -T boxes sh -ec '
  command -v git-lfs
  test -s /data/spaces/main/.git/info/attributes
  test -s /data/spaces/docs/.git/info/attributes
  curl -fsS -X OPTIONS -H "Host: {args.host}" -H "X-Forwarded-Proto: https" -o /dev/null http://127.0.0.1:3000/dav/
'""")
    return ssh


def apply(args):
    if not args.apply:
        raise RuntimeError("Use --apply to provision a host")
    preflight(args)
    zone = "/zones/" + args.zone_id
    details = request(CF, zone)
    apex = details["name"].lower().rstrip(".")
    if details["status"] != "active" or not (
        args.host == apex or args.host.endswith("." + apex)
    ):
        raise RuntimeError(
            "Choose the apex or a subdomain of an active Cloudflare zone"
        )
    endpoint = zone + "/dns_records"
    if args.resume:
        ip = address(args.host, args.resume)
        verify_dns(args, endpoint, ip)
    else:
        verify_dns(args, endpoint)
        lookup(args.host)
        request(DO, f"/account/keys/{args.ssh_key_id}")
        prepare(args)
        ip = address(args.host, create(args))
    ssh = install(args, ip)
    if not verify_dns(args, endpoint, ip):
        result = request(CF, endpoint, {**plan(args)["dns"], "content": ip})
        print(f"Created DNS record {result['id']}", flush=True)
    ssh(f"""cd {REMOTE}
docker compose up -d --wait
touch /etc/yhwh-provision-complete""")
    print(
        f"Once DNS and HTTPS are ready, use {plan(args)['web']} and the local owner.login file."
    )


def main(argv):
    args = arguments(argv)
    preview = plan(args)
    if args.json:
        print(json.dumps(preview, indent=2))
        return
    if not args.apply:
        print("Plan only. No credentials needed and no network requests made.")
    task = (
        f"Resume Droplet {args.resume}"
        if args.resume
        else f"Create one billable {args.size} Droplet in {args.region}"
    )
    print(f"{task} for {args.host} ({IMAGE}).")
    print(f"Install {IMAGE_TAG}, Git LFS, WebDAV and HTTPS.")
    print(f"Web sign-in at {preview['web']} with the login in {preview['loginFile']}")
    print(f"Private sync at {preview['sync']}")
    print(
        f"Publishing at {preview['publish']} makes every visible file public at {preview['public']}"
    )
    print(f"Use a DNS-only Cloudflare A record for {args.host}. No domain purchase.")
    if not args.apply:
        return
    try:
        apply(args)
    except (
        OSError,
        ValueError,
        RuntimeError,
        KeyError,
        URLError,
        subprocess.CalledProcessError,
        KeyboardInterrupt,
    ) as exc:
        print(f"Stopped. {exc}", file=sys.stderr)
        sys.exit(
            "Check the provider dashboards before retrying. A created Droplet remains billable."
        )


if __name__ == "__main__":
    main(sys.argv[1:])
