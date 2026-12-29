#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""boss 综合健康自检（boss doctor）。

- 默认模式 (`boss doctor`)：
  1. 检查 boss 仓库本体及各 AI Harness 技能目录是否遵守「单一入口投影 + 零平铺泄露」原则；
  2. 检查 Claude Code / Antigravity 是否已正确注入指向当前仓库的 SessionStart 钩子。
- 技能检查模式 (`boss doctor -s` / `--skill`)：
  检查技能 frontmatter 规范、手写技能 Markdown 死链、锚点与 `/技能名` 引用。
- 全面模式 (`boss doctor --all`)：
  同时执行环境自检与技能健康检查。
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

BIN_DIR = Path(__file__).resolve().parent
REPO_ROOT = BIN_DIR.parent
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import antigravity_plugin  # noqa: E402
import client_hooks  # noqa: E402
import harness_skills  # noqa: E402
import skill_doctor  # noqa: E402
from harness_skills import (  # noqa: E402
    DEFAULT_HARNESSES,
    DEFAULT_REPO_REL,
    LEGACY_REPO_REL,
    ROUTER_SKILL_NAME,
    HarnessSpec,
    find_broken_links,
    find_exposed_skills,
    harness_present,
    inspect_projection,
    read_link_target,
    same_path,
)
from link_utils import is_link, points_to  # noqa: E402


@dataclass(frozen=True)
class EnvIssue:
    level: str  # "error" | "warning"
    category: str  # "skills" | "hooks"
    target: str
    message: str
    fix: str = ""


@dataclass(frozen=True)
class CheckItem:
    category: str  # "skills" | "hooks"
    target: str
    ok: bool
    message: str
    fix: str = ""
    level: str = "ok"  # "ok" | "warning" | "error"


def _format_names(entries: list[Path], limit: int = 5) -> str:
    names = [entry.name for entry in entries]
    if len(names) <= limit:
        return "、".join(names)
    shown = "、".join(names[:limit])
    return f"{shown} 等 {len(names)} 个"


def _repo_label(repo_root: Path, home: Path) -> str:
    if same_path(repo_root, home / DEFAULT_REPO_REL):
        return "boss 仓库 (~/.boss)"
    if same_path(repo_root, home / LEGACY_REPO_REL):
        return "boss 仓库 (~/.agents/skills)"
    return f"boss 仓库 ({repo_root})"


def _check_project_harness(
    spec: HarnessSpec,
    home: Path,
    repo_root: Path,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    items: list[CheckItem] = []
    issues: list[EnvIssue] = []
    skills_dir = home / spec.skills_rel
    router_dir = repo_root / ROUTER_SKILL_NAME
    state = inspect_projection(skills_dir, repo_root)

    if state == "repo-self":
        # 仓库尚未从 ~/.agents/skills 迁移，仓库检查段已覆盖它，此处不再重复报
        return items, issues

    if state == "linked":
        leaked = [entry for entry in find_exposed_skills(skills_dir) if not same_path(entry, router_dir)]
        if leaked:
            msg = f"已接入 boss，但发现 {len(leaked)} 个平铺技能泄露：{_format_names(leaked)}"
            fix = "移除多余平铺技能，或收纳到 ~/.boss/profiles/<name>/registry/skills/"
            items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
            issues.append(EnvIssue("error", "skills", spec.label, msg, fix))
        else:
            items.append(CheckItem("skills", spec.label, True, "已投影单一入口 boss，无平铺泄露"))
    elif state == "legacy-repo-link":
        msg = "仍为旧版整仓软链（会把仓库工程文件一并暴露给客户端）"
        fix = f"boss link-skills --harness {spec.id}"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "warning"))
        issues.append(EnvIssue("warning", "skills", spec.label, msg, fix))
    elif state == "missing-entry":
        leaked = [entry for entry in find_exposed_skills(skills_dir) if not same_path(entry, router_dir)]
        suffix = f"，且存在平铺技能泄露：{_format_names(leaked)}" if leaked else ""
        msg = f"尚未投影 boss 入口{suffix}"
        fix = f"boss link-skills --harness {spec.id}"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", spec.label, msg, fix))
    elif state == "foreign-dir-link":
        target = read_link_target(skills_dir)
        leaked = find_exposed_skills(skills_dir)
        suffix = f"，且暴露了平铺技能：{_format_names(leaked)}" if leaked else ""
        msg = f"整目录指向其他位置 ({target}) 而非独立目录{suffix}"
        fix = f"boss link-skills --harness {spec.id} --replace"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", spec.label, msg, fix))
    elif state == "not-dir":
        msg = "目标路径是普通文件而非目录，无法投影 boss 入口"
        fix = f"boss link-skills --harness {spec.id} --replace"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", spec.label, msg, fix))
    elif state == "foreign-entry-link":
        entry = skills_dir / ROUTER_SKILL_NAME
        target = read_link_target(entry)
        msg = f"boss 入口软链指向其他位置 ({target}) 而非当前仓库"
        fix = f"boss link-skills --harness {spec.id} --replace"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", spec.label, msg, fix))
    else:  # occupied-entry
        msg = "目录中已存在非软链的 boss 同名条目，未能接入当前仓库"
        fix = f"boss link-skills --harness {spec.id} --replace"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", spec.label, msg, fix))

    return items, issues


