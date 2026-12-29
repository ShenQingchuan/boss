#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import antigravity_plugin
import client_hooks
import doctor
import harness_skills
import session_start_hook


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def create_skill(directory: Path, name: str) -> None:
    write(directory / "SKILL.md", f"---\nname: {name}\ndescription: 测试技能\n---\n\n# {name}\n")


class DoctorEnvironmentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.repo = self.home / ".boss"
        create_skill(self.repo / "boss", "boss")
        self.hook_script = self.repo / "bin" / "session_start_hook.py"
        write(self.hook_script, "#!/usr/bin/env python3\n")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_clean_environment_has_no_issues(self) -> None:
        (self.home / ".claude").mkdir(parents=True)
        (self.home / ".gemini" / "config").mkdir(parents=True)

        code, _ = harness_skills.link_all_harnesses(home=self.home, repo_root=self.repo)
        self.assertEqual(code, 0)

        ok_claude, _ = client_hooks.install_client_hook("claude", home=self.home, hook_script=self.hook_script)
        ok_agy, _ = client_hooks.install_client_hook("antigravity", home=self.home, hook_script=self.hook_script)
        self.assertTrue(ok_claude)
        self.assertTrue(ok_agy)

        write(self.repo / "plugins" / "antigravity" / "plugin.json", json.dumps({"name": "boss"}))
        node_exe = self.repo / ".runtime" / "node" / "bin" / "node"
        write(node_exe, "#!/bin/sh\n")
        node_exe.chmod(0o755)
        write(self.repo / "web" / "dist" / "boss-artifacts.mjs", "// stub\n")
        ok_plugin, _ = antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        self.assertTrue(ok_plugin)

        _, issues = doctor.diagnose_environment(home=self.home, repo_root=self.repo, hook_script=self.hook_script)
        self.assertEqual(issues, [])

    def test_doctor_reports_antigravity_plugin_and_web_daemon_sections(self) -> None:
        (self.home / ".gemini" / "config").mkdir(parents=True)
        items, issues = doctor.check_antigravity_plugin(home=self.home, repo_root=self.repo)
        self.assertEqual(len(items), 1)
        self.assertEqual(issues[0].level, "warning")

        # Hook collision is reported as error
        write(self.repo / "plugins" / "antigravity" / "plugin.json", json.dumps({"name": "boss"}))
        node_exe = self.repo / ".runtime" / "node" / "bin" / "node"
        write(node_exe, "#!/bin/sh\n")
        node_exe.chmod(0o755)
        write(self.repo / "web" / "dist" / "boss-artifacts.mjs", "// stub\n")
        antigravity_plugin.install_plugin(home=self.home, repo_root=self.repo)
        hooks_path = antigravity_plugin.plugin_install_dir(self.home) / "hooks.json"
        hooks = json.loads(hooks_path.read_text(encoding="utf-8"))
        hooks[client_hooks.ANTIGRAVITY_HOOK_NAME] = {"SessionStart": []}
        write(hooks_path, json.dumps(hooks))
        _, collision_issues = doctor.check_antigravity_plugin(home=self.home, repo_root=self.repo)
        self.assertEqual(collision_issues[0].level, "error")

        # Unconfigured web daemon is skipped; unreachable configured web daemon warns
        w_items, w_issues = doctor.check_web_daemon(repo_root=self.repo)
        self.assertEqual((w_items, w_issues), ([], []))
        write(self.repo / ".local" / "web-service.json", json.dumps({"host": "127.0.0.1", "port": 1}))
        w_items, w_issues = doctor.check_web_daemon(repo_root=self.repo, timeout=0.2)
        self.assertEqual(len(w_items), 1)
        self.assertEqual(w_issues[0].level, "warning")

    def test_warns_when_repo_still_lives_in_legacy_agents_skills(self) -> None:
        legacy_repo = self.home / ".agents" / "skills"
        create_skill(legacy_repo / "boss", "boss")
        _, issues = doctor.check_skill_directories(home=self.home, repo_root=legacy_repo)
        self.assertEqual(len(issues), 1)
        self.assertEqual(issues[0].level, "warning")
        self.assertIn("migrate-home", issues[0].fix)

    def test_detects_flat_skill_leaks_and_missing_projections(self) -> None:
        # 接入 ~/.agents/skills 后再塞入第三方平铺技能软链
        harness_skills.link_harness(
            harness_skills.get_harness("agents"),
            home=self.home,
            repo_root=self.repo,
        )
        external_skill = self.home / "external" / "ext-browser"
        create_skill(external_skill, "ext-browser")
        os.symlink(external_skill, self.home / ".agents" / "skills" / "ext-browser")

        # ~/.claude/skills 未投影且含平铺技能
        claude_skills_dir = self.home / ".claude" / "skills"
        claude_skills_dir.mkdir(parents=True)
        os.symlink(external_skill, claude_skills_dir / "ext-browser")

        # 其他客户端目录存在平铺技能
        create_skill(self.home / ".gemini" / "config" / "skills" / "ext-browser", "ext-browser")
        create_skill(self.home / ".pi" / "agent" / "skills" / "lark-doc", "lark-doc")
        create_skill(self.home / ".codex" / "skills" / "legacy", "legacy")
        create_skill(self.home / ".cursor" / "skills" / "old-skill", "old-skill")

        _, issues = doctor.check_skill_directories(home=self.home, repo_root=self.repo)
        targets = {issue.target for issue in issues}

        self.assertEqual(len(issues), 6)
        self.assertTrue(any("~/.agents/skills" in t for t in targets))
        self.assertTrue(any("~/.claude/skills" in t for t in targets))
        self.assertTrue(any("~/.gemini/config/skills" in t for t in targets))
        self.assertTrue(any("~/.pi/agent/skills" in t for t in targets))
        self.assertTrue(any("~/.codex/skills" in t for t in targets))
        self.assertTrue(any("~/.cursor/skills" in t for t in targets))

    def test_detects_broken_symlinks_as_warning(self) -> None:
        harness_skills.link_harness(
            harness_skills.get_harness("agents"),
            home=self.home,
            repo_root=self.repo,
        )
        pi_skills = self.home / ".pi" / "agent" / "skills"
        pi_skills.mkdir(parents=True)
        os.symlink(self.home / "nonexistent" / "lark-doc", pi_skills / "lark-doc")

        _, issues = doctor.check_skill_directories(home=self.home, repo_root=self.repo)
        self.assertEqual(len(issues), 1)
        self.assertEqual(issues[0].level, "warning")
        self.assertIn("lark-doc", issues[0].message)

    def test_client_hooks_install_is_idempotent_and_preserves_existing_config(self) -> None:
        claude_cfg = self.home / ".claude" / "settings.json"
        write(
            claude_cfg,
            json.dumps(
                {
                    "model": "opus",
                    "hooks": {
                        "SessionStart": [
                            {"matcher": "startup", "hooks": [{"type": "command", "command": "echo hi"}]}
                        ],
                        "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "echo guard"}]}],
                    },
                }
            ),
        )
        agy_cfg = self.home / ".gemini" / "config" / "hooks.json"
        write(agy_cfg, json.dumps({"custom-lint": {"PostToolUse": []}}))

        for _ in range(2):
            ok_c, _ = client_hooks.install_client_hook("claude", home=self.home, hook_script=self.hook_script)
            ok_a, _ = client_hooks.install_client_hook("antigravity", home=self.home, hook_script=self.hook_script)
            self.assertTrue(ok_c)
            self.assertTrue(ok_a)

        claude_data = json.loads(claude_cfg.read_text(encoding="utf-8"))
        self.assertEqual(claude_data["model"], "opus")
        self.assertEqual(len(claude_data["hooks"]["PreToolUse"]), 1)
        self.assertEqual(len(claude_data["hooks"]["SessionStart"]), 2)

        agy_data = json.loads(agy_cfg.read_text(encoding="utf-8"))
        self.assertIn("custom-lint", agy_data)
        self.assertIn(client_hooks.ANTIGRAVITY_HOOK_NAME, agy_data)
        self.assertEqual(len(agy_data[client_hooks.ANTIGRAVITY_HOOK_NAME]["SessionStart"]), 1)

    def test_hook_inspection_detects_missing_disabled_broken_and_stale(self) -> None:
        (self.home / ".claude").mkdir(parents=True)
        (self.home / ".gemini" / "config").mkdir(parents=True)

        # 未注入
        self.assertEqual(client_hooks.inspect_client_hook("claude", home=self.home, hook_script=self.hook_script).state, "missing")
        self.assertEqual(client_hooks.inspect_client_hook("antigravity", home=self.home, hook_script=self.hook_script).state, "missing")

        # 注入后改为禁用
        client_hooks.install_client_hook("antigravity", home=self.home, hook_script=self.hook_script)
        agy_cfg = self.home / ".gemini" / "config" / "hooks.json"
        data = json.loads(agy_cfg.read_text(encoding="utf-8"))
        data[client_hooks.ANTIGRAVITY_HOOK_NAME]["enabled"] = False
        write(agy_cfg, json.dumps(data))
        self.assertEqual(client_hooks.inspect_client_hook("antigravity", home=self.home, hook_script=self.hook_script).state, "disabled")

        # Claude 指向不存在的脚本
        client_hooks.install_client_hook("claude", home=self.home, hook_script=self.home / "gone" / "session_start_hook.py")
        self.assertEqual(client_hooks.inspect_client_hook("claude", home=self.home, hook_script=self.hook_script).state, "broken")

        # 指向旧仓库仍存在的脚本应报 stale
        old_hook = self.home / ".agents" / "skills" / "bin" / "session_start_hook.py"
        write(old_hook, "#!/usr/bin/env python3\n")
        client_hooks.install_client_hook("claude", home=self.home, hook_script=old_hook)
        self.assertEqual(client_hooks.inspect_client_hook("claude", home=self.home, hook_script=self.hook_script).state, "stale")

    def test_session_start_hook_payload_and_leak_warning(self) -> None:
        harness_skills.link_harness(
            harness_skills.get_harness("agents"),
            home=self.home,
            repo_root=self.repo,
        )
        # 干净环境不含告警
        clean_msg = session_start_hook.build_startup_message(home=self.home, repo_root=self.repo)
        self.assertIn("boss 技能框架已就绪", clean_msg)
        self.assertNotIn("自检告警", clean_msg)

        # 制造泄露后应包含告警
        create_skill(self.home / ".agents" / "skills" / "leaked-skill", "leaked-skill")
        warn_msg = session_start_hook.build_startup_message(home=self.home, repo_root=self.repo)
        self.assertIn("自检告警", warn_msg)
        self.assertIn("leaked-skill", warn_msg)

        claude_payload = session_start_hook.format_hook_payload("claude", warn_msg)
        self.assertEqual(claude_payload["hookSpecificOutput"]["hookEventName"], "SessionStart")
        self.assertEqual(claude_payload["hookSpecificOutput"]["additionalContext"], warn_msg)

        agy_payload = session_start_hook.format_hook_payload("antigravity", warn_msg)
        self.assertEqual(agy_payload["injectSteps"][0]["systemMessage"]["systemMessage"], warn_msg)

    def test_cli_replaces_skill_doctor_with_doctor(self) -> None:
        removed = subprocess.run(
            [sys.executable, str(BIN_DIR / "boss"), "skill-doctor"],
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(removed.returncode, 0)
        self.assertIn("未知命令", removed.stderr)

        skill_check = subprocess.run(
            [sys.executable, str(BIN_DIR / "boss"), "doctor", "-s"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(skill_check.returncode, 0, skill_check.stderr)
        self.assertIn("检查", skill_check.stdout)


if __name__ == "__main__":
    unittest.main()
