#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""boss migrate-home：把 boss 仓库从旧位置（如 ~/.agents/skills）平滑迁至 ~/.boss。

迁移步骤（支持 --dry-run 预览）：
1. 识别旧目录中第三方工具放入的未跟踪平铺技能（如 ext-browser），迁出仓库后原样留回；
2. 将 boss 仓库整体移动到目标路径（默认 ~/.boss）；
3. 清理旧路径指向的 systemTargets 软链与 ~/.local/bin 中指向旧 .runtime 的软链；
4. 重新运行新位置下的 install.sh / install.ps1（自动刷新 boss 启动器、多 Harness 入口、
   SYSTEM.md、SessionStart 钩子与 .runtime 垫片）；
5. 若已配置 boss service 后台定时同步服务，自动按新路径重建并重启。
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

BIN_DIR = Path(__file__).resolve().parent
REPO_ROOT = BIN_DIR.parent
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

from harness_skills import DEFAULT_REPO_REL, project_harnesses, remove_dir_link, same_path  # noqa: E402
from link_utils import is_link, tty_confirm  # noqa: E402
from skill_boss_profiles import load_system_targets  # noqa: E402

# boss 自身可能生成但被 .gitignore 忽略的顶层目录/文件，必须随仓库一起迁走
BOSS_OWNED_TOP_LEVEL: frozenset[str] = frozenset(
    {
        ".DS_Store",
        ".git",
        ".githooks",
        ".github",
        ".gitignore",
        ".local",
        ".pytest_cache",
        ".runtime",
        "__pycache__",
        "AGENTS.md",
        "BOOTSTRAP.md",
        "LICENSE",
        "README.md",
        "assets",
        "bin",
        "boss",
        "completions",
        "config.example.json",
        "config.json",
        "install.cmd",
        "install.ps1",
        "install.sh",
        "node_modules",
        "plugins",
        "profiles",
        "registry",
        "skills-router",
        "sources.json",
        "sources.lock.json",
        "studio",
        "tests",
        "web",
    }
)


def _git_tracked_top_level(source: Path) -> set[str]:
    if not (source / ".git").exists():
        return set()
    res = subprocess.run(
        ["git", "-C", str(source), "ls-files", "-z"],
        capture_output=True,
        text=False,
    )
    if res.returncode != 0:
        return set()
    names: set[str] = set()
    for raw in res.stdout.split(b"\x00"):
        if not raw:
            continue
        rel = raw.decode("utf-8", errors="replace")
        names.add(rel.split("/", 1)[0])
    return names


def find_external_entries(source: Path) -> list[Path]:
    """识别 source 顶层中不属于 boss 仓库的第三方平铺目录/软链（例如 ext-browser）。"""
    tracked = _git_tracked_top_level(source)
    owned = tracked | BOSS_OWNED_TOP_LEVEL
    externals: list[Path] = []
    for entry in sorted(source.iterdir(), key=lambda p: p.name.lower()):
        if entry.name in owned:
            continue
        # 仅保留外部平铺技能目录或外部软链在原目录，其他普通文件随仓库一起走避免遗漏
        if is_link(entry) or (entry.is_dir() and (entry / "SKILL.md").is_file()):
            externals.append(entry)
    return externals


def _resolve_raw_link(link_path: Path) -> Path | None:
    if not link_path.is_symlink():
        return None
    raw = Path(os.readlink(link_path))
    if not raw.is_absolute():
        raw = (link_path.parent / raw).resolve(strict=False)
    return raw


def _path_under(path: Path, parent: Path) -> Path | None:
    try:
        return path.relative_to(parent)
    except ValueError:
        try:
            return path.resolve(strict=False).relative_to(parent.resolve(strict=False))
        except ValueError:
            return None


def find_symlinks_pointing_into(directory: Path, old_root: Path, new_root: Path) -> list[tuple[Path, Path, Path]]:
    """找出 directory 第一层中指向 old_root 内部的软链接，计算改写后的新目标。"""
    if not directory.is_dir():
        return []
    matches: list[tuple[Path, Path, Path]] = []
    for entry in sorted(directory.iterdir(), key=lambda p: p.name.lower()):
        raw = _resolve_raw_link(entry)
        if raw is None:
            continue
        rel = _path_under(raw, old_root)
        if rel is None:
            continue
        matches.append((entry, raw, new_root / rel))
    return matches


