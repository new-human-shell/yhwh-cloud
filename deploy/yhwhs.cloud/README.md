# Run yhwhs.cloud alongside the existing installation

This setup adds an independent process and a new private box to the current Linux host. The original site, account database, service, port, content and DNS records stay in place. No migration is automatic. The new service starts with a separate admin login.

| Item | New installation |
| --- | --- |
| Service and Linux user | `yhwhs-cloud` |
| Listener | `127.0.0.1:4646` |
| Server files | `/usr/local/lib/yhwhs-cloud/` |
| Account data | `/var/lib/yhwhs-cloud/data/` |
| Private notes and Git LFS | `/var/lib/yhwhs-cloud/data/spaces/horeb/` |
| Browser | [Private Horeb box](https://yhwhs.cloud/horeb/) |
| WebDAV | `https://yhwhs.cloud/dav/horeb/` |
| Optional public docs | [Documentation](https://yhwhs.cloud/docs/) |

## Prepare the release

On a Linux build host with Node 24 and Rust, from the project root, build the binary and verify isolated test accounts.

```sh
npm ci
make build-rs
YHWH_TEST_LFS=1 YHWH_TEST_RCLONE=1 python3 scripts/test-webdav.py
python3 scripts/test-yhwhs-cloud.py
```

The optional extended tests require Git LFS and rclone. To skip the server-side headless Chrome runtime on a smaller host, run `npm run build` and `cargo build --locked --release --no-default-features -p silverbullet` in place of `make build-rs`. The browser editor still works.

Copy the Linux binary at `target/release/silverbullet`, this deployment directory and the three scripts below to the existing Droplet. Preserve their relative paths.

- `scripts/install-yhwhs-cloud.py`
- `scripts/provision-cloud.py` provides the local setup logic. The installer never invokes its provider operations.
- `scripts/enable-box-history.py`

## Create the private service

Use a compatible Linux host with systemd, Python 3.10+, Git, Git LFS and a filesystem supporting hard links. Keep port 4646 free. The installer refuses existing service paths and the existing account name. It has no update or reset mode.

To install just the private space, run the preview and then the installation over an interactive terminal on the host.

```sh
python3 scripts/install-yhwhs-cloud.py
sudo python3 scripts/install-yhwhs-cloud.py --apply
```

To include public documentation, use these commands instead. Inspect every page in the preview before applying.

```sh
python3 scripts/install-yhwhs-cloud.py --publish-docs
sudo python3 scripts/install-yhwhs-cloud.py --publish-docs --apply
```

The prompt sets the new `admin` password through the local setup wizard. It never goes in a command argument. The installer checks for a WebDAV authentication challenge before reporting readiness.

## Publish the hostname

Check the destination before changing DNS. Add the apex A record for `yhwhs.cloud` to the Droplet's public IPv4 address. Keep other hostnames and mail records intact. Only add an AAAA record if the host actually accepts IPv6 traffic. Use the existing TLS reverse proxy. Keep the private listener on loopback and the server's primary URL at `https://yhwhs.cloud`.

With Caddy, add the following top-level line to the existing Caddyfile after checking for a conflicting site block. It imports just the new site's configuration. Keep all existing site blocks.

```caddyfile
import /usr/local/lib/yhwhs-cloud/Caddyfile
```

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

With another proxy, add a separate HTTPS virtual host for `yhwhs.cloud` forwarding all paths to `127.0.0.1:4646`. Preserve the Host, set X-Forwarded-Proto to https, keep Authorization, WebDAV methods, conditional request headers and response ETags intact, and disable caching or response transformations. The default file size limit is 64 MiB. See [box history](../../docs/Box-history.md) before raising it.

## Check privacy and recovery

- Open `/horeb/` in a private browser window. The editor shell may load first. It must require login before loading notes. Requests without credentials for `/horeb/.fs` and `/dav/horeb/` must return HTTP 401.
- Sign in as `admin`. Create a note and confirm it appears over WebDAV. Verify the old site separately.
- With `--publish-docs`, only Markdown pages copied from `Documentation-box/` into `/usr/local/lib/yhwhs-cloud/Documentation-box/` are public at `/docs/`. They have a separate read-only box. The server serves owner-authored HTML in public pages, so only publish trusted material. Never point this folder into private notes. For updates, install reviewed Markdown files in this public directory as root and restart only `yhwhs-cloud`.
- Back up the complete data directory, including the hidden Git and LFS files. The Git LFS hook makes current media read-only and links its inode into the object store. All media updates must replace files atomically. See [box history](../../docs/Box-history.md) for recovery.

To roll back, remove only the new proxy block, validate and reload the proxy, and restore the prior DNS state for the new hostname. Run `sudo systemctl disable --now yhwhs-cloud`. Leave the new data directory in place for recovery.
