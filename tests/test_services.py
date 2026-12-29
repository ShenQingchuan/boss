#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import boss_code_service
import boss_services
from boss_service_state import ServiceRegistry


class FakeProcess:
    def __init__(self, pid: int = 4321):
        self.pid = pid
        self.terminated = False

    def poll(self):
        return None

    def terminate(self):
        self.terminated = True


class ServiceRegistryTests(unittest.TestCase):
    def test_records_are_persistent_and_isolated_by_project(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state_dir = root / ".local"
            first_project = root / "first"
            second_project = root / "second"
            registry = ServiceRegistry(state_dir)
            registry.put("code", first_project, 6063, 101)
            registry.put("code", second_project, 6064, 102)

            reloaded = ServiceRegistry(state_dir)
            self.assertEqual(reloaded.get("code", first_project)["port"], 6063)
            self.assertEqual(reloaded.get("code", second_project)["port"], 6064)
            self.assertIsNone(reloaded.get("kanban", first_project))

            reloaded.remove("code", first_project)
            self.assertIsNone(reloaded.get("code", first_project))
            self.assertEqual(reloaded.get("code", second_project)["port"], 6064)

    def test_invalid_json_is_treated_as_empty_state(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state_dir = Path(tmp) / ".local"
            state_dir.mkdir()
            (state_dir / "services.json").write_text("not json", encoding="utf-8")
            registry = ServiceRegistry(state_dir)
            self.assertIsNone(registry.get("code", Path(tmp)))

    def test_state_file_is_human_readable_json(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            state_dir = Path(tmp) / ".local"
            registry = ServiceRegistry(state_dir)
            registry.put("code", Path(tmp) / "proj", 6063, 123)
            data = json.loads((state_dir / "services.json").read_text(encoding="utf-8"))
            self.assertEqual(data["version"], 1)
            self.assertEqual(len(data["services"]), 1)


class CodeServiceCommandTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        self.project = self.root / "project"
        self.project.mkdir(parents=True)
        self.state_dir = self.root / ".local"

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def test_code_reuses_record_for_same_project(self) -> None:
        process = FakeProcess()
        with (
            patch.object(boss_code_service, "SERVICE_STATE_DIR", self.state_dir),
            patch.object(boss_code_service, "get_bun_executable", return_value="bun"),
            patch.object(boss_code_service, "create_detached_process", return_value=process) as launch,
            patch.object(boss_code_service, "find_running_code_server", return_value=None),
            patch.object(boss_code_service, "wait_for_service", return_value=True),
            patch.object(boss_code_service, "is_port_in_use", return_value=False),
            patch.object(boss_code_service, "is_process_alive", return_value=True),
            patch.object(boss_code_service, "is_http_ready", return_value=True),
            patch.object(boss_code_service.webbrowser, "open"),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(boss_code_service.cmd_code([str(self.project)]), 0)
            self.assertEqual(boss_code_service.cmd_code([str(self.project)]), 0)

        launch.assert_called_once()
        record = ServiceRegistry(self.state_dir).get("code", self.project)
        self.assertEqual(record["port"], 6063)
        self.assertEqual(record["pid"], process.pid)

    def test_dead_record_is_replaced_instead_of_reused(self) -> None:
        ServiceRegistry(self.state_dir).put("code", self.project, 6063, 999)
        with (
            patch.object(boss_code_service, "SERVICE_STATE_DIR", self.state_dir),
            patch.object(boss_code_service, "get_bun_executable", return_value="bun"),
            patch.object(boss_code_service, "create_detached_process", return_value=FakeProcess(1000)) as launch,
            patch.object(boss_code_service, "find_running_code_server", return_value=None),
            patch.object(boss_code_service, "wait_for_service", return_value=True),
            patch.object(boss_code_service, "is_port_in_use", return_value=False),
            patch.object(boss_code_service, "is_process_alive", return_value=False),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(boss_code_service.cmd_code([str(self.project)]), 0)
        launch.assert_called_once()
        self.assertEqual(ServiceRegistry(self.state_dir).get("code", self.project)["pid"], 1000)

    def test_stop_uses_recorded_port_and_noop_without_record(self) -> None:
        with (
            patch.object(boss_code_service, "SERVICE_STATE_DIR", self.state_dir),
            patch.object(boss_code_service, "find_running_code_server", return_value=None),
            patch.object(boss_code_service, "stop_server_by_port") as stop,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(boss_code_service.cmd_code(["stop", str(self.project)]), 0)
        stop.assert_not_called()

        ServiceRegistry(self.state_dir).put("code", self.project, 6099, 123)
        with (
            patch.object(boss_code_service, "SERVICE_STATE_DIR", self.state_dir),
            patch.object(boss_code_service, "is_process_alive", return_value=True),
            patch.object(boss_code_service, "is_http_ready", return_value=True),
            patch.object(boss_code_service, "stop_server_by_port", return_value=True) as stop,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(boss_code_service.cmd_code(["stop", str(self.project)]), 0)
        stop.assert_called_once_with(6099)
        self.assertIsNone(ServiceRegistry(self.state_dir).get("code", self.project))

    def test_detached_process_never_inherits_terminal_input(self) -> None:
        with patch("service_web_runner.subprocess.Popen", return_value=FakeProcess()) as popen:
            boss_services.create_detached_process(["node", "server.mjs"])
        self.assertIs(popen.call_args.kwargs["stdin"], subprocess.DEVNULL)
        self.assertIs(popen.call_args.kwargs["stdout"], subprocess.DEVNULL)
        self.assertIs(popen.call_args.kwargs["stderr"], subprocess.DEVNULL)

    def test_code_daemon_disconnects_child_terminal_input(self) -> None:
        with (
            patch.object(boss_code_service, "SERVICE_STATE_DIR", self.state_dir),
            patch.object(boss_code_service, "get_bun_executable", return_value="bun"),
            patch.object(boss_code_service, "create_detached_process", return_value=FakeProcess()) as launch,
            patch.object(boss_code_service, "find_running_code_server", return_value=None),
            patch.object(boss_code_service, "wait_for_service", return_value=True),
            patch.object(boss_code_service, "is_port_in_use", return_value=False),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(boss_code_service.cmd_code([str(self.project)]), 0)
        daemon_script = launch.call_args.args[0][2]
        self.assertIn("stdin=subprocess.DEVNULL", daemon_script)

    def test_help_and_unknown_option_and_facade_clean(self) -> None:
        output = io.StringIO()
        with (
            patch.object(boss_code_service, "create_detached_process") as launch,
            contextlib.redirect_stdout(output),
        ):
            self.assertEqual(boss_services.cmd_code(["--help"]), 0)
        launch.assert_not_called()
        self.assertIn("boss code", output.getvalue())

        with self.assertRaisesRegex(ValueError, "未知选项"):
            boss_services.parse_service_args(["--bogus"], 6063)

        self.assertFalse(hasattr(boss_services, "ensure_kanban_vite"))
        self.assertFalse(hasattr(boss_services, "write_kanban_vite_config"))
        self.assertTrue(callable(boss_services.cmd_artifacts))
        self.assertTrue(callable(boss_services.cmd_kanban))


if __name__ == "__main__":
    unittest.main()
