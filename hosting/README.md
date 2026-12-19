# Host two boxes on a Droplet

Use a new Linux server with Docker Compose and an HTTPS hostname. In
Cloudflare, create a DNS-only A record for the host pointing to its public
IPv4 address. Allow inbound HTTP and HTTPS. Keep the application listener
on the private Compose network. Caddy handles HTTPS.

On your development machine, build the static Linux binary for your server
as in the repository Makefile. For x86-64, with the musl target and compiler
installed, run these commands from the checkout.

```sh
npm ci
npm run build
cargo build --release --locked -p silverbullet --target x86_64-unknown-linux-musl
cp target/x86_64-unknown-linux-musl/release/silverbullet silverbullet-amd64
docker build --target slim -t yhwh-cloud:local .
mkdir -p tmp
hosting/init.py ./silverbullet-amd64 tmp/initial ~/.local/share/yhwh-cloud/owner.login https://notes.example.org
```

Replace the example origin with yours. The login file belongs on your local
device. Move it to a password manager. Copy only the image, the contents of
`tmp/initial` as `data/`, `compose.yaml` and `Caddyfile` to a fresh, private
directory on the server. Run there as root.

```sh
chown -R 1000:1000 data
echo DOMAIN=notes.example.org > .env
docker compose config -q
docker compose up -d --wait
```

Open `/home` to sign in. Connect a private local box to `/dav/main/`.
**Everything in `/dav/docs/` is public** through `/docs/`. From Publish,
choose Set up and sign in to sync a separate Documentation folder. Write
`index.md` there. The root redirects readers to it. Restrict anonymous access
in the dashboard to stop publishing. Content already downloaded may remain
on other devices.

Keep backups of the entire data tree including Git and LFS. Never overwrite
media in place on this host. See [storage](../docs/Administration/Server/YHWH%20Cloud%20storage.md).
For upgrades change the image tag and run Compose again. Never run init
against existing data.
