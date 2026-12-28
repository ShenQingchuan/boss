#!/usr/bin/env python3
# -*- coding: utf-8 -*-

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
BIN_DIR = REPO_ROOT / "bin"
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import migrate_home


def create_skill(directory: Path, name: str) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: 测试技能\n---\n\n# {name}\n",
        encoding="utf-8",
    )


class MigrateHomeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name).resolve()
        self.old_repo = self.home / ".agents" / "skills"
        self.new_repo = self.home / ".boss"

        create_skill(self.old_repo / "boss", "boss")
        (self.old_repo / "bin").mkdir(parents=True)
        (self.old_repo / "bin" / "boss").write_text("#!/usr/bin/env python3\n", encoding="utf-8")
        (self.old_repo / ".local").mkdir(parents=True)
        (self.old_repo / ".local" / "SYSTEM.md").write_text("sys\n", encoding="utf-8")
        (self.old_repo / ".runtime" / "bin").mkdir(parents=True)
        (self.old_repo / ".runtime" / "bin" / "tool").write_text("bin\n", encoding="utf-8")
        (self.old_repo / "config.json").write_text(
            json.dumps({"activeProfiles": [], "systemTargets": []}),
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_dry_run_makes_no_filesystem_changes(self) -> None:
        external = self.home / "ext" / "ext-browser"
        create_skill(external, "ext-browser")
        os.symlink(external, self.old_repo / "ext-browser", target_is_directory=True)

        code, logs = migrate_home.migrate_home(
            source=self.old_repo,
            target=self.new_repo,
            home=self.home,
            dry_run=True,
            run_install=False,
            refresh_service=False,
        )
        self.assertEqual(code, 0)
        self.assertTrue(any("dry-run" in line for line in logs))
        self.assertTrue(any("ext-browser" in line for line in logs))
        self.assertTrue(self.old_repo.exists())
        self.assertFalse(self.new_repo.exists())

    def test_migrates_repo_preserves_external_entries_and_rewrites_local_bin_links(self) -> None:
        # 外部第三方技能软链与平铺目录
        external = self.home / "ext" / "ext-browser"
        create_skill(external, "ext-browser")
        os.symlink(external, self.old_repo / "ext-browser", target_is_directory=True)
        create_skill(self.old_repo / "third-party-skill", "third-party-skill")

        # ~/.local/bin 下指向旧 .runtime 的软链
        local_bin = self.home / ".local" / "bin"
        local_bin.mkdir(parents=True)
        tool_link = local_bin / "my-tool"
        os.symlink(self.old_repo / ".runtime" / "bin" / "tool", tool_link)

        # ~/.claude/skills 曾整目录软链指向旧仓库
        claude_skills = self.home / ".claude" / "skills"
        claude_skills.parent.mkdir(parents=True)
        os.symlink(self.old_repo, claude_skills, target_is_directory=True)

        code, logs = migrate_home.migrate_home(
            source=self.old_repo,
            target=self.new_repo,
            home=self.home,
            dry_run=False,
            run_install=False,
            refresh_service=False,
        )
        self.assertEqual(code, 0, "\n".join(logs))

        # 旧版整仓软链已解除，供安装脚本直接升级为精准入口
        self.assertFalse(claude_skills.is_symlink())
        self.assertFalse(claude_skills.exists())

        # 仓库本体已迁到 ~/.boss，且干净不包含第三方条目
        self.assertTrue((self.new_repo / "boss" / "SKILL.md").is_file())
        self.assertFalse((self.new_repo / "ext-browser").exists())
        self.assertFalse((self.new_repo / "third-party-skill").exists())

        # 第三方条目保留在原 ~/.agents/skills 目录中
        self.assertTrue((self.old_repo / "ext-browser").is_symlink())
        self.assertTrue((self.old_repo / "third-party-skill" / "SKILL.md").is_file())

        # ~/.local/bin 软链已自动更新到 ~/.boss/.runtime
        self.assertEqual(
            Path(os.readlink(tool_link)),
            self.new_repo / ".runtime" / "bin" / "tool",
        )

    def test_refuses_when_target_already_exists(self) -> None:
        self.new_repo.mkdir()
        code, logs = migrate_home.migrate_home(
            source=self.old_repo,
            target=self.new_repo,
            home=self.home,
            run_install=False,
            refresh_service=False,
        )
        self.assertEqual(code, 1)
        self.assertTrue(any("目标路径已存在" in line for line in logs))


if __name__ == "__main__":
    unittest.main()
