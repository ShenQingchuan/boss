#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""统一管理各 AI Harness 规范的技能目录投影与泄露检测。

职责边界：
- boss 仓库本体（默认 ~/.boss）只负责保存源码、运行时、技能注册表与配置；
- 各 Harness 规范目录（~/.agents/skills、~/.claude/skills 等）由本模块统一投影
  单一入口软链 `<skills_dir>/boss -> <repo_root>/boss`，其余目录只做平铺泄露监控。
"""

from __future__ import annotations

import argparse
import os
import sys
from dataclasses import dataclass
from pathlib import Path

from link_utils import Confirm, backup_path, is_link, points_to, tty_confirm

BIN_DIR = Path(__file__).resolve().parent
REPO_ROOT = BIN_DIR.parent
ROUTER_SKILL_NAME = "boss"
DEFAULT_REPO_REL = Path(".boss")
LEGACY_REPO_REL = Path(".agents/skills")
REPLACE_FLAG = "--replace"


@dataclass(frozen=True)
class HarnessSpec:
    id: str
    label: str
    skills_rel: Path
    detect_rel: Path | None  # None 表示始终存在/需维护（如 ~/.agents/skills）
    mode: str  # "project" | "monitor"


DEFAULT_HARNESSES: tuple[HarnessSpec, ...] = (
    HarnessSpec("agents", "通用规范 (~/.agents/skills)", Path(".agents/skills"), None, "project"),
    HarnessSpec("claude", "Claude Code (~/.claude/skills)", Path(".claude/skills"), Path(".claude"), "project"),
    HarnessSpec("antigravity", "Antigravity (~/.gemini/config/skills)", Path(".gemini/config/skills"), Path(".gemini/config"), "monitor"),
    HarnessSpec("pi", "Pi (~/.pi/agent/skills)", Path(".pi/agent/skills"), Path(".pi/agent"), "monitor"),
    HarnessSpec("codex", "Codex (~/.codex/skills)", Path(".codex/skills"), Path(".codex"), "monitor"),
    HarnessSpec("cursor", "Cursor (~/.cursor/skills)", Path(".cursor/skills"), Path(".cursor"), "monitor"),
)


def same_path(a: Path, b: Path) -> bool:
    try:
        return a.resolve() == b.resolve()
    except OSError:
        return False


def create_dir_link(dest: Path, target: Path) -> None:
    """优先创建目录软链接；Windows 无权限时退回目录联接（无需管理员）。"""
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.symlink(target, dest, target_is_directory=True)
    except OSError:
        if not sys.platform.startswith("win"):
            raise
        import _winapi

        _winapi.CreateJunction(str(target), str(dest))


def remove_dir_link(dest: Path) -> None:
    if dest.is_symlink():
        dest.unlink()
    else:
        os.rmdir(dest)


def read_link_target(dest: Path) -> str:
    if dest.is_symlink():
        return os.readlink(dest)
    return os.path.realpath(dest)


def harness_present(spec: HarnessSpec, home: Path) -> bool:
    if spec.detect_rel is None:
        return True
    skills_dir = home / spec.skills_rel
    detect_root = home / spec.detect_rel
    return detect_root.exists() or skills_dir.exists() or is_link(skills_dir)


def project_harnesses() -> tuple[HarnessSpec, ...]:
    return tuple(spec for spec in DEFAULT_HARNESSES if spec.mode == "project")


def get_harness(harness_id: str) -> HarnessSpec:
    for spec in DEFAULT_HARNESSES:
        if spec.id == harness_id:
            return spec
    raise ValueError(f"未知的 Harness: {harness_id}")


def find_exposed_skills(directory: Path) -> list[Path]:
    """扫描目录第一层（跟随软链接），找出所有包含 SKILL.md 的技能条目。"""
    if not directory.exists() or not directory.is_dir():
        return []
    found: list[Path] = []
    try:
        entries = sorted(directory.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return []
    for entry in entries:
        if entry.name.startswith("."):
            continue
        try:
            if entry.is_dir() and (entry / "SKILL.md").is_file():
                found.append(entry)
        except OSError:
            continue
    return found


def find_broken_links(directory: Path) -> list[Path]:
    """扫描目录第一层中目标已失效的非隐藏软链接。"""
    if not directory.exists() or not directory.is_dir():
        return []
    broken: list[Path] = []
    try:
        entries = sorted(directory.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return []
    for entry in entries:
        if entry.name.startswith("."):
            continue
        if is_link(entry) and not entry.exists():
            broken.append(entry)
    return broken


def inspect_projection(skills_dir: Path, repo_root: Path = REPO_ROOT) -> str:
    """检查投影目录状态。

    返回值之一：
    - repo-self: skills_dir 本身就是 boss 仓库（未迁移的旧布局）
    - legacy-repo-link: skills_dir 整个目录是软链指向 repo_root（旧版整仓软链）
    - foreign-dir-link: skills_dir 整个目录是软链指向其他位置
    - not-dir: skills_dir 是普通文件而非目录
    - linked: skills_dir 是普通目录，且 skills_dir/boss 指向 repo_root/boss
    - missing-entry: skills_dir 不存在或缺少 boss 子条目
    - foreign-entry-link: skills_dir/boss 是软链但指向其他位置
    - occupied-entry: skills_dir/boss 已存在且不是软链
    """
    router_dir = repo_root / ROUTER_SKILL_NAME

    if is_link(skills_dir):
        if skills_dir.exists() and points_to(skills_dir, repo_root):
            return "legacy-repo-link"
        return "foreign-dir-link"

    if not skills_dir.exists():
        return "missing-entry"

    if not skills_dir.is_dir():
        return "not-dir"

    if same_path(skills_dir, repo_root):
        return "repo-self"

    entry = skills_dir / ROUTER_SKILL_NAME
    if is_link(entry):
        if entry.exists() and points_to(entry, router_dir):
            return "linked"
        return "foreign-entry-link"

    if not entry.exists():
        return "missing-entry"

    return "occupied-entry"


def link_skills_dir(
    skills_dir: Path,
    label: str,
    repo_root: Path = REPO_ROOT,
    replace: bool = False,
    confirm: Confirm = tty_confirm,
    replace_hint_flag: str = REPLACE_FLAG,
) -> tuple[int, str]:
    """确保 skills_dir/boss 指向 repo_root/boss；冲突时询问并备份，绝不静默删文件。"""
    router_dir = repo_root / ROUTER_SKILL_NAME
    if not (router_dir / "SKILL.md").is_file():
        return 1, f"❌ 缺少入口技能目录: {router_dir}"

    entry = skills_dir / ROUTER_SKILL_NAME
    state = inspect_projection(skills_dir, repo_root)

    if state == "repo-self":
        return 0, f"✓ {label} 当前即为 boss 仓库本身（可运行 boss migrate-home 迁至 ~/.boss）"

    if state == "linked":
        return 0, f"✓ {label} 已接入 boss 单一入口: {entry}"

    if state == "legacy-repo-link":
        remove_dir_link(skills_dir)
        skills_dir.mkdir(parents=True, exist_ok=True)
        create_dir_link(entry, router_dir)
        return 0, f"✓ 已将 {label} 从旧版整仓软链升级为精准入口: {entry} → {router_dir}"

    if state == "missing-entry":
        skills_dir.mkdir(parents=True, exist_ok=True)
        create_dir_link(entry, router_dir)
        return 0, f"✓ 已为 {label} 接入 boss 入口: {entry} → {router_dir}"

    if state == "foreign-dir-link":
        current = read_link_target(skills_dir)
        question = f"⚠️  {skills_dir} 当前是指向 {current} 的整目录链接，改为独立目录并接入 boss 入口吗？"
    elif state == "not-dir":
        question = f"⚠️  {skills_dir} 当前是文件而非目录，先移到同级备份再创建目录并接入 boss 入口吗？"
    elif state == "foreign-entry-link":
        current = read_link_target(entry)
        question = f"⚠️  {entry} 当前是指向 {current} 的链接，替换为指向 {router_dir} 吗？"
    else:  # occupied-entry
        question = f"⚠️  {entry} 已有内容。替换前会先把它移到同级备份目录，再接入 boss 入口，继续吗？"

    if not replace:
        decision = confirm(question)
        if decision is None:
            return 0, (
                f"⏭  未替换 {skills_dir}：当前没有交互终端。"
                f"需要替换时重新运行并加上 {replace_hint_flag}"
            )
        if not decision:
            return 0, f"⏭  已保留现有的 {skills_dir}，{label} 暂未接入 boss 入口"

    if state == "foreign-dir-link":
        remove_dir_link(skills_dir)
        skills_dir.mkdir(parents=True, exist_ok=True)
        create_dir_link(entry, router_dir)
        return 0, f"✓ 已将 {skills_dir} 改为独立目录并接入 boss 入口: {entry} → {router_dir}"

    if state == "not-dir":
        backup = backup_path(skills_dir)
        os.replace(skills_dir, backup)
        skills_dir.mkdir(parents=True, exist_ok=True)
        create_dir_link(entry, router_dir)
        return 0, f"✓ 已将原文件移到 {backup}，并接入 boss 入口: {entry} → {router_dir}"

    if state == "foreign-entry-link":
        remove_dir_link(entry)
        create_dir_link(entry, router_dir)
        return 0, f"✓ 已将 {entry} 改为指向 {router_dir}"

    backup = backup_path(entry)
    os.replace(entry, backup)
    create_dir_link(entry, router_dir)
    return 0, f"✓ 已将原 {entry.name} 移到 {backup}，并接入 boss 入口: {entry} → {router_dir}"


def link_harness(
    spec: HarnessSpec,
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
    replace: bool = False,
    confirm: Confirm = tty_confirm,
    force_present: bool = False,
) -> tuple[int, str]:
    base = home or Path.home()
    if not force_present and not harness_present(spec, base):
        return 0, f"⏭  跳过 {spec.label}：未检测到该客户端目录"
    return link_skills_dir(
        base / spec.skills_rel,
        label=spec.label,
        repo_root=repo_root,
        replace=replace,
        confirm=confirm,
    )


def link_all_harnesses(
    harness: str = "all",
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
    replace: bool = False,
    confirm: Confirm = tty_confirm,
) -> tuple[int, list[str]]:
    targets = project_harnesses() if harness == "all" else (get_harness(harness),)
    explicit_single = harness != "all"
    messages: list[str] = []
    exit_code = 0
    for spec in targets:
        code, message = link_harness(
            spec,
            home=home,
            repo_root=repo_root,
            replace=replace,
            confirm=confirm,
            force_present=explicit_single,
        )
        messages.append(message)
        if code != 0:
            exit_code = code
    return exit_code, messages


def build_parser() -> argparse.ArgumentParser:
    choices = ("all", *(spec.id for spec in project_harnesses()))
    parser = argparse.ArgumentParser(
        prog="boss link-skills",
        description="为本机各 Harness 技能目录投影 boss 单一入口软链（<skills_dir>/boss -> <repo>/boss）。",
    )
    parser.add_argument(
        "--harness",
        choices=choices,
        default="all",
        help="指定目标 Harness（默认 all，自动处理 ~/.agents/skills 及已安装的客户端）",
    )
    parser.add_argument(
        "--replace",
        "--replace-skills",
        "--replace-claude-skills",
        dest="replace",
        action="store_true",
        help="目标入口或目录存在冲突时不再询问，备份后直接替换",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        code, messages = link_all_harnesses(harness=args.harness, replace=args.replace)
    except OSError as exc:
        print(f"❌ 无法设置 Harness 技能入口: {exc}", file=sys.stderr)
        return 1
    for message in messages:
        print(message, file=sys.stderr if code != 0 and message.startswith("❌") else sys.stdout)
    return code


if __name__ == "__main__":
    sys.exit(main())
