#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import harness_skills


def never_asked(question: str):
    raise AssertionError(f"不应询问: {question}")


def create_skill(directory: Path, name: str) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: 测试技能\n---\n\n# {name}\n",
        encoding="utf-8",
    )


class HarnessSkillsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.repo = self.home / ".boss"
        create_skill(self.repo / "boss", "boss")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_link_all_creates_agents_projection_and_skips_absent_claude(self) -> None:
        code, messages = harness_skills.link_all_harnesses(
            home=self.home, repo_root=self.repo, confirm=never_asked
        )
        self.assertEqual(code, 0)
        self.assertEqual(
            harness_skills.inspect_projection(self.home / ".agents" / "skills", self.repo),
            "linked",
        )
        self.assertFalse((self.home / ".claude" / "skills").exists())
        self.assertTrue(any("跳过" in m and "Claude Code" in m for m in messages))

    def test_link_all_projects_claude_when_claude_dir_exists(self) -> None:
        (self.home / ".claude").mkdir(parents=True)
        code, _ = harness_skills.link_all_harnesses(
            home=self.home, repo_root=self.repo, confirm=never_asked
        )
        self.assertEqual(code, 0)
        self.assertEqual(
            harness_skills.inspect_projection(self.home / ".claude" / "skills", self.repo),
            "linked",
        )
        # 投影目录应为真实目录，仅子项 boss 为软链
        claude_skills = self.home / ".claude" / "skills"
        self.assertFalse(claude_skills.is_symlink())
        self.assertTrue((claude_skills / "boss").is_symlink())

    def test_upgrades_legacy_whole_repo_symlink_seamlessly(self) -> None:
        claude_skills = self.home / ".claude" / "skills"
        claude_skills.parent.mkdir(parents=True)
        os.symlink(self.repo, claude_skills, target_is_directory=True)
        self.assertEqual(harness_skills.inspect_projection(claude_skills, self.repo), "legacy-repo-link")

        code, message = harness_skills.link_harness(
            harness_skills.get_harness("claude"),
            home=self.home,
            repo_root=self.repo,
            confirm=never_asked,
        )
        self.assertEqual(code, 0)
        self.assertIn("升级为精准入口", message)
        self.assertFalse(claude_skills.is_symlink())
        self.assertEqual(harness_skills.inspect_projection(claude_skills, self.repo), "linked")

    def test_occupied_boss_entry_is_backed_up_without_touching_sibling_skills(self) -> None:
        agents_skills = self.home / ".agents" / "skills"
        create_skill(agents_skills / "boss", "custom-boss")
        create_skill(agents_skills / "third-party", "third-party")

        code, _ = harness_skills.link_harness(
            harness_skills.get_harness("agents"),
            home=self.home,
            repo_root=self.repo,
            replace=True,
            confirm=never_asked,
        )
        self.assertEqual(code, 0)
        self.assertEqual(harness_skills.inspect_projection(agents_skills, self.repo), "linked")
        # 兄弟目录保持不动，原 boss 被同级备份
        self.assertTrue((agents_skills / "third-party" / "SKILL.md").is_file())
        backups = [p for p in agents_skills.iterdir() if p.name.startswith("boss.backup-")]
        self.assertEqual(len(backups), 1)
        self.assertTrue((backups[0] / "SKILL.md").is_file())

    def test_repo_self_is_recognized_before_migration(self) -> None:
        legacy_repo = self.home / ".agents" / "skills"
        create_skill(legacy_repo / "boss", "boss")
        self.assertEqual(harness_skills.inspect_projection(legacy_repo, legacy_repo), "repo-self")
        code, message = harness_skills.link_harness(
            harness_skills.get_harness("agents"),
            home=self.home,
            repo_root=legacy_repo,
            confirm=never_asked,
        )
        self.assertEqual(code, 0)
        self.assertIn("migrate-home", message)


if __name__ == "__main__":
    unittest.main()