def _check_monitor_harness(
    spec: HarnessSpec,
    home: Path,
    repo_root: Path,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    items: list[CheckItem] = []
    issues: list[EnvIssue] = []
    skills_dir = home / spec.skills_rel
    router_dir = repo_root / ROUTER_SKILL_NAME

    if not skills_dir.exists() and not is_link(skills_dir):
        return items, issues

    if is_link(skills_dir) and skills_dir.exists() and points_to(skills_dir, repo_root):
        items.append(CheckItem("skills", spec.label, True, "已软链到 boss 仓库（单一入口）"))
        return items, issues

    leaked = [entry for entry in find_exposed_skills(skills_dir) if not same_path(entry, router_dir)]
    broken = find_broken_links(skills_dir)
    if leaked:
        msg = f"发现 {len(leaked)} 个平铺技能泄露：{_format_names(leaked)}"
        fix = "移除该目录中的平铺技能，改由 boss 统一按需路由"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", spec.label, msg, fix))
    elif broken:
        msg = f"存在 {len(broken)} 条已失效的悬空软链：{_format_names(broken)}"
        fix = f"可清理 {skills_dir} 中的失效软链"
        items.append(CheckItem("skills", spec.label, False, msg, fix, "warning"))
        issues.append(EnvIssue("warning", "skills", spec.label, msg, fix))
    else:
        items.append(CheckItem("skills", spec.label, True, "无平铺技能泄露"))

    return items, issues


def check_skill_directories(
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    """检查 boss 仓库本体与全部 Harness 技能目录。"""
    base = home or Path.home()
    items: list[CheckItem] = []
    issues: list[EnvIssue] = []

    # 1. boss 仓库本体健康检查
    repo_label = _repo_label(repo_root, base)
    exposed = find_exposed_skills(repo_root)
    exposed_names = {entry.name for entry in exposed}
    extra = [entry for entry in exposed if entry.name != ROUTER_SKILL_NAME]
    is_legacy_location = same_path(repo_root, base / LEGACY_REPO_REL)

    if ROUTER_SKILL_NAME not in exposed_names:
        msg = f"缺少入口技能 {ROUTER_SKILL_NAME}/SKILL.md"
        items.append(CheckItem("skills", repo_label, False, msg, "", "error"))
        issues.append(EnvIssue("error", "skills", repo_label, msg))
    elif extra:
        msg = f"暴露了多余的平铺技能：{_format_names(extra)}（应仅保留 {ROUTER_SKILL_NAME}）"
        fix = "移除多余目录/软链接；如需保留请收纳到 profiles/<name>/registry/skills/"
        items.append(CheckItem("skills", repo_label, False, msg, fix, "error"))
        issues.append(EnvIssue("error", "skills", repo_label, msg, fix))
    elif is_legacy_location:
        msg = "仓库仍位于公共目录 ~/.agents/skills，建议迁至独立目录 ~/.boss 避免第三方工具污染"
        fix = "boss migrate-home"
        items.append(CheckItem("skills", repo_label, False, msg, fix, "warning"))
        issues.append(EnvIssue("warning", "skills", repo_label, msg, fix))
    else:
        items.append(CheckItem("skills", repo_label, True, f"结构干净，仅暴露单一入口 {ROUTER_SKILL_NAME}"))

    # 2. 各 Harness 技能目录检查（统一数据源）
    for spec in DEFAULT_HARNESSES:
        if spec.mode == "project":
            if not harness_present(spec, base):
                continue
            h_items, h_issues = _check_project_harness(spec, base, repo_root)
        else:
            h_items, h_issues = _check_monitor_harness(spec, base, repo_root)
        items.extend(h_items)
        issues.extend(h_issues)

    return items, issues


def detect_skill_leaks(
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
) -> list[EnvIssue]:
    """供 SessionStart 钩子调用的快速检测入口（仅告警 error 级阻塞异常）。"""
    _, issues = check_skill_directories(home=home, repo_root=repo_root)
    return [issue for issue in issues if issue.level == "error"]


def check_client_hooks(
    home: Path | None = None,
    hook_script: Path = client_hooks.HOOK_SCRIPT,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    """检查各已安装 AI 客户端是否已注入指向当前仓库的 SessionStart 钩子。"""
    items: list[CheckItem] = []
    issues: list[EnvIssue] = []

    for status in client_hooks.inspect_all_hooks(home=home, hook_script=hook_script):
        if status.state == "not-installed":
            continue
        label = f"{status.label} ({status.config_path})"
        if status.state == "installed":
            items.append(CheckItem("hooks", label, True, status.detail))
        else:
            fix = "boss install-hooks"
            items.append(CheckItem("hooks", label, False, status.detail, fix, "error"))
            issues.append(EnvIssue("error", "hooks", label, status.detail, fix))

    return items, issues


def check_antigravity_plugin(
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    """检查 ~/.gemini/config/plugins/boss 插件状态（与 hooks.json 共存检查）。"""
    status = antigravity_plugin.inspect_plugin(home=home, repo_root=repo_root)
    if status.state == "not-installed":
        return [], []
    label = f"Antigravity Boss 插件 ({status.plugin_dir})"
    if status.state == "installed":
        return [CheckItem("plugin", label, True, status.detail)], []
    level = "warning" if status.state in ("missing", "disabled") else "error"
    return (
        [CheckItem("plugin", label, False, status.detail, status.fix, level)],
        [EnvIssue(level, "plugin", label, status.detail, status.fix)],
    )


def _read_web_service_port(repo_root: Path) -> tuple[str, int] | None:
    """若已配置 Boss Web 守护服务，返回 (host, port)；未配置返回 None。"""
    local_dir = repo_root / ".local"
    for filename in ("web-service-runtime.json", "web-service.json"):
        cfg_path = local_dir / filename
        if not cfg_path.is_file():
            continue
        try:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(data, dict) and isinstance(data.get("port"), int):
            host = str(data.get("host") or "127.0.0.1")
            return host, data["port"]
    return None


def check_web_daemon(
    repo_root: Path = REPO_ROOT,
    timeout: float = 1.5,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    """检查 Boss Web 守护服务健康状态（未配置时跳过，异常时仅报 warning）。"""
    target = _read_web_service_port(repo_root)
    if target is None:
        return [], []
    host, port = target
    url = f"http://{host}:{port}/api/health"
    label = f"Boss Web ({host}:{port})"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            if resp.status == 200:
                payload = json.loads(resp.read().decode("utf-8", errors="replace"))
                if isinstance(payload, dict) and payload.get("ok"):
                    return [CheckItem("web", label, True, f"运行正常 (pid={payload.get('pid', '?')}, workspaces={payload.get('workspaceCount', 0)})")], []
    except (OSError, urllib.error.URLError, json.JSONDecodeError, ValueError) as exc:
        msg = f"已配置但健康检查未通过（{exc}）"
        fix = "boss service status web"
        return (
            [CheckItem("web", label, False, msg, fix, "warning")],
            [EnvIssue("warning", "web", label, msg, fix)],
        )
    msg = "已配置但 /api/health 返回非预期响应"
    fix = "boss service status web"
    return (
        [CheckItem("web", label, False, msg, fix, "warning")],
        [EnvIssue("warning", "web", label, msg, fix)],
    )


def diagnose_environment(
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
    hook_script: Path = client_hooks.HOOK_SCRIPT,
) -> tuple[list[CheckItem], list[EnvIssue]]:
    skill_items, skill_issues = check_skill_directories(home=home, repo_root=repo_root)
    hook_items, hook_issues = check_client_hooks(home=home, hook_script=hook_script)
    plugin_items, plugin_issues = check_antigravity_plugin(home=home, repo_root=repo_root)
    web_items, web_issues = check_web_daemon(repo_root=repo_root)
    return (
        skill_items + hook_items + plugin_items + web_items,
        skill_issues + hook_issues + plugin_issues + web_issues,
    )


def _item_icon(item: CheckItem) -> str:
    if item.ok:
        return "✓"
    return "⚠️" if item.level == "warning" else "❌"


def render_environment(items: list[CheckItem], issues: list[EnvIssue]) -> list[str]:
    lines = ["🩺 boss 环境自检"]

    skill_items = [item for item in items if item.category == "skills"]
    hook_items = [item for item in items if item.category == "hooks"]
    plugin_items = [item for item in items if item.category == "plugin"]
    web_items = [item for item in items if item.category == "web"]

    lines.append("")
    lines.append("1. 仓库与 Harness 技能目录（单一入口监控）")
    for item in skill_items:
        lines.append(f"  {_item_icon(item)} {item.target}: {item.message}")
        if not item.ok and item.fix:
            lines.append(f"     修复建议：{item.fix}")

    lines.append("")
    lines.append("2. 客户端 SessionStart 钩子")
    if not hook_items:
        lines.append("  ⏭  未检测到支持 SessionStart 钩子的客户端（Claude Code / Antigravity）")
    else:
        for item in hook_items:
            lines.append(f"  {_item_icon(item)} {item.target}: {item.message}")
            if not item.ok and item.fix:
                lines.append(f"     修复建议：{item.fix}")

    lines.append("")
    lines.append("3. Antigravity Boss 插件")
    if not plugin_items:
        lines.append("  ⏭  未检测到 ~/.gemini/config 目录")
    else:
        for item in plugin_items:
            lines.append(f"  {_item_icon(item)} {item.target}: {item.message}")
            if not item.ok and item.fix:
                lines.append(f"     修复建议：{item.fix}")

    lines.append("")
    lines.append("4. Boss Web 守护服务")
    if not web_items:
        lines.append("  ⏭  尚未配置后台 Boss Web 服务（可按需运行 boss service start web）")
    else:
        for item in web_items:
            lines.append(f"  {_item_icon(item)} {item.target}: {item.message}")
            if not item.ok and item.fix:
                lines.append(f"     修复建议：{item.fix}")

    lines.append("")
    errors = sum(issue.level == "error" for issue in issues)
    warnings = len(issues) - errors
    if not issues:
        lines.append("✓ 环境健康，未发现问题")
    else:
        lines.append(f"结果：{errors} 个错误，{warnings} 个警告")
    return lines


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="boss doctor",
        description="boss 综合自检：默认检查平铺技能泄露与客户端钩子；传 -s/--skill 检查技能规范与死链。",
    )
    parser.add_argument(
        "-s",
        "--skill",
        action="store_true",
        help="执行技能健康检查（frontmatter 规范、Markdown 死链、锚点与 /技能名 引用）",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="同时执行环境自检与技能健康检查",
    )
    parser.add_argument(
        "--include-synced",
        action="store_true",
        help="配合 -s/--skill 或 --all：同步来的技能也做链接检查",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="有警告时也以非零退出码结束",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    run_env = args.all or not args.skill
    run_skills = args.all or args.skill

    exit_code = 0

    if run_env:
        items, issues = diagnose_environment()
        for line in render_environment(items, issues):
            print(line)
        has_errors = any(issue.level == "error" for issue in issues)
        if has_errors or (args.strict and issues):
            exit_code = 1

    if run_skills:
        if run_env:
            print("")
        skill_argv: list[str] = []
        if args.include_synced:
            skill_argv.append("--include-synced")
        if args.strict:
            skill_argv.append("--strict")
        skill_code = skill_doctor.main(skill_argv)
        if skill_code != 0:
            exit_code = 1

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