def rewrite_symlinks(matches: list[tuple[Path, Path, Path]]) -> list[str]:
    logs: list[str] = []
    for link_path, old_target, new_target in matches:
        link_path.unlink()
        os.symlink(new_target, link_path, target_is_directory=new_target.is_dir())
        logs.append(f"✓ 已更新软链: {link_path} → {new_target}（原: {old_target}）")
    return logs


def _unlink_stale_harness_links(home: Path, old_root: Path) -> list[str]:
    """清理仍整目录软链到旧仓库路径的 Harness 目录（如旧版 ~/.claude/skills -> ~/.agents/skills）。"""
    logs: list[str] = []
    for spec in project_harnesses():
        skills_dir = home / spec.skills_rel
        if not is_link(skills_dir):
            continue
        raw = _resolve_raw_link(skills_dir)
        if raw is not None and (raw == old_root or _path_under(raw, old_root) == Path(".")):
            remove_dir_link(skills_dir)
            logs.append(f"✓ 已解除旧版整仓软链（将升级为精准入口）: {skills_dir}")
    return logs


def _unlink_stale_system_targets(target_repo: Path, old_root: Path) -> list[str]:
    """清理指向旧仓库 .local/SYSTEM.md 的软链，使随后的 build-system-prompt 无提示重建。"""
    old_system = old_root / ".local" / "SYSTEM.md"
    logs: list[str] = []
    try:
        targets = load_system_targets(target_repo / "config.json")
    except ValueError:
        return logs

    for dest in targets:
        raw = _resolve_raw_link(dest)
        if raw is None:
            continue
        if _path_under(raw, old_root) is not None or raw == old_system:
            dest.unlink()
            logs.append(f"✓ 已清理旧系统上下文软链（将重建）: {dest}")
    return logs


def _detect_installed_sync_service(boss_bin: Path) -> bool:
    res = subprocess.run(
        [sys.executable, str(boss_bin), "service", "status", "--json"],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0 or not res.stdout.strip():
        return False
    try:
        payload = json.loads(res.stdout)
    except json.JSONDecodeError:
        return False
    if payload.get("installed"):
        return True
    sync_info = payload.get("sync")
    web_info = payload.get("web")
    return bool(
        (isinstance(sync_info, dict) and sync_info.get("installed"))
        or (isinstance(web_info, dict) and web_info.get("installed"))
    )


def _run_installer(target_repo: Path) -> tuple[bool, str]:
    if sys.platform.startswith("win"):
        ps1 = target_repo / "install.ps1"
        cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps1)]
    else:
        sh_script = target_repo / "install.sh"
        cmd = ["bash", str(sh_script)]
    res = subprocess.run(cmd, cwd=str(target_repo))
    if res.returncode != 0:
        return False, f"❌ 在新路径运行安装脚本失败（退出码 {res.returncode}），可手动进入 {target_repo} 重新安装"
    return True, f"✓ 已在新路径完成重装与全链路刷新: {target_repo}"


