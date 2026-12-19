#!/usr/bin/env python3
"""Initialize a NEW two-box server locally. Transfer only DATA to the host."""
from pathlib import Path
from argparse import ArgumentParser
import json
import os
import secrets
import subprocess
from urllib.parse import urlsplit

parser = ArgumentParser(description=__doc__)
parser.add_argument("binary", type=Path)
parser.add_argument("data", type=Path)
parser.add_argument("login", type=Path)
parser.add_argument("origin")
parser.add_argument("--user", default="owner")
args = parser.parse_args()
url = urlsplit(args.origin)
if (url.scheme != "https" or not url.hostname or url.username or url.password
    or url.path or url.query or url.fragment):
    parser.error("Use an HTTPS origin without a path")
if not args.user.isalnum() or args.data.exists() or args.login.exists():
    parser.error("Use a simple username and new paths for data and login")
os.umask(0o077)
password = secrets.token_urlsafe(28)
args.login.parent.mkdir(parents=True, exist_ok=True)
with args.login.open("x") as login:
    print(args.origin + "/home", args.user, password, sep="\n", file=login)
subprocess.run([args.binary.resolve(), "setup", args.data, "--admin", args.user + ":" + password],
               stdout=subprocess.DEVNULL, check=True)
spaces = {}
for key, name, access in [("main", "Horeb", "none"), ("docs", "Documentation", "read")]:
    folder = "spaces/" + key
    (args.data / folder).mkdir(parents=True,exist_ok=True)
    spaces[key] = dict(name=name, folder=folder, access=access, binding=dict(prefix="/"+key),
                       revisions="managed", members={args.user:dict(role="write")})
(args.data / "spaces.json").write_text(json.dumps(spaces, indent=2))
(args.data / "server.json").write_text(json.dumps(dict(primaryUrl=args.origin, runtimeApi=False)))
print("Private main and public read-only docs initialized. Owner login saved in", args.login)
