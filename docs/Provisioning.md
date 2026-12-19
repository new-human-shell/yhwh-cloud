# Give a box its own server

Choose a hostname in a Cloudflare zone you control. You can use the zone
itself if it has no existing site. For an existing server, keep its Droplet
and DNS records and use [the hosting guide](../hosting/README.md).

## Preview without an account

Run from the YHWH Cloud checkout with Python 3.10 or later. Replace
`notes.example.org` with the new hostname.

```sh
python3 scripts/provision-cloud.py notes.example.org
```

The preview is offline. It reads no tokens, contacts no providers and writes
no files. Add `--json` to inspect the same plan in another program. The
installer never purchases a domain. The plan creates two **empty** boxes.

| Destination | Address | Who can read it |
| --- | --- | --- |
| Web sign-in | `https://notes.example.org/home` | Account holders |
| Sync · Horeb | `https://notes.example.org/dav/main/` | Members of the private box |
| Publish · Documentation | `https://notes.example.org/dav/docs/` | Anyone through `https://notes.example.org/docs/` |

**Every visible file in Documentation is public**, including attachments.
Leave that box empty until you are ready to share something.

## Prepare a new host

1. On a trusted Linux x86-64 workstation, install OpenSSH and Docker. Follow
   [the build steps](../hosting/README.md) through
   `docker build --target slim -t yhwh-cloud:local .`. Keep the matching
   `silverbullet-amd64` beside the Makefile, or pass `--binary PATH`. The
   installer runs the same `hosting/init.py` as the manual installation.
2. Check [Droplet pricing](https://www.digitalocean.com/pricing/droplets)
   and [available sizes and regions](https://docs.digitalocean.com/products/droplets/how-to/create/).
   The defaults are `nyc3`, `s-1vcpu-2gb` and Ubuntu 24.04. Register an
   [SSH public key](https://docs.digitalocean.com/reference/api/reference/ssh-keys/)
   and copy its numeric ID. Keep the private key available to OpenSSH.
3. Copy the active Cloudflare zone ID. The installer checks for existing
   [DNS records](https://developers.cloudflare.com/api/dns/records/methods/list/).
   It preserves TXT, MX, CAA and SPF records. Any existing A, AAAA, CNAME,
   delegation or other routing record stops a new installation.
4. Use temporary tokens from your password manager. Set
   `DIGITALOCEAN_ACCESS_TOKEN` with permission to read Droplets and SSH keys
   and [create a Droplet](https://docs.digitalocean.com/reference/api/scopes/droplet/create/).
   Set `CLOUDFLARE_API_TOKEN` with Zone Read and DNS Edit for the selected
   zone. Keep both out of the checkout and your boxes.

## Apply the plan

**This command starts a billable Droplet.** Replace the hostname, zone ID
and key ID. Verify the SSH host key against the Droplet console when prompted.

```sh
python3 scripts/provision-cloud.py notes.example.org \
  --zone-id "$ZONE_ID" --ssh-key-id "$SSH_KEY_ID" \
  --region nyc3 --size s-1vcpu-2gb --apply
```

The script uses [DigitalOcean’s Droplet API](https://docs.digitalocean.com/reference/api/reference/droplets/)
and the existing Compose and Caddy files in `hosting/`. It sends the Docker
image and the initial server configuration over SSH. After the service
passes its Git LFS and WebDAV checks, the script creates one
[DNS-only A record](https://developers.cloudflare.com/api/dns/records/methods/create/)
and starts Caddy. The Droplet's public IP is visible. Permit inbound HTTP
and HTTPS and limit SSH access to your administration network. Allow time
for DNS propagation and certificate issuance. Revoke temporary tokens.

The installer saves a generated `owner` login locally in
`$XDG_DATA_HOME/yhwh-cloud/hosts/HOST/owner.login`. The data home defaults
to `~/.local/share`. Move the login into your password manager. Keep the
local setup directory private. It includes the initial account database
and the server settings needed to resume an interrupted installation.

## Verify the first sync

Open the web sign-in and verify that only Documentation is public. Use
a fresh local folder and enter the private collection under **Settings →
Sync**. Write a note on the phone in airplane mode. Reconnect and check
the note in the browser and on the laptop. Change it on the laptop and
verify it on the phone. To publish, use **Settings → Publish → Set up**
with a separate folder and write `index.md` in Documentation.

## Recovery

If installation stops, check both dashboards before retrying. A created
Droplet continues billing. Resume with the original host and zone, and
the Droplet ID printed by the script.

```sh
python3 scripts/provision-cloud.py notes.example.org \
  --zone-id "$ZONE_ID" --resume "$DROPLET_ID" --apply
```

Resume checks the host and installation marker. It reuses initialized
server data and an existing unproxied A record only if the IP matches.
It refuses to reinstall a completed host. If no Droplet was created,
verify that in the dashboard before moving the unused local setup
directory aside and starting over.

On the server, run `docker compose ps` and `docker compose logs` from
`/opt/yhwh-cloud`. Schedule independent backups of the entire `data/`
directory including Git and LFS, preserving hard links. Test restoring
them. See [storage and history](Administration/Server/YHWH%20Cloud%20storage.md).
Automatic Droplet backups are off. To retire a host, verify your backups,
remove its DNS record and destroy the Droplet in the provider dashboards.

## Test the installer

```sh
python3 scripts/test-provision-cloud.py
```

The tests simulate both APIs and SSH. They check the order of operations,
conflicting names, interrupted installs and exactly which files enter the
upload. They do not provision a real server.
