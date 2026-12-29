#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import contextlib
import io
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import boss_service_cli as cli
from service_common import (
    BackendStatus,
    DEFAULT_WEB_PORT,
    ServicePaths,
    WEB_LINUX_SERVICE_NAME,
    WEB_MACOS_LABEL,
    WEB_WINDOWS_TASK_NAME,
    save_web_config,
    save_web_runtime,
)
from service_sync_backends import ServiceBackend
import service_web_backends as web_be
import service_web_runner as web_runner


def _completed(rc: int = 0, stdout: str = "", stderr: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=[], returncode=rc, stdout=stdout, stderr=stderr)


class FakeSyncBackend(ServiceBackend):
    platform_key = "macos"
    backend_name = "Fake Sync"

    def __init__(self, repo_root: Path) -> None:
        super().__init__(repo_root)
        self.installed = False
        self.enabled = False

    def start(self, schedule) -> None:
        self.installed = self.enabled = True

    def stop(self) -> bool:
        was = self.installed
        self.enabled = False
        return was

    def uninstall(self) -> bool:
        was = self.installed
        self.installed = self.enabled = False
        return was

    def status(self) -> BackendStatus:
        return BackendStatus(self.platform_key, self.backend_name, self.installed, self.enabled, self.enabled)


class FakeWebBackend(web_be.WebServiceBackend):
    platform_key = "macos"
    backend_name = "Fake Web"
    managed_by = "launchd"

    def __init__(self, repo_root: Path) -> None:
        super().__init__(repo_root)
        self.installed = False
        self.enabled = False
        self.started_endpoints: list[tuple[str, int]] = []

    def start(self, host: str = "127.0.0.1", port: int = DEFAULT_WEB_PORT) -> None:
        self.started_endpoints.append((host, port))
        self.installed = self.enabled = True

    def stop(self) -> bool:
        was = self.installed
        self.enabled = False
        return was

    def uninstall(self) -> bool:
        was = self.installed
        self.installed = self.enabled = False
        return was

    def status(self) -> BackendStatus:
        return BackendStatus(self.platform_key, self.backend_name, self.installed, self.enabled, self.enabled)


