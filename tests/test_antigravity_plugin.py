#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""antigravity_plugin 模块单元测试。"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import antigravity_plugin  # noqa: E402
import client_hooks  # noqa: E402


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class AntigravityPluginTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.repo = self.home / ".boss"
        write(
            self.repo / "plugins" / "antigravity" / "plugin.json",
            json.dumps({"name": "boss", "displayName": "Boss", "version": "1.0.0"}),
        )
        write(self.repo / "assets" / "logo-256.png", "PNG")
        self.node_exe = self.repo / ".runtime" / "node" / "bin" / "node"
        write(self.node_exe, "#!/bin/sh\n")
        self.node_exe.chmod(0o755)
        self.cli_entry = self.repo / "web" / "dist" / "boss-artifacts.mjs"
        write(self.cli_entry, "// stub\n")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_skips_when_config_dir_absent_unless_forced(self) -> None:
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "not-installed",
        )
        ok, msg = antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        self.assertTrue(ok)
        self.assertIn("跳过", msg)
        self.assertFalse(antigravity_plugin.plugin_install_dir(self.home).exists())

        ok, _ = antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo, force=True)
        self.assertTrue(ok)
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "installed",
        )

    def test_install_creates_expected_layout_without_skills_and_coexists_with_hooks(self) -> None:
        (self.home / ".gemini" / "config").mkdir(parents=True)
        global_hook_script = self.repo / "bin" / "session_start_hook.py"
        write(global_hook_script, "#!/usr/bin/env python3\n")
        ok_hook, _ = client_hooks.install_client_hook("antigravity", home=self.home, hook_script=global_hook_script)
        self.assertTrue(ok_hook)

        ok, _ = antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        self.assertTrue(ok)

        plugin_dir = antigravity_plugin.plugin_install_dir(self.home)
        self.assertTrue((plugin_dir / "plugin.json").is_file())
        self.assertTrue((plugin_dir / "logo.png").is_file())
        self.assertFalse((plugin_dir / "skills").exists())

        mcp = json.loads((plugin_dir / "mcp_config.json").read_text(encoding="utf-8"))
        server = mcp["mcpServers"]["boss-artifacts"]
        self.assertEqual(Path(server["command"]), self.node_exe)
        self.assertEqual(server["args"], [str(self.cli_entry), "mcp", "--harness", "antigravity"])
        self.assertEqual(server["env"], {"BOSS_ROOT": str(self.repo)})

        hooks = json.loads((plugin_dir / "hooks.json").read_text(encoding="utf-8"))
        self.assertNotIn(client_hooks.ANTIGRAVITY_HOOK_NAME, hooks)
        group = hooks["boss-artifacts-comments"]
        for event in ("SessionStart", "PreInvocation", "Stop"):
            self.assertEqual(len(group[event]), 1)
            self.assertEqual(group[event][0]["timeout"], 30)
            self.assertIn(f"hook {event} --harness antigravity", group[event][0]["command"])

        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "installed",
        )
        self.assertEqual(
            client_hooks.inspect_client_hook("antigravity", home=self.home, hook_script=global_hook_script).state,
            "installed",
        )

    def test_detects_missing_stale_broken_disabled_collision_and_skills_leak(self) -> None:
        cfg_dir = self.home / ".gemini" / "config"
        cfg_dir.mkdir(parents=True)
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "missing",
        )

        antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        plugin_dir = antigravity_plugin.plugin_install_dir(self.home)

        # disabled via config.json
        write(cfg_dir / "config.json", json.dumps({"plugins": {"boss": {"enabled": False}}}))
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "disabled",
        )
        (cfg_dir / "config.json").unlink()

        # skills/ leak
        (plugin_dir / "skills").mkdir()
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "invalid",
        )
        # Reinstall cleans up legacy skills/
        antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        self.assertFalse((plugin_dir / "skills").exists())

        # hook-name collision with boss-session-start
        hooks_path = plugin_dir / "hooks.json"
        hooks = json.loads(hooks_path.read_text(encoding="utf-8"))
        hooks[client_hooks.ANTIGRAVITY_HOOK_NAME] = {"SessionStart": []}
        write(hooks_path, json.dumps(hooks))
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "invalid",
        )

        # broken script path
        antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        self.cli_entry.unlink()
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "broken",
        )
        write(self.cli_entry, "// restored\n")

        # stale path pointing to another repo
        other_repo = self.home / "old-boss"
        write(other_repo / "plugins" / "antigravity" / "plugin.json", json.dumps({"name": "boss"}))
        other_node = other_repo / ".runtime" / "node" / "bin" / "node"
        write(other_node, "#!/bin/sh\n")
        write(other_repo / "web" / "dist" / "boss-artifacts.mjs", "// old\n")
        antigravity_plugin.install_plugin(home=self.home, repo_root=other_repo)
        self.assertEqual(
            antigravity_plugin.inspect_plugin(home=self.home, repo_root=self.repo).state,
            "stale",
        )

    def test_uninstall_is_idempotent(self) -> None:
        antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo, force=True)
        plugin_dir = antigravity_plugin.plugin_install_dir(self.home)
        self.assertTrue(plugin_dir.is_dir())
        ok, _ = antigravity_plugin.uninstall_plugin(home=self.home)
        self.assertTrue(ok)
        self.assertFalse(plugin_dir.exists())
        ok, msg = antigravity_plugin.uninstall_plugin(home=self.home)
        self.assertTrue(ok)
        self.assertIn("未安装", msg)

    def test_falls_back_to_runtime_bin_node_shim(self) -> None:
        self.node_exe.unlink()
        shim = self.repo / ".runtime" / "bin" / "node"
        write(shim, "#!/bin/sh\n")
        shim.chmod(0o755)
        ok, _ = antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo, force=True, platform="darwin")
        self.assertTrue(ok)
        mcp = json.loads(
            (antigravity_plugin.plugin_install_dir(self.home) / "mcp_config.json").read_text(encoding="utf-8")
        )
        self.assertEqual(Path(mcp["mcpServers"]["boss-artifacts"]["command"]), shim)

    def test_windows_command_uses_quotes_and_node_exe(self) -> None:
        win_node = self.repo / ".runtime" / "node" / "node.exe"
        write(win_node, "exe")
        cfg = antigravity_plugin.build_hooks_config(win_node, repo_root=self.repo, platform="win32")
        cmd = cfg["boss-artifacts-comments"]["Stop"][0]["command"]
        self.assertTrue(cmd.startswith(f'"{win_node}"'))
        self.assertIn("hook Stop --harness antigravity", cmd)


if __name__ == "__main__":
    unittest.main()
