# Give a box its own server

The default server origin is `https://yhwhs.cloud`. Once the server is running, sign in at `https://yhwhs.cloud/.dashboard/` to see the hosted boxes. In **Settings → Sync**, choose the collection URL for your box. The installer creates `https://yhwhs.cloud/dav/horeb/`. You can keep writing locally while the server is offline.

Use this guide to create a **new** server. For an existing host, leave its Droplet and DNS records in place. Replace `yhwhs.cloud` with your own domain or a subdomain if you run a separate cloud.

## Preview a new host

Run from a YHWH Cloud checkout on a computer with Python 3.10+ and OpenSSH.

```sh
python3 scripts/provision-cloud.py yhwhs.cloud
```

The preview runs offline. It needs no account or API token. The installer targets a fresh DigitalOcean Ubuntu 24.04 x86-64 Droplet and either the apex or a subdomain in an existing Cloudflare zone. It leaves other servers and DNS records alone. The first box is named **Horeb**.

## Before applying

1. Use your existing Cloudflare zone. The domain `yhwhs.cloud` is already registered. Wait for the zone to become active and copy its zone ID. The installer leaves TXT, MX and CAA records alone. It refuses to replace A, AAAA, CNAME or other routing records. Choose a new subdomain if the apex already hosts a site.
2. Check [Droplet pricing](https://www.digitalocean.com/pricing/droplets) and pick a [region and size](https://docs.digitalocean.com/products/droplets/how-to/create/). The defaults are `nyc3` and `s-1vcpu-2gb`. Add an [SSH public key](https://docs.digitalocean.com/reference/api/reference/ssh-keys/) to DigitalOcean. Keep the private key on your machine and make it available to OpenSSH.
3. Build the server with `npm ci` and `make build-rs` on Linux x86-64 compatible with Ubuntu 24.04. From another machine, pass the resulting executable with `--binary /path/to/silverbullet`. Keep the matching `scripts/enable-box-history.py` with the installer.
4. Make a temporary DigitalOcean token with [Droplet create, its required scopes and SSH key read](https://docs.digitalocean.com/reference/api/scopes/droplet/create/). Restrict the Cloudflare token to **Zone Read** and **DNS Edit** for the chosen zone. Set `DIGITALOCEAN_ACCESS_TOKEN` and `CLOUDFLARE_API_TOKEN` in the local environment using your password manager. Keep both out of the box and source tree.

## Create the host

**Applying starts a billable server.** Replace the host and IDs. The script never purchases a domain. The password prompt creates the new YHWH Cloud **admin** account. Choose a strong, unique password.

```sh
python3 scripts/provision-cloud.py yhwhs.cloud \
  --zone-id "$ZONE_ID" --ssh-key-id "$SSH_KEY_ID" \
  --region nyc3 --size s-1vcpu-2gb --apply
```

Verify the SSH host key against the Droplet console before accepting it. The installer sends the admin password over SSH to the first-run wizard on loopback. Your provider tokens stay on your workstation. The service runs as `yhwh-cloud` and listens on `127.0.0.1:4545`. It uses the existing account server and [Git/LFS history](Box-history.md).

After the service answers WebDAV requests, the script creates a [DNS-only A record](https://developers.cloudflare.com/api/dns/records/methods/create/) and starts [Caddy](https://caddyserver.com/docs/automatic-https). The address is public. Keep ports 80 and 443 reachable for HTTPS and restrict SSH access to your administration network. Allow time for DNS and certificate issuance. Remove the temporary provider tokens afterward.

## Verify the first sync

Open `https://yhwhs.cloud/.dashboard/`, sign in, and confirm that **Horeb** is private. For daily use create a separate account with write access to that box. Use a fresh test directory on each device. Save one note on the phone with airplane mode on, reconnect, check it in the browser, and then check the desktop copy. Edit it on the desktop and verify the phone receives the change. Keep your original notes and backups until you have tested recovery too.

The installer creates a private login. To make selected pages public, copy the ones you intend to share into a separate directory and run `silverbullet publish PUBLIC_DIRECTORY -L 127.0.0.1 -p 4546` behind a separate HTTPS site. Keep the server data folder, private notes, settings and credentials out of that directory.

## Recovery

If an install stops, check both dashboards before retrying. A Droplet can still incur charges. Use the original arguments plus `--resume DROPLET_ID` to finish an interrupted install. The script checks the hostname and its setup marker, declines to overwrite conflicting DNS, and leaves an initialized password intact. It refuses to reinstall over a completed host.

Use `systemctl status yhwh-cloud caddy` and `journalctl -u yhwh-cloud -u caddy` on the host for diagnostics. Data lives in `/var/lib/yhwh-cloud/data`. Schedule independent backups of that directory, including Git and LFS objects, and test restoring them. Automatic Droplet backups are off by default. To retire the host, verify the backup, remove its DNS record and destroy the Droplet in the provider dashboards.
