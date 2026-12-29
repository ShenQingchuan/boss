#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为 Antigravity 安装、卸载与检查 Boss 插件（~/.gemini/config/plugins/boss）。

与 boss install-hooks（~/.gemini/config/hooks.json）完全共存、互不冲突：
- 全局 hooks.json 使用 "boss-session-start" 键；
- 插件 hooks.json 使用 "boss-artifacts-comments" 键；
- 插件目录内绝不创建 skills/，严守单一入口路由与零平铺技能泄露原则。
"""

from __future__ import annotations

import argparse
import json
import shlex
import shutil
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

BIN_DIR = Path(__file__).resolve().parent
REPO_ROOT = BIN_DIR.parent
if str(BIN_DIR) not in sys.path:
    sys.path.insert(0, str(BIN_DIR))

import boss_runtime  # noqa: E402
import client_hooks  # noqa: E402

PLUGIN_NAME = "boss"
MCP_SERVER_KEY = "boss-artifacts"
PLUGIN_HOOK_KEY = "boss-artifacts-comments"
PLUGIN_HOOK_EVENTS = ("SessionStart", "PreInvocation", "Stop")
PLUGIN_HOOK_TIMEOUT = 30
CLI_ENTRY_REL = Path("web") / "dist" / "boss-artifacts.mjs"
PLUGIN_TEMPLATE_REL = Path("plugins") / "antigravity" / "plugin.json"
LOGO_SOURCE_REL = Path("assets") / "logo-256.png"


@dataclass(frozen=True)
class PluginStatus:
    state: str  # "not-installed" | "installed" | "missing" | "stale" | "broken" | "disabled" | "invalid"
    plugin_dir: Path
    detail: str
    fix: str = ""


def antigravity_config_dir(home: Path | None = None) -> Path:
    return (home or Path.home()) / ".gemini" / "config"


def plugin_install_dir(home: Path | None = None) -> Path:
    return antigravity_config_dir(home) / "plugins" / PLUGIN_NAME


def resolve_node_executable(
    repo_root: Path = REPO_ROOT,
    platform: str | None = None,
) -> Path | None:
    """优先返回 .runtime 下原生 node 可执行文件，否则委托 boss_runtime。"""
    plat = sys.platform if platform is None else platform
    native_candidates = (
        [repo_root / ".runtime" / "node" / "node.exe"]
        if plat.startswith("win")
        else [repo_root / ".runtime" / "node" / "bin" / "node"]
    )
    for candidate in native_candidates:
        if candidate.is_file():
            return candidate
    try:
        return boss_runtime.resolve_runtime_executable("node", root_dir=repo_root, platform=plat)
    except boss_runtime.RuntimeUnavailableError:
        return None


def _cli_entry_path(repo_root: Path = REPO_ROOT) -> Path:
    return repo_root / CLI_ENTRY_REL


def _format_hook_command(node_exe: Path, cli_entry: Path, event: str, platform: str | None = None) -> str:
    plat = sys.platform if platform is None else platform
    if plat.startswith("win"):
        return f'"{node_exe}" "{cli_entry}" hook {event} --harness antigravity'
    return (
        f"{shlex.quote(str(node_exe))} {shlex.quote(str(cli_entry))} "
        f"hook {shlex.quote(event)} --harness antigravity"
    )


def build_mcp_config(node_exe: Path, repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    cli_entry = _cli_entry_path(repo_root)
    return {
        "mcpServers": {
            MCP_SERVER_KEY: {
                "command": str(node_exe),
                "args": [str(cli_entry), "mcp", "--harness", "antigravity"],
                "env": {"BOSS_ROOT": str(repo_root)},
            }
        }
    }


def build_hooks_config(
    node_exe: Path,
    repo_root: Path = REPO_ROOT,
    platform: str | None = None,
) -> dict[str, Any]:
    cli_entry = _cli_entry_path(repo_root)
    return {
        PLUGIN_HOOK_KEY: {
            event: [
                {
                    "type": "command",
                    "command": _format_hook_command(node_exe, cli_entry, event, platform=platform),
                    "timeout": PLUGIN_HOOK_TIMEOUT,
                }
            ]
            for event in PLUGIN_HOOK_EVENTS
        }
    }


def _load_json_dict(path: Path) -> tuple[dict[str, Any] | None, str | None]:
    try:
        raw = path.read_text(encoding="utf-8")
        data = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        return None, f"无法解析 {path.name}（{exc}）"
    if not isinstance(data, dict):
        return None, f"{path.name} 顶层必须是 JSON 对象"
    return data, None


def _write_json_dict(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _is_under_root(target: Path, root: Path) -> bool:
    try:
        target.resolve(strict=False).relative_to(root.resolve(strict=False))
        return True
    except ValueError:
        return False


def _extract_tokens(command: str) -> list[str] | None:
    try:
        return shlex.split(command, posix=not sys.platform.startswith("win"))
    except ValueError:
        return None


def _is_plugin_disabled(config_dir: Path) -> bool:
    cfg_path = config_dir / "config.json"
    if not cfg_path.is_file():
        return False
    data, error = _load_json_dict(cfg_path)
    if error or data is None:
        return False
    plugins = data.get("plugins")
    boss_cfg = plugins.get(PLUGIN_NAME) if isinstance(plugins, dict) else None
    return isinstance(boss_cfg, dict) and boss_cfg.get("enabled") is False


def _inspect_mcp_config(plugin_dir: Path, repo_root: Path) -> PluginStatus | None:
    mcp_path = plugin_dir / "mcp_config.json"
    if not mcp_path.is_file():
        return PluginStatus("missing", plugin_dir, "缺少 mcp_config.json", "boss install-plugin")
    data, err = _load_json_dict(mcp_path)
    if err or data is None:
        return PluginStatus("invalid", plugin_dir, err or "mcp_config.json 无效", "boss install-plugin")
    servers = data.get("mcpServers")
    server = servers.get(MCP_SERVER_KEY) if isinstance(servers, dict) else None
    if not isinstance(server, dict):
        return PluginStatus("broken", plugin_dir, f"mcp_config.json 缺少 {MCP_SERVER_KEY} 服务", "boss install-plugin")

    cmd_raw = server.get("command")
    args = server.get("args")
    if not isinstance(cmd_raw, str) or not cmd_raw:
        return PluginStatus("broken", plugin_dir, "mcp_config.json 的 command 为空", "boss install-plugin")
    cmd_path = Path(cmd_raw).expanduser()
    if not cmd_path.is_file():
        return PluginStatus(
            "broken", plugin_dir, f"MCP 可执行文件不存在: {cmd_path}", "boss setup-runtime && boss install-plugin"
        )
    if not _is_under_root(cmd_path, repo_root):
        return PluginStatus(
            "stale", plugin_dir, f"MCP command 指向当前仓库之外: {cmd_path}", "boss install-plugin"
        )
    if not isinstance(args, list) or not args or not isinstance(args[0], str):
        return PluginStatus("broken", plugin_dir, "mcp_config.json 的 args 缺少入口脚本", "boss install-plugin")
    entry_path = Path(args[0]).expanduser()
    if not _is_under_root(entry_path, repo_root):
        return PluginStatus(
            "stale", plugin_dir, f"MCP 入口脚本指向旧仓库路径: {entry_path}", "boss install-plugin"
        )
    if not entry_path.is_file():
        return PluginStatus(
            "broken",
            plugin_dir,
            f"MCP 入口脚本不存在: {entry_path}",
            "先构建 web/dist/boss-artifacts.mjs，再运行 boss install-plugin",
        )
    return None


def _inspect_hooks_config(plugin_dir: Path, repo_root: Path) -> PluginStatus | None:
    hooks_path = plugin_dir / "hooks.json"
    if not hooks_path.is_file():
        return PluginStatus("missing", plugin_dir, "缺少 hooks.json", "boss install-plugin")
    data, err = _load_json_dict(hooks_path)
    if err or data is None:
        return PluginStatus("invalid", plugin_dir, err or "hooks.json 无效", "boss install-plugin")
    if client_hooks.ANTIGRAVITY_HOOK_NAME in data:
        return PluginStatus(
            "invalid",
            plugin_dir,
            f"hooks.json 不得包含 {client_hooks.ANTIGRAVITY_HOOK_NAME}（会与全局 hooks.json 重复注入）",
            "boss install-plugin",
        )
    group = data.get(PLUGIN_HOOK_KEY)
    if not isinstance(group, dict):
        return PluginStatus("broken", plugin_dir, f"hooks.json 缺少 {PLUGIN_HOOK_KEY} 钩子组", "boss install-plugin")

    for event in PLUGIN_HOOK_EVENTS:
        handlers = group.get(event)
        if not isinstance(handlers, list) or not handlers or not isinstance(handlers[0], dict):
            return PluginStatus("broken", plugin_dir, f"{PLUGIN_HOOK_KEY} 缺少 {event} 钩子", "boss install-plugin")
        cmd = handlers[0].get("command")
        if not isinstance(cmd, str) or not cmd.strip():
            return PluginStatus("broken", plugin_dir, f"{PLUGIN_HOOK_KEY}.{event} 缺少 command", "boss install-plugin")
        tokens = _extract_tokens(cmd)
        if not tokens or len(tokens) < 2:
            return PluginStatus("broken", plugin_dir, f"{PLUGIN_HOOK_KEY}.{event} 命令格式无效", "boss install-plugin")
        exe_path = Path(tokens[0]).expanduser()
        script_path = Path(tokens[1]).expanduser()
        if not exe_path.is_file():
            return PluginStatus(
                "broken", plugin_dir, f"{event} 钩子可执行文件不存在: {exe_path}", "boss setup-runtime && boss install-plugin"
            )
        if not _is_under_root(exe_path, repo_root):
            return PluginStatus("stale", plugin_dir, f"{event} 钩子可执行文件指向当前仓库之外: {exe_path}", "boss install-plugin")
        if not _is_under_root(script_path, repo_root):
            return PluginStatus("stale", plugin_dir, f"{event} 钩子脚本指向旧仓库路径: {script_path}", "boss install-plugin")
        if not script_path.is_file():
            return PluginStatus(
                "broken",
                plugin_dir,
                f"{event} 钩子脚本不存在: {script_path}",
                "先构建 web/dist/boss-artifacts.mjs，再运行 boss install-plugin",
            )
    return None


def inspect_plugin(home: Path | None = None, repo_root: Path = REPO_ROOT) -> PluginStatus:
    """检查 Antigravity Boss 插件安装与健康状态（只读）。"""
    config_dir = antigravity_config_dir(home)
    plugin_dir = plugin_install_dir(home)

    if not config_dir.exists():
        return PluginStatus("not-installed", plugin_dir, "未检测到 ~/.gemini/config 目录")
    if not plugin_dir.is_dir():
        return PluginStatus("missing", plugin_dir, "尚未安装 Boss Antigravity 插件", "boss install-plugin")

    skills_dir = plugin_dir / "skills"
    if skills_dir.exists() or skills_dir.is_symlink():
        return PluginStatus(
            "invalid",
            plugin_dir,
            "插件目录内不得包含 skills/（会造成平铺技能泄露或重复路由）",
            "boss install-plugin",
        )

    manifest_path = plugin_dir / "plugin.json"
    if not manifest_path.is_file():
        return PluginStatus("missing", plugin_dir, "缺少 plugin.json", "boss install-plugin")
    manifest, err = _load_json_dict(manifest_path)
    if err or manifest is None or manifest.get("name") != PLUGIN_NAME:
        return PluginStatus("invalid", plugin_dir, err or f"plugin.json 的 name 必须是 {PLUGIN_NAME}", "boss install-plugin")

    mcp_issue = _inspect_mcp_config(plugin_dir, repo_root)
    if mcp_issue is not None:
        return mcp_issue

    hooks_issue = _inspect_hooks_config(plugin_dir, repo_root)
    if hooks_issue is not None:
        return hooks_issue

    if _is_plugin_disabled(config_dir):
        return PluginStatus(
            "disabled",
            plugin_dir,
            "插件已在 ~/.gemini/config/config.json 中被禁用 (plugins.boss.enabled: false)",
            "在 Antigravity 插件管理中重新启用 Boss 插件",
        )

    return PluginStatus("installed", plugin_dir, "插件、MCP 服务与评论钩子均已就绪（无 skills/ 泄露与钩子冲突）")


def install_plugin(
    home: Path | None = None,
    repo_root: Path = REPO_ROOT,
    force: bool = False,
    platform: str | None = None,
) -> tuple[bool, str]:
    """安装或更新 ~/.gemini/config/plugins/boss/。"""
    config_dir = antigravity_config_dir(home)
    plugin_dir = plugin_install_dir(home)

    if not config_dir.exists() and not force:
        return True, f"⏭  跳过 Antigravity 插件：未检测到配置目录 {config_dir}"

    template_path = repo_root / PLUGIN_TEMPLATE_REL
    if not template_path.is_file():
        return False, f"❌ 未找到插件清单模板: {template_path}"
    manifest, err = _load_json_dict(template_path)
    if err or manifest is None:
        return False, f"❌ 插件清单模板无效: {err}"

    node_exe = resolve_node_executable(repo_root=repo_root, platform=platform)
    if node_exe is None:
        return False, "❌ 未找到 Boss 内置 Node.js 运行时，请先运行 boss setup-runtime"

    plugin_dir.mkdir(parents=True, exist_ok=True)
    # 严守零平铺泄露：若历史残留 skills/ 目录或软链，清理之
    legacy_skills = plugin_dir / "skills"
    if legacy_skills.is_symlink() or legacy_skills.is_file():
        legacy_skills.unlink()
    elif legacy_skills.is_dir():
        shutil.rmtree(legacy_skills)

    shutil.copy2(template_path, plugin_dir / "plugin.json")
    logo_src = repo_root / LOGO_SOURCE_REL
    if logo_src.is_file():
        shutil.copy2(logo_src, plugin_dir / "logo.png")

    _write_json_dict(plugin_dir / "mcp_config.json", build_mcp_config(node_exe, repo_root=repo_root))
    _write_json_dict(
        plugin_dir / "hooks.json",
        build_hooks_config(node_exe, repo_root=repo_root, platform=platform),
    )

    cli_entry = _cli_entry_path(repo_root)
    if not cli_entry.is_file():
        return True, (
            f"✓ 已安装 Antigravity Boss 插件: {plugin_dir}\n"
            f"   注意：尚未检测到 {cli_entry}，构建 web/ 后即可在 Antigravity 中启用。"
        )
    return True, f"✓ 已安装 Antigravity Boss 插件: {plugin_dir}（重启 Antigravity 后生效）"


def uninstall_plugin(home: Path | None = None) -> tuple[bool, str]:
    plugin_dir = plugin_install_dir(home)
    if not plugin_dir.exists() and not plugin_dir.is_symlink():
        return True, f"⏭  Antigravity Boss 插件未安装: {plugin_dir}"
    if plugin_dir.is_symlink() or plugin_dir.is_file():
        plugin_dir.unlink()
    else:
        shutil.rmtree(plugin_dir)
    return True, f"✓ 已卸载 Antigravity Boss 插件: {plugin_dir}"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="boss install-plugin",
        description="为 Antigravity 安装、检查或卸载 Boss 插件（~/.gemini/config/plugins/boss）。",
    )
    parser.add_argument("--check", action="store_true", help="只检查插件状态，不修改文件（有问题时退出码 1）")
    parser.add_argument("--uninstall", action="store_true", help="卸载 ~/.gemini/config/plugins/boss 插件目录")
    parser.add_argument("--force", action="store_true", help="即使 ~/.gemini/config 不存在也强制创建并安装")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.check:
        status = inspect_plugin()
        if status.state == "installed":
            print(f"✓ Antigravity Boss 插件: {status.detail} ({status.plugin_dir})")
            return 0
        if status.state == "not-installed":
            print(f"⏭  Antigravity Boss 插件: {status.detail}")
            return 0
        print(f"❌ Antigravity Boss 插件 [{status.state}]: {status.detail} ({status.plugin_dir})")
        if status.fix:
            print(f"   修复建议：{status.fix}")
        return 1

    if args.uninstall:
        ok, message = uninstall_plugin()
        print(message, file=sys.stdout if ok else sys.stderr)
        return 0 if ok else 1

    ok, message = install_plugin(force=args.force)
    print(message, file=sys.stdout if ok else sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
