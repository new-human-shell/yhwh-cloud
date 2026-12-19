# Give a box a home

You can keep everything local. To use a server, start with a registered domain and a Linux server. One account can have several boxes. Give each box its own folder.

## Preview a new installation

Open **Settings → Sync → Plan a new server** and enter a hostname in a Cloudflare zone you own. From a YHWH Cloud source checkout, try the command with your own hostname.

```sh
python3 scripts/provision-cloud.py notes.example.org --json
```

The preview works offline. It shows the WebDAV addresses, the web sign-in and where your local login file would go. It creates no account, DNS record or server.

## Before you provision

Use a new hostname with no existing site. The installer can create a paid DigitalOcean Droplet and a Cloudflare DNS entry when you explicitly apply the plan. Register the domain separately. Read `docs/Provisioning.md` in the checkout for the build steps, permissions and recovery procedure. Run the command with `--help` for its options. Keep provider credentials out of your note folders.

For a server you already own, use `hosting/README.md` in the checkout. Keep a backup of the entire server data directory, including hidden Git history and Git LFS media.

[[index|YHWH Cloud]] · [[Sync]] · [[Publish]]