class WebBackendsTests(unittest.TestCase):
    def test_default_port_is_3055(self) -> None:
        self.assertEqual(DEFAULT_WEB_PORT, 3055)

    def test_macos_plist_has_keepalive_and_run_web(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boss"
            home = Path(tmp) / "home"
            root.mkdir()
            home.mkdir()
            be = web_be.MacOSWebLaunchdBackend(root, home_dir=home, python_exe="/usr/bin/python3", uid=501)
            data = plistlib.loads(be.render_plist("127.0.0.1", 3055))
            self.assertEqual(data["Label"], WEB_MACOS_LABEL)
            self.assertTrue(data["KeepAlive"])
            self.assertTrue(data["RunAtLoad"])
            self.assertIn("_run-web", data["ProgramArguments"])
            self.assertEqual(data["EnvironmentVariables"]["BOSS_WEB_PORT"], "3055")

    def test_linux_systemd_unit_is_simple_persistent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boss"
            home = Path(tmp) / "home"
            root.mkdir()
            home.mkdir()
            be = web_be.LinuxWebSystemdBackend(root, home_dir=home, python_exe="/usr/bin/python3", xdg_config_home="")
            text = be.render_service_unit("127.0.0.1", 3055)
            self.assertIn("Type=simple", text)
            self.assertIn("Restart=on-failure", text)
            self.assertIn("WantedBy=default.target", text)
            self.assertIn("--port 3055", text)
            self.assertTrue(be.service_path.name == WEB_LINUX_SERVICE_NAME)

    def test_windows_task_xml_uses_logon_trigger_and_unlimited_time(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boss"
            root.mkdir()
            be = web_be.WindowsWebTaskSchedulerBackend(root, python_exe=sys.executable)
            xml_text = be.render_task_xml_bytes("127.0.0.1", 3055).decode("utf-16")
            ns = {"t": "http://schemas.microsoft.com/windows/2004/02/mit/task"}
            tree = ET.fromstring(xml_text)
            self.assertIsNotNone(tree.find(".//t:LogonTrigger", namespaces=ns))
            self.assertEqual(tree.findtext(".//t:ExecutionTimeLimit", namespaces=ns), "PT0S")
            self.assertEqual(be.task_name, WEB_WINDOWS_TASK_NAME)
            self.assertIn("--port 3055", tree.findtext(".//t:Exec/t:Arguments", namespaces=ns))

    def test_macos_start_stop_uninstall_calls_launchctl(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boss"
            home = Path(tmp) / "home"
            root.mkdir()
            home.mkdir()
            be = web_be.MacOSWebLaunchdBackend(root, home_dir=home, python_exe="/usr/bin/python3", uid=501)
            cmds: list[list[str]] = []
            with (
                patch.object(web_be.shutil, "which", return_value="/bin/launchctl"),
                patch.object(web_be, "_run_cmd", side_effect=lambda c: cmds.append(c) or _completed(0)),
            ):
                be.start("127.0.0.1", 3055)
                self.assertTrue(be.plist_path.is_file())
                self.assertTrue(be.stop())
                self.assertTrue(be.uninstall())
                self.assertFalse(be.plist_path.exists())
            self.assertTrue(any(c[:2] == ["launchctl", "bootstrap"] for c in cmds))


class WebRunnerTests(unittest.TestCase):
    def test_build_web_server_command_and_endpoint_precedence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            entry = root / "web" / "dist" / "server.mjs"
            entry.parent.mkdir(parents=True)
            entry.write_text("// stub", encoding="utf-8")
            with patch.object(web_runner, "resolve_runtime_executable", return_value=Path("/opt/node")):
                cmd = web_runner.build_web_server_command(root, "127.0.0.1", 3055)
            self.assertEqual(
                cmd,
                ["/opt/node", str(entry), "--host", "127.0.0.1", "--port", "3055", "--boss-root", str(root)],
            )

            paths = ServicePaths(root)
            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("BOSS_WEB_PORT", None)
                self.assertEqual(web_runner.resolve_web_endpoint(paths), ("127.0.0.1", 3055))
                save_web_config(paths, host="127.0.0.1", port=3999, platform_key="macos")
                self.assertEqual(web_runner.resolve_web_endpoint(paths), ("127.0.0.1", 3999))
                with patch.dict(os.environ, {"BOSS_WEB_PORT": "4111"}):
                    self.assertEqual(web_runner.resolve_web_endpoint(paths), ("127.0.0.1", 4111))
                    self.assertEqual(web_runner.resolve_web_endpoint(paths, port=4222), ("127.0.0.1", 4222))

    def test_ensure_web_running_starts_detached_when_offline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            paths = ServicePaths(root)
            fake_proc = subprocess.Popen if False else type("P", (), {"pid": 5678, "poll": lambda self: None})()
            health_payload = {"ok": True, "service": "boss-web", "pid": 5678, "port": 3055}
            with (
                patch.object(web_runner, "is_web_healthy", return_value=None),
                patch.object(web_runner, "build_web_server_command", return_value=["node", "server.mjs"]),
                patch.object(web_runner, "create_detached_process", return_value=fake_proc) as launch,
                patch.object(web_runner, "wait_for_web", return_value=health_payload),
            ):
                result = web_runner.ensure_web_running(root)
            launch.assert_called_once()
            self.assertTrue(result["started"])
            self.assertEqual(result["managedBy"], "detached")
            runtime = json.loads(paths.web_runtime_file.read_text(encoding="utf-8"))
            self.assertEqual(runtime["pid"], 5678)
            self.assertEqual(runtime["managedBy"], "detached")


class UnifiedServiceCliTests(unittest.TestCase):
    def test_start_status_logs_stop_uninstall_web_and_all(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            paths = ServicePaths(root)
            sync_be = FakeSyncBackend(root)
            web_be = FakeWebBackend(root)

            # Pre-seed detached instance to confirm start web cleans it up
            save_web_runtime(paths, {"pid": 99999, "port": 3055, "managedBy": "detached"})
            with (
                patch.object(cli, "stop_detached_web", return_value=True) as stop_det,
                patch.object(cli, "is_web_healthy", return_value={"ok": True, "pid": 7777, "port": 3055}),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(cli.cmd_service(["start", "web", "--port", "3060"], repo_root=root, backend=sync_be, web_backend=web_be), 0)
                stop_det.assert_called_once()
                self.assertEqual(web_be.started_endpoints[-1], ("127.0.0.1", 3060))

                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    self.assertEqual(cli.cmd_service(["status", "--json"], repo_root=root, backend=sync_be, web_backend=web_be), 0)
                combined = json.loads(buf.getvalue())
                self.assertTrue(combined["installed"])
                self.assertIn("sync", combined)
                self.assertIn("web", combined)
                self.assertEqual(combined["web"]["port"], 3060)
                self.assertTrue(combined["web"]["healthy"])

                paths.web_log_file.parent.mkdir(parents=True, exist_ok=True)
                paths.web_log_file.write_text("w1\nw2\nw3\n", encoding="utf-8")
                log_buf = io.StringIO()
                with contextlib.redirect_stdout(log_buf):
                    self.assertEqual(cli.cmd_service(["logs", "web", "-n", "2"], repo_root=root), 0)
                self.assertEqual(log_buf.getvalue().splitlines(), ["w2", "w3"])

                self.assertEqual(cli.cmd_service(["stop", "web"], repo_root=root, backend=sync_be, web_backend=web_be), 0)
                self.assertFalse(web_be.enabled)
                self.assertEqual(cli.cmd_service(["uninstall", "web"], repo_root=root, backend=sync_be, web_backend=web_be), 0)
                self.assertFalse(paths.web_config_file.exists())

    def test_web_target_rejects_sync_schedule_flags(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            with contextlib.redirect_stderr(io.StringIO()):
                rc = cli.cmd_service(
                    ["start", "web", "--at", "09:00"],
                    repo_root=root,
                    backend=FakeSyncBackend(root),
                    web_backend=FakeWebBackend(root),
                )
            self.assertEqual(rc, 1)


if __name__ == "__main__":
    unittest.main()
