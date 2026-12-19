#!/usr/bin/env python3
"""Exercise the preview and deployment decisions without connecting to a provider."""

import importlib.util
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location(
    "provision", Path(__file__).with_name("provision-cloud.py")
)
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
host = "notes.example.org"
zone = "1" * 32
record = f"/zones/{zone}/dns_records"
ip = "192.0.2.4"


class Provision(unittest.TestCase):
    def setUp(self):
        # Every test fails closed if a code path surprisingly tries a network operation.
        for obj, attr in [(p, "build_opener"), (p.socket, "create_connection")]:
            blocked = patch.object(
                obj, attr, side_effect=AssertionError("network request in preview")
            )
            blocked.start()
            self.addCleanup(blocked.stop)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.tmp = Path(directory.name)
        environment = patch.dict(
            os.environ,
            XDG_DATA_HOME=directory.name,
            DIGITALOCEAN_ACCESS_TOKEN="do-test",
            CLOUDFLARE_API_TOKEN="cf-test",
        )
        environment.start()
        self.addCleanup(environment.stop)

    def test_plan_is_offline(self):
        with patch.object(p, "apply") as apply, patch.object(p, "run") as run:
            with redirect_stdout(io.StringIO()) as output:
                p.main([host])
            self.assertIn("Plan only", output.getvalue())
            with redirect_stdout(io.StringIO()) as output:
                p.main([host.upper() + ".", "--json"])
            apply.assert_not_called()
            run.assert_not_called()
        preview = json.loads(output.getvalue())
        self.assertIn("billable", preview["droplet"])
        self.assertEqual(preview["sync"], "https://notes.example.org/dav/main/")
        self.assertEqual(preview["publish"], "https://notes.example.org/dav/docs/")
        self.assertEqual(preview["public"], "https://notes.example.org/docs/")
        self.assertFalse(preview["domainPurchase"])
        self.assertNotIn("do-test", output.getvalue())
        self.assertNotIn("cf-test", output.getvalue())
        self.assertEqual(list(self.tmp.iterdir()), [])
        with self.assertRaisesRegex(RuntimeError, "--apply"):
            p.apply(p.arguments([host]))

    def test_missing_inputs_and_bad_hosts(self):
        with redirect_stderr(io.StringIO()):
            for argv in [
                [],
                [host, "--apply"],
                [host, "--zone-id", "bogus"],
                ["a.b.org; echo bad"],
                [host, "--app", "--zone-id", zone, "--ssh-key-id", "3"],
                [host, "--apply", "--json", "--zone-id", zone, "--ssh-key-id", "3"],
                [host, "--resume", "0"],
                ["abc"],
                ["abc.example.org/xyz"],
                ["bad.-host.example.org"],
            ]:
                with self.subTest(argv=argv), self.assertRaises(SystemExit):
                    p.arguments(argv)

    def test_child_processes_get_no_tokens(self):
        with patch.object(p.subprocess, "run") as child:
            p.run(["ssh", "-V"])
        sent = child.call_args.kwargs["env"]
        self.assertNotIn(p.DO_TOKEN, sent)
        self.assertNotIn(p.CF_TOKEN, sent)

    def test_image_and_configuration_transfer_are_separate(self):
        args = p.arguments([host])
        data = args.local / "data"
        data.mkdir(parents=True)
        (args.local / "owner.login").write_text("local only")
        (data / "users.json").write_text("{}")
        (data / "spaces.json").write_text("{}")
        (data / "server.json").write_text(json.dumps({"primaryUrl": "https://" + host}))
        (data / "Private.md").write_text("also local only")
        commands = []

        def ssh(command, stream=None):
            subprocess.run(["sh", "-n"], input=command.encode(), check=True)
            commands.append(command)
            if "cloud-init status" in command:
                self.assertIn("yhwh-provision-complete", command)
                return b"new"
            if "tar xf -" in command:
                with tarfile.open(fileobj=stream) as archive:
                    self.assertEqual(
                        set(archive.getnames()),
                        {
                            "Caddyfile",
                            "compose.yaml",
                            "data/users.json",
                            "data/server.json",
                            "data/spaces.json",
                        },
                    )
                    config = archive.extractfile("compose.yaml").read().decode()
                    self.assertIn("YHWH_IMMUTABLE_MEDIA", config)
                    self.assertIn("YHWH_WEBDAV", config)

        with (
            patch.object(p, "connect", return_value=ssh),
            patch.object(p, "run") as save,
            redirect_stdout(io.StringIO()),
        ):
            p.install(args, ip)
            save.assert_called_once()
        self.assertIn("docker image load", commands)
        self.assertIn("docker compose up -d --wait boxes", commands[-1])
        self.assertIn("git-lfs", commands[-1])
        self.assertIn("/dav/", commands[-1])
        self.assertNotIn("owner.login", repr(commands))

    def test_resume_preserves_initialized_data(self):
        args = p.arguments([host, "--resume", "8"])
        ssh = Mock(return_value=b"installed")
        with (
            patch.object(p, "connect", return_value=ssh),
            patch.object(p, "run") as run,
            redirect_stdout(io.StringIO()),
        ):
            p.install(args, ip)
            run.assert_not_called()
            with self.assertRaisesRegex(RuntimeError, "existing server"):
                p.install(p.arguments([host]), ip)
        self.assertNotIn("tar xf", repr(ssh.call_args_list))

    def simulate(
        self,
        records=(),
        resume=False,
        target=host,
        fail_install=False,
        duplicate=False,
        race=False,
    ):
        self.events = []

        def api(base, path, data=None):
            self.events.append((base, path, data))
            if base == p.CF:
                if path == "/zones/" + zone:
                    return {"name": "example.org", "status": "active"}
                if path.startswith(record + "?name="):
                    self.assertIn("name=" + target, path)
                    if race and "installed" in self.events:
                        return [{"type": "AAAA"}]
                    return records
                self.assertEqual(path, record)
                return {"id": "abc"}
            if path.startswith("/droplets?"):
                return {"droplets": [{"name": target, "id": 5}] if duplicate else []}
            if path == "/account/keys/9":
                return {"ssh_key": {"id": 9}}
            if path == "/droplets":
                return {"droplet": {"id": 8}}
            self.assertEqual(path, "/droplets/8")
            return {
                "droplet": {
                    "id": 8,
                    "name": target,
                    "status": "active",
                    "networks": {"v4": [{"type": "public", "ip_address": ip}]},
                }
            }

        def install(args, address):
            self.assertEqual(address, ip)
            self.events.append("installed")
            if fail_install:
                raise RuntimeError("failed bootstrap")

            def ssh(command):
                subprocess.run(["sh", "-n"], input=command.encode(), check=True)
                self.assertIn("docker compose up -d --wait", command)
                self.events.append("published")

            return ssh

        fake_binary = self.tmp / "server"
        fake_binary.write_bytes(b"\x7fELF\x02\x01" + bytes(12) + b"\x3e\x00")
        argv = [
            target,
            "--apply",
            "--zone-id",
            zone,
            "--ssh-key-id",
            "9",
            "--binary",
            str(fake_binary),
        ]
        if resume:
            argv.extend(["--resume", "8"])
        with (
            patch.object(p, "request", api),
            patch.object(p, "install", install),
            patch.object(p, "run", return_value=Mock(stdout=b"linux/amd64")),
            patch.object(p.shutil, "which", return_value="stub"),
            redirect_stdout(io.StringIO()),
        ):
            p.apply(p.arguments(argv))

    def test_create_then_install_then_dns(self):
        self.simulate()
        self.assertEqual(
            self.events[-2],
            (
                p.CF,
                record,
                {
                    "type": "A",
                    "name": host,
                    "content": ip,
                    "ttl": 300,
                    "proxied": False,
                },
            ),
        )
        self.assertEqual(self.events[-4], "installed")
        self.assertEqual(self.events[-1], "published")
        self.assertEqual(self.events[4][2]["ssh_keys"], [9])
        self.assertNotIn("do-test", repr(self.events))
        self.assertNotIn("cf-test", repr(self.events))

    def test_zone_apex_preserves_unrelated_records(self):
        self.simulate(target="example.org", records=[{"type": "TXT"}, {"type": "MX"}])
        self.assertEqual(self.events[-2][2]["name"], "example.org")
        with self.assertRaisesRegex(RuntimeError, "active Cloudflare zone"):
            self.simulate(target="notexample.org")

    def test_conflicts_stop_before_charging(self):
        for kind in ("A", "AAAA", "CNAME", "HTTPS", "NS"):
            with (
                self.subTest(kind=kind),
                self.assertRaisesRegex(RuntimeError, "already in use"),
            ):
                self.simulate(records=[{"type": kind}])
            self.assertFalse(any(e[0] == p.DO for e in self.events))
        with self.assertRaisesRegex(RuntimeError, "already uses"):
            self.simulate(duplicate=True)
        self.assertFalse(any(e[2] for e in self.events))

    def test_failures_do_not_publish_or_create_duplicates(self):
        with self.assertRaisesRegex(RuntimeError, "failed bootstrap"):
            self.simulate(fail_install=True)
        self.assertEqual(self.events[-1], "installed")
        with self.assertRaisesRegex(RuntimeError, "already in use"):
            self.simulate(race=True, target="race.example.org")
        self.assertNotIn("published", self.events)
        self.simulate(
            resume=True, records=[{"type": "A", "content": ip, "proxied": False}]
        )
        self.assertFalse(
            any(e[2] is not None for e in self.events if isinstance(e, tuple))
        )
        with self.assertRaisesRegex(RuntimeError, "already in use"):
            self.simulate(
                resume=True,
                records=[{"type": "A", "content": "192.0.2.5", "proxied": False}],
            )
        self.assertNotIn("installed", self.events)


if __name__ == "__main__":
    unittest.main()
