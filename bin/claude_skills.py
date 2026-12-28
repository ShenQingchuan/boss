#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""兼容层：保留 `boss link-claude-skills`，内部委托给 `harness_skills`。

新版统一通过 `boss link-skills` 管理所有 Harness 技能目录的精准入口投影
（`<skills_dir>/boss -> <repo_root>/boss`），不再把整个大仓库暴露给客户端。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from harness_skills import (
    create_dir_link as create_link,
    get_harness,
    inspect_projection,
    link_skills_dir,
    remove_dir_link as remove_link,
)
from link_utils import Confirm, tty_confirm

REPO_ROOT = Path(__file__).resolve().parents[1]
REPLACE_FLAG = "--replace-claude-skills"


def default_skills_dir() -> Path:
    return Path.home() / ".claude" / "skills"


def inspect(dest: Path, repo: Path = REPO_ROOT) -> str:
    """检查 ~/.claude/skills 的入口投影状态（委托给 harness_skills.inspect_projection）。"""
    return inspect_projection(dest, repo)


def link_claude_skills(
    dest: Path,
    repo: Path = REPO_ROOT,
    replace: bool = False,
    confirm: Confirm = tty_confirm,
) -> tuple[int, str]:
    """为 Claude Code 投影 `<dest>/boss -> <repo>/boss`，自动平滑升级旧版整仓软链。"""
    spec = get_harness("claude")
    return link_skills_dir(
        dest,
        label=spec.label,
        repo_root=repo,
        replace=replace,
        confirm=confirm,
        replace_hint_flag=REPLACE_FLAG,
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="boss link-claude-skills",
        description="（兼容命令，推荐使用 boss link-skills）为 ~/.claude/skills 投影 boss 单一入口。",
    )
    parser.add_argument(
        REPLACE_FLAG,
        "--replace",
        dest="replace",
        action="store_true",
        help="目标入口存在冲突时不再询问，备份后直接替换",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        code, message = link_claude_skills(default_skills_dir(), replace=args.replace)
    except OSError as exc:
        print(f"❌ 无法设置 Claude Code 技能目录: {exc}", file=sys.stderr)
        return 1
    print(message)
    return code


if __name__ == "__main__":
    sys.exit(main())
