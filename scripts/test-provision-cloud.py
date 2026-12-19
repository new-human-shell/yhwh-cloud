#!/usr/bin/env python3
"""No network, credentials or SSH. Exercise the plan and provider call order."""
from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
import os
import subprocess
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock, MagicMock

spec = importlib.util.spec_from_file_location("provision", Path(__file__).with_name("provision-cloud.py"))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
host = "notes.example.org"
zone = "1" * 32
record = f"/zones/{zone}/dns_records"
password = "generated-for-this-test"


class Provision(unittest.TestCase):
    def test_plan_is_offline(self):
        with patch.object(p, "apply") as apply, redirect_stdout(io.StringIO()) as output:
            p.main([host])
        apply.assert_not_called()
        self.assertIn("Plan only", output.getvalue())

    def test_missing_inputs_and_bad_hosts(self):
        with redirect_stderr(io.StringIO()):
            for argv in [[host, "--apply"], [host, "--zone-id", "bogus"], ["a.b.org; echo bad"],
                         [host, "--app", "--zone-id", zone, "--ssh-key-id", "3"],
                         ["abc"], ["abc.example.org/xyz"], ["bad.-host.example.org"]]:
                with self.assertRaises(SystemExit):
                    p.arguments(argv)

    def test_setup_is_private_and_service_checks_configuration(self):
        body = json.loads(p.setup_request(host, password))
        self.assertEqual(body["primaryUrl"], "https://" + host)
        self.assertEqual(body["space"]["prefix"], "/horeb")
        self.assertNotIn("access", body["space"])
        self.assertIn("YHWH_WEBDAV=1", p.service())
        self.assertIn("-L 127.0.0.1", p.service())
        self.assertIn("ExecStartPre=/usr/bin/test -s " + p.DATA + "/users.json", p.service())
        compile(p.SETUP, "<setup>", "exec")

    def test_install_transports_admin_password_only_over_stdin(self):
        args = p.arguments(["yhwhs.cloud", "--binary", __file__])
        local_run = subprocess.run
        sent = []

        def mock_ssh(command, **options):
            self.assertEqual(command[0], "ssh")
            self.assertNotIn(password, repr(command))
            self.assertNotIn("DIGITALOCEAN_ACCESS_TOKEN", options["env"])
            self.assertNotIn("CLOUDFLARE_API_TOKEN", options["env"])
            local_run(["sh", "-n"], input=command[-1].encode(), check=True)
            if password.encode() in (options.get("input") or b""):
                sent.append(json.loads(options["input"]))
            return Mock(stdout=b"new" if "cloud-init status" in command[-1] else b"")

        with patch.dict(os.environ, DIGITALOCEAN_ACCESS_TOKEN="dummy", CLOUDFLARE_API_TOKEN="dummy"), \
             patch.object(p.socket, "create_connection", return_value=MagicMock()), \
             patch.object(p.subprocess, "run", mock_ssh):
            p.install(args, "192.0.2.4", password)
        self.assertEqual(sent, [json.loads(p.setup_request("yhwhs.cloud", password))])

    def simulate(self, existing=False, fail_install=False, resume=False, target=host, apex="example.org", records=None):
        self.events = []

        def api(base, path, data=None):
            self.events.append((base, path, data))
            if base == p.CF:
                if path == "/zones/" + zone:
                    return {"name": apex, "status": "active"}
                if path.startswith(record + "?name="):
                    self.assertIn("name=" + target, path)
                    if records is not None:
                        return records
                    return [{"type": "A", "content": "192.0.2.4", "proxied": False}] if existing else []
                self.assertEqual(path, record)
                return {"id": "abc"}
            if path.startswith("/droplets?"):
                return {"droplets": []}
            if path == "/droplets":
                return {"droplet": {"id": 8}}
            self.assertEqual(path, "/droplets/8")
            return {"droplet": {"id": 8, "name": target, "status": "active",
                                "networks": {"v4": [{"type": "public", "ip_address": "192.0.2.4"}]}}}

        def install(args, ip, supplied):
            self.assertEqual(supplied, password)
            self.events.append("installed")
            if fail_install:
                raise RuntimeError("failed bootstrap")
            return Mock()

        with tempfile.TemporaryDirectory() as tmp:
            fake_binary = Path(tmp) / "server"
            fake_binary.write_bytes(b"\x7fELF\x02\x01" + bytes(12) + b"\x3e\x00")
            argv = [target, "--apply", "--zone-id", zone, "--ssh-key-id", "9", "--binary", str(fake_binary)]
            if resume:
                argv.extend(["--resume", "8"])
            with patch.dict(os.environ, DIGITALOCEAN_ACCESS_TOKEN="dummy", CLOUDFLARE_API_TOKEN="dummy"), \
                 patch.object(p.getpass, "getpass", return_value=password), patch.object(p, "request", api), \
                 patch.object(p, "install", install), patch.object(p.shutil, "which", return_value="ssh"), \
                 redirect_stdout(io.StringIO()):
                p.apply(p.arguments(argv))

    def test_create_then_install_then_dns(self):
        self.simulate()
        self.assertEqual(self.events[-1], (p.CF, record, {"type": "A", "name": host, "content": "192.0.2.4",
                                                        "ttl": 300, "proxied": False}))
        self.assertEqual(self.events[-3], "installed")
        self.assertNotIn(password, repr(self.events))
        self.assertEqual(self.events[3][2]["ssh_keys"], [9])

    def test_zone_apex_preserves_unrelated_records(self):
        self.assertEqual(p.arguments([]).host, "yhwhs.cloud")
        self.simulate(target="yhwhs.cloud", apex="yhwhs.cloud", records=[{"type": "TXT"}, {"type": "MX"}])
        self.assertEqual(self.events[-1][2]["name"], "yhwhs.cloud")
        self.assertEqual(self.events[-1][2]["type"], "A")
        with self.assertRaisesRegex(RuntimeError, "active Cloudflare zone"):
            self.simulate(target="notyhwhs.cloud", apex="yhwhs.cloud")

    def test_zone_apex_refuses_conflicting_records_before_charging(self):
        for kind in ("A", "AAAA", "CNAME", "HTTPS", "NS"):
            with self.subTest(kind=kind), self.assertRaisesRegex(RuntimeError, "already in use"):
                self.simulate(target="yhwhs.cloud", apex="yhwhs.cloud", records=[{"type": kind}])
            self.assertFalse(any(e[0] == p.DO for e in self.events))

    def test_failures_do_not_publish_or_create_duplicates(self):
        with self.assertRaisesRegex(RuntimeError, "already in use"):
            self.simulate(existing=True)
        self.assertFalse(any(e[0] == p.DO for e in self.events))
        with self.assertRaisesRegex(RuntimeError, "failed bootstrap"):
            self.simulate(fail_install=True)
        self.assertEqual(self.events[-1], "installed")
        self.simulate(existing=True, resume=True)
        self.assertFalse(any(e[2] is not None for e in self.events if isinstance(e, tuple)))


if __name__ == "__main__":
    unittest.main()
