#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import boss_web_client as wc
from workspace_registry import WorkspaceRegistry, compute_workspace_id


class WorkspaceRegistryTests(unittest.TestCase):
    def test_workspace_id_is_deterministic_slug_hash8(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "My_Cool Project!"
            proj.mkdir()
            canonical = os.path.realpath(str(proj))
            expected_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:8]
            self.assertEqual(compute_workspace_id(proj), f"my-cool-project-{expected_hash}")

    def test_register_list_unregister_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state_dir = root / ".local"
            proj = root / "work-with-agents"
            proj.mkdir()
            reg = WorkspaceRegistry(state_dir)

            first = reg.register(proj)
            second = reg.register(proj)
            self.assertEqual(first["id"], second["id"])
            self.assertEqual(first["createdAt"], second["createdAt"])
            self.assertEqual(len(reg.list()), 1)

            data = json.loads((state_dir / "workspaces.json").read_text(encoding="utf-8"))
            self.assertEqual(data["version"], 1)
            self.assertIn(first["id"], data["workspaces"])

            removed = reg.unregister(proj)
            self.assertIsNotNone(removed)
            self.assertEqual(reg.list(), [])
            self.assertTrue(proj.exists())


class KanbanDataOnlyTests(unittest.TestCase):
    def test_init_kanban_data_creates_pure_data_zero_web_assets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            proj = Path(tmp) / "demo-app"
            proj.mkdir()
            result = wc.init_kanban_data(proj, mode="parallel")
            kanban_dir = proj / ".agents" / "kanban"
            self.assertTrue((kanban_dir / "board.json").is_file())
            self.assertTrue((kanban_dir / "cards").is_dir())
            self.assertTrue((kanban_dir / "history.md").is_file())

            # Zero .html / .js / .css files anywhere inside .agents/kanban/
            for path in kanban_dir.rglob("*"):
                self.assertNotIn(path.suffix.lower(), {".html", ".js", ".css"})

            board = json.loads((kanban_dir / "board.json").read_text(encoding="utf-8"))
            self.assertEqual(board["version"], 1)
            self.assertEqual(board["projectName"], "demo-app")
            self.assertEqual(board["mode"], "parallel")
            self.assertEqual(board["wipLimit"], 3)
            self.assertEqual([lane["id"] for lane in board["lanes"]], ["backlog", "todo", "in_progress", "ready_for_review"])

            # Idempotent second call preserves existing board.json
            (kanban_dir / "board.json").write_text('{"custom": true}\n', encoding="utf-8")
            wc.init_kanban_data(proj)
            self.assertEqual(json.loads((kanban_dir / "board.json").read_text(encoding="utf-8")), {"custom": True})
            self.assertIn("kanbanDir", result)


class WebClientCommandsTests(unittest.TestCase):
    def test_build_artifacts_url_routes(self) -> None:
        self.assertEqual(wc.build_artifacts_url("127.0.0.1", 3055, "w1"), "http://127.0.0.1:3055/w/w1/artifacts")
        self.assertEqual(wc.build_artifacts_url("127.0.0.1", 3055, "w1", spec="auth"), "http://127.0.0.1:3055/w/w1/specs/auth")
        self.assertEqual(wc.build_artifacts_url("127.0.0.1", 3055, "w1", open_slug="home"), "http://127.0.0.1:3055/w/w1/artifacts/project/home")
        self.assertEqual(
            wc.build_artifacts_url("127.0.0.1", 3055, "w1", spec="auth", open_slug="wireframe"),
            "http://127.0.0.1:3055/w/w1/artifacts/spec/auth/wireframe",
        )

    def test_kanban_init_only_and_stop(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boss"
            proj = Path(tmp) / "proj"
            root.mkdir()
            proj.mkdir()
            out = io.StringIO()
            with (
                patch.object(wc, "ensure_web_running") as ensure,
                contextlib.redirect_stdout(out),
            ):
                rc = wc.cmd_kanban(["--project-dir", str(proj), "--init-only"], root_dir=root)
            self.assertEqual(rc, 0)
            ensure.assert_not_called()
            self.assertTrue((proj / ".agents" / "kanban" / "board.json").is_file())

            stop_out = io.StringIO()
            with contextlib.redirect_stdout(stop_out):
                self.assertEqual(wc.cmd_kanban(["stop"], root_dir=root), 0)
            self.assertIn("boss service stop web", stop_out.getvalue())

    def test_artifacts_register_open_and_unregister(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "boss"
            proj = Path(tmp) / "proj"
            root.mkdir()
            proj.mkdir()
            state_dir = root / ".local"
            wid = compute_workspace_id(proj)

            out = io.StringIO()
            with (
                patch.object(
                    wc,
                    "ensure_web_running",
                    return_value={"host": "127.0.0.1", "port": 3055, "health": {"pid": 1234}},
                ),
                patch.object(wc, "notify_daemon_register", return_value={"workspace": {"id": wid}}) as notify,
                patch.object(wc.webbrowser, "open") as browser,
                contextlib.redirect_stdout(out),
            ):
                rc = wc.cmd_artifacts(["--project-dir", str(proj), "--spec", "login", "--open", "flow", "--no-open"], root_dir=root, state_dir=state_dir)
            self.assertEqual(rc, 0)
            notify.assert_called_once()
            browser.assert_not_called()
            self.assertIn(f"http://127.0.0.1:3055/w/{wid}/artifacts/spec/login/flow", out.getvalue())

            with (
                patch.object(wc, "is_web_healthy", return_value=None),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                self.assertEqual(wc.cmd_artifacts(["unregister", str(proj)], root_dir=root, state_dir=state_dir), 0)
            self.assertEqual(WorkspaceRegistry(state_dir).list(), [])

    def test_artifacts_fails_on_missing_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "does-not-exist"
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(wc.cmd_artifacts([str(missing)]), 1)


if __name__ == "__main__":
    unittest.main()