def migrate_home(
    source: Path = REPO_ROOT,
    target: Path | None = None,
    home: Path | None = None,
    dry_run: bool = False,
    run_install: bool = True,
    refresh_service: bool = True,
) -> tuple[int, list[str]]:
    base = home or Path.home()
    dest = (target or (base / DEFAULT_REPO_REL)).expanduser()
    src = source.expanduser().resolve()

    if same_path(src, dest):
        return 0, [f"✓ boss 仓库已位于目标路径: {dest}"]

    if dest.exists() or is_link(dest):
        return 1, [f"❌ 目标路径已存在，请先处理后再迁移: {dest}"]

    if not (src / "boss" / "SKILL.md").is_file() or not (src / "bin" / "boss").is_file():
        return 1, [f"❌ 源路径不是有效的 boss 仓库: {src}"]

    externals = find_external_entries(src)
    local_bin = base / ".local" / "bin"
    bin_links = find_symlinks_pointing_into(local_bin, src, dest)
    service_installed = refresh_service and _detect_installed_sync_service(src / "bin" / "boss")

    plan: list[str] = [
        f"📦 迁移计划: {src} → {dest}",
        f"  1. 移动 boss 仓库本体到 {dest}",
    ]
    if externals:
        names = "、".join(p.name for p in externals)
        plan.append(f"  2. 将外部平铺条目留在原目录 {src}：{names}")
    else:
        plan.append(f"  2. 重建干净目录 {src}（无外部平铺条目需要保留）")
    if bin_links:
        plan.append(f"  3. 更新 ~/.local/bin 中 {len(bin_links)} 条指向旧 .runtime 的软链：")
        for link_path, old_t, new_t in bin_links:
            plan.append(f"     - {link_path.name}: {old_t} → {new_t}")
    if run_install:
        plan.append(f"  4. 在 {dest} 运行安装脚本，刷新 boss 启动器、Harness 入口软链、SYSTEM.md、钩子与运行时")
    if service_installed:
        plan.append("  5. 重建并重启 boss service 后台定时同步服务")

    if dry_run:
        plan.append("")
        plan.append("（dry-run 预览模式，未修改任何文件）")
        return 0, plan

    logs = list(plan)
    logs.append("")

    dest.parent.mkdir(parents=True, exist_ok=True)
    # 避免当前工作目录位于源目录内部导致搬迁后 CWD 失效或 Windows 锁目录
    try:
        if _path_under(Path.cwd(), src) is not None:
            os.chdir(base)
    except OSError:
        pass
    shutil.move(str(src), str(dest))
    logs.append(f"✓ 已将 boss 仓库移至: {dest}")

    # 重建原目录并放回外部第三方平铺技能，避免误删或破坏外部工具
    src.mkdir(parents=True, exist_ok=True)
    for ext in externals:
        moved_ext = dest / ext.name
        if moved_ext.exists() or is_link(moved_ext):
            shutil.move(str(moved_ext), str(src / ext.name))
            logs.append(f"✓ 已将外部条目保留在原目录: {src / ext.name}")

    logs.extend(rewrite_symlinks(bin_links))
    logs.extend(_unlink_stale_harness_links(base, src))
    logs.extend(_unlink_stale_system_targets(dest, src))

    if run_install:
        ok, msg = _run_installer(dest)
        logs.append(msg)
        if not ok:
            return 1, logs

    if service_installed:
        res = subprocess.run([sys.executable, str(dest / "bin" / "boss"), "service", "restart"])
        if res.returncode == 0:
            logs.append("✓ 已按新路径重建并重启 boss service")
        else:
            logs.append("⚠️  boss service 重启失败，可稍后手动执行: boss service restart")

    logs.append("")
    logs.append(f"🎉 迁移完成！建议运行 `boss doctor --all` 复核（若当前终端停留在旧目录，请先 `cd {dest}`）。")
    return 0, logs


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="boss migrate-home",
        description="把 boss 仓库从旧位置（如 ~/.agents/skills）平滑迁移至 ~/.boss，并刷新全链路路径。",
    )
    parser.add_argument(
        "--to",
        dest="target",
        type=Path,
        default=None,
        help="目标仓库路径（默认 ~/.boss）",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅预览迁移计划，不修改任何文件",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="跳过交互确认直接执行迁移",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    target = args.target or (Path.home() / DEFAULT_REPO_REL)

    if not args.dry_run and not args.yes:
        if not same_path(REPO_ROOT, target):
            decision = tty_confirm(f"即将把 boss 仓库从 {REPO_ROOT} 迁移到 {target} 并重新安装刷新，继续吗？")
            if decision is None:
                print("⏭  未执行迁移：当前没有交互终端。确认无误后请加上 --yes 重新运行。")
                return 0
            if not decision:
                print("⏭  已取消迁移。")
                return 0

    try:
        code, logs = migrate_home(source=REPO_ROOT, target=target, dry_run=args.dry_run)
    except OSError as exc:
        print(f"❌ 迁移失败: {exc}", file=sys.stderr)
        return 1

    for line in logs:
        print(line, file=sys.stderr if code != 0 and line.startswith("❌") else sys.stdout)
    return code


if __name__ == "__main__":
    sys.exit(main())
