#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss Web 客户端命令（boss artifacts 与纯数据版 boss kanban）。"""

from __future__ import annotations

import http.client
import json
from pathlib import Path
import sys
import webbrowser

from service_common import ROOT_DIR, ServicePaths, atomic_write_json
from service_web_runner import ensure_web_running, is_web_healthy, resolve_web_endpoint
from workspace_registry import WorkspaceRegistry

DEFAULT_LANES = [
    {"id": "backlog", "label": "待处理", "labelEn": "Backlog"},
    {"id": "todo", "label": "待开发", "labelEn": "Todo"},
    {"id": "in_progress", "label": "进行中", "labelEn": "In Progress"},
    {"id": "ready_for_review", "label": "待验收", "labelEn": "Ready for Review"},
]

HISTORY_HEADER = (
    "# 项目任务历史归档\n\n"
    "本项目所有通过人类验收（Accepted）的任务均会从实时看板中移出，按时间顺序沉淀于此。\n\n"
    "---\n"
)

ARTIFACTS_USAGE = """用法: boss artifacts [--project-dir <路径>] [路径] [选项...]

在 Boss Web 中打开项目的 Artifacts 工作区（默认自动注册项目并按需启动 Boss Web）。

参数与选项:
  --project-dir, -C <路径>   项目工作区目录（默认当前目录 .；也支持位置参数）
  --spec <spec-name>         直接定位到指定 Spec 下的 Artifacts 视图
  --open <slug>              直接打开指定 artifact（配合 --spec 打开 spec 级，否则项目级）
  --port, -p <端口>          指定 Boss Web 端口（默认读取 .local/web-service.json 或 3055）
  --no-open                  仅注册工作区并打印 URL，不自动打开浏览器
  unregister [路径]          从 Boss Web 工作区列表移除该项目（不删除项目文件）
  -h, --help                 显示帮助信息"""

KANBAN_USAGE = """用法: boss kanban [--project-dir <路径>] [路径] [选项...]

初始化（如尚未存在）并在 Boss Web 中打开项目的纯数据版产品交付看板（.agents/kanban/）。

参数与选项:
  --project-dir, -C <路径>   项目工作区目录（默认当前目录 .；也支持位置参数）
  --mode <serial|parallel>   首次初始化时指定交付模式（默认 serial）
  --wip-limit <N>            首次初始化时指定进行中上限（默认 serial=1, parallel=3）
  --init-only                仅初始化 .agents/kanban/ 数据骨架，不启动服务或打开浏览器
  --port, -p <端口>          指定 Boss Web 端口（默认读取 .local/web-service.json 或 3055）
  --no-open                  仅初始化、注册并打印 URL，不自动打开浏览器
  stop                       看板已并入 Boss Web 守护服务，提示使用 `boss service stop web`
  -h, --help                 显示帮助信息"""


def _wants_help(args: list[str]) -> bool:
    return any(arg in ("-h", "--help") for arg in args)


def _parse_port(raw: str) -> int:
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"端口必须是纯数字：{raw}") from exc
    if not 1 <= value <= 65535:
        raise ValueError(f"端口必须在 1-65535 之间：{value}")
    return value


def _parse_positive_int(raw: str, flag: str) -> int:
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"{flag} 必须是正整数：{raw}") from exc
    if value < 1:
        raise ValueError(f"{flag} 必须大于或等于 1：{value}")
    return value


def init_kanban_data(
    project_root: Path,
    *,
    mode: str = "serial",
    wip_limit: int | None = None,
) -> dict:
    """幂等初始化纯数据版 .agents/kanban/（零 HTML/JS/CSS 文件）。"""
    if mode not in ("serial", "parallel"):
        raise ValueError(f"无效的看板模式：{mode}（仅支持 serial 或 parallel）")
    effective_wip = wip_limit if wip_limit is not None else (1 if mode == "serial" else 3)
    if effective_wip < 1:
        raise ValueError(f"wipLimit 必须大于或等于 1：{effective_wip}")

    resolved_root = project_root.resolve()
    kanban_dir = resolved_root / ".agents" / "kanban"
    cards_dir = kanban_dir / "cards"
    board_file = kanban_dir / "board.json"
    history_file = kanban_dir / "history.md"

    kanban_dir.mkdir(parents=True, exist_ok=True)
    cards_dir.mkdir(parents=True, exist_ok=True)

    created: list[str] = []
    if not board_file.exists():
        board_payload = {
            "version": 1,
            "projectName": resolved_root.name or "project",
            "mode": mode,
            "wipLimit": effective_wip,
            "lanes": DEFAULT_LANES,
        }
        atomic_write_json(board_file, board_payload)
        created.append(str(board_file))
    if not history_file.exists():
        history_file.write_text(HISTORY_HEADER, encoding="utf-8")
        created.append(str(history_file))

    return {
        "kanbanDir": str(kanban_dir),
        "boardFile": str(board_file),
        "cardsDir": str(cards_dir),
        "historyFile": str(history_file),
        "created": created,
    }


def notify_daemon_register(
    host: str,
    port: int,
    project_dir: Path,
    *,
    name: str | None = None,
    timeout: float = 2.0,
) -> dict | None:
    """向运行中的 Boss Web 发送工作区注册通知（触发内存刷新与 SSE）。"""
    payload: dict = {"projectDir": str(project_dir.resolve())}
    if name:
        payload["name"] = name
    body = json.dumps(payload).encode("utf-8")
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.request(
            "POST",
            "/api/workspaces/register",
            body=body,
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        raw = resp.read()
        if 200 <= resp.status < 300:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else None
    except (OSError, ValueError, http.client.HTTPException):
        return None
    finally:
        conn.close()
    return None


def notify_daemon_unregister(
    host: str,
    port: int,
    workspace_id: str,
    *,
    timeout: float = 2.0,
) -> bool:
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.request("DELETE", f"/api/workspaces/{workspace_id}")
        resp = conn.getresponse()
        resp.read()
        return 200 <= resp.status < 300
    except (OSError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def build_artifacts_url(
    host: str,
    port: int,
    workspace_id: str,
    *,
    spec: str | None = None,
    open_slug: str | None = None,
) -> str:
    base = f"http://{host}:{port}/w/{workspace_id}"
    if spec and open_slug:
        return f"{base}/artifacts/spec/{spec}/{open_slug}"
    if open_slug:
        return f"{base}/artifacts/project/{open_slug}"
    if spec:
        return f"{base}/specs/{spec}"
    return f"{base}/artifacts"


def _parse_artifacts_args(args: list[str]) -> dict:
    opts: dict = {
        "project_dir": None,
        "spec": None,
        "open_slug": None,
        "port": None,
        "no_open": False,
        "unregister": False,
    }
    index = 0
    while index < len(args):
        arg = args[index]
        if arg == "unregister" and index == 0:
            opts["unregister"] = True
            index += 1
        elif arg in ("--project-dir", "-C"):
            if index + 1 >= len(args):
                raise ValueError(f"{arg} 需要提供项目目录路径")
            opts["project_dir"], index = args[index + 1], index + 2
        elif arg.startswith("--project-dir="):
            opts["project_dir"], index = arg.split("=", 1)[1], index + 1
        elif arg == "--spec":
            if index + 1 >= len(args):
                raise ValueError("--spec 需要提供 Spec 名称")
            opts["spec"], index = args[index + 1], index + 2
        elif arg.startswith("--spec="):
            opts["spec"], index = arg.split("=", 1)[1], index + 1
        elif arg == "--open":
            if index + 1 >= len(args):
                raise ValueError("--open 需要提供 artifact slug")
            opts["open_slug"], index = args[index + 1], index + 2
        elif arg.startswith("--open="):
            opts["open_slug"], index = arg.split("=", 1)[1], index + 1
        elif arg in ("--port", "-p"):
            if index + 1 >= len(args):
                raise ValueError(f"{arg} 需要提供端口号")
            opts["port"], index = _parse_port(args[index + 1]), index + 2
        elif arg.startswith("--port="):
            opts["port"], index = _parse_port(arg.split("=", 1)[1]), index + 1
        elif arg == "--no-open":
            opts["no_open"] = True
            index += 1
        elif not arg.startswith("-") and opts["project_dir"] is None:
            opts["project_dir"] = arg
            index += 1
        else:
            raise ValueError(f"未知选项：{arg}")
    return opts


def _parse_kanban_args(args: list[str]) -> dict:
    opts: dict = {
        "project_dir": None,
        "mode": "serial",
        "wip_limit": None,
        "init_only": False,
        "port": None,
        "no_open": False,
        "stop": False,
    }
    index = 0
    while index < len(args):
        arg = args[index]
        if arg == "stop" and index == 0:
            opts["stop"] = True
            index += 1
        elif arg in ("--project-dir", "-C"):
            if index + 1 >= len(args):
                raise ValueError(f"{arg} 需要提供项目目录路径")
            opts["project_dir"], index = args[index + 1], index + 2
        elif arg.startswith("--project-dir="):
            opts["project_dir"], index = arg.split("=", 1)[1], index + 1
        elif arg == "--mode":
            if index + 1 >= len(args):
                raise ValueError("--mode 需要提供 serial 或 parallel")
            opts["mode"], index = args[index + 1], index + 2
        elif arg.startswith("--mode="):
            opts["mode"], index = arg.split("=", 1)[1], index + 1
        elif arg == "--wip-limit":
            if index + 1 >= len(args):
                raise ValueError("--wip-limit 需要提供正整数")
            opts["wip_limit"], index = _parse_positive_int(args[index + 1], "--wip-limit"), index + 2
        elif arg.startswith("--wip-limit="):
            opts["wip_limit"], index = _parse_positive_int(arg.split("=", 1)[1], "--wip-limit"), index + 1
        elif arg == "--init-only":
            opts["init_only"] = True
            index += 1
        elif arg in ("--port", "-p"):
            if index + 1 >= len(args):
                raise ValueError(f"{arg} 需要提供端口号")
            opts["port"], index = _parse_port(args[index + 1]), index + 2
        elif arg.startswith("--port="):
            opts["port"], index = _parse_port(arg.split("=", 1)[1]), index + 1
        elif arg == "--no-open":
            opts["no_open"] = True
            index += 1
        elif not arg.startswith("-") and opts["project_dir"] is None:
            opts["project_dir"] = arg
            index += 1
        else:
            raise ValueError(f"未知选项：{arg}")
    if opts["mode"] not in ("serial", "parallel"):
        raise ValueError(f"无效的 --mode：{opts['mode']}（仅支持 serial 或 parallel）")
    return opts


def _open_workspace_url(
    *,
    root_dir: Path,
    state_dir: Path,
    project_dir: Path,
    port: int | None,
    url_builder,
    no_open: bool,
    title: str,
) -> int:
    registry = WorkspaceRegistry(state_dir)
    entry = registry.register(project_dir)
    wid = entry["id"]

    status = ensure_web_running(root_dir, port=port)
    host = status["host"]
    active_port = status["port"]
    notify_daemon_register(host, active_port, project_dir, name=entry.get("name"))

    url = url_builder(host, active_port, wid)
    if not no_open:
        webbrowser.open(url)
    pid = (status.get("health") or {}).get("pid") or status.get("pid") or "-"
    print(
        f"==================================================\n"
        f"{title}\n"
        f"--------------------------------------------------\n"
        f"📌 访问地址: {url}\n"
        f"📁 项目工作区: {entry['projectDir']}\n"
        f"🆔 Workspace: {wid}\n"
        f"🔢 Boss Web:  http://{host}:{active_port} (PID: {pid})\n"
        f"💡 服务状态:   boss service status web\n"
        f"=================================================="
    )
    return 0


def cmd_artifacts(
    args: list[str],
    *,
    root_dir: Path | None = None,
    state_dir: Path | None = None,
) -> int:
    """boss artifacts 入口：注册项目并打开 Boss Web Artifacts 工作区。"""
    if _wants_help(args):
        print(ARTIFACTS_USAGE)
        return 0
    try:
        opts = _parse_artifacts_args(args)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1

    eff_root = (root_dir or ROOT_DIR).resolve()
    eff_state = state_dir or (eff_root / ".local")
    project_dir = Path(opts["project_dir"]).expanduser().resolve() if opts["project_dir"] else Path.cwd().resolve()

    if opts["unregister"]:
        registry = WorkspaceRegistry(eff_state)
        removed = registry.unregister(opts["project_dir"] or project_dir)
        if not removed:
            print(f"ℹ️  工作区列表中未找到：{opts['project_dir'] or project_dir}")
            return 0
        paths = ServicePaths(eff_root)
        host, port = resolve_web_endpoint(paths, port=opts["port"])
        if is_web_healthy(port, host):
            notify_daemon_unregister(host, port, removed["id"])
        print(f"✓ 已从 Boss Web 工作区列表移除：{removed['id']} ({removed['projectDir']})")
        return 0

    if not project_dir.is_dir():
        print(f"❌ 项目目录不存在：{project_dir}", file=sys.stderr)
        return 1

    try:
        return _open_workspace_url(
            root_dir=eff_root,
            state_dir=eff_state,
            project_dir=project_dir,
            port=opts["port"],
            url_builder=lambda h, p, wid: build_artifacts_url(
                h, p, wid, spec=opts["spec"], open_slug=opts["open_slug"]
            ),
            no_open=opts["no_open"],
            title="🎨 Boss Web Artifacts 工作区已就绪",
        )
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1


def cmd_kanban(
    args: list[str],
    *,
    root_dir: Path | None = None,
    state_dir: Path | None = None,
) -> int:
    """boss kanban 入口：初始化纯数据版 .agents/kanban/ 并在 Boss Web 打开看板。"""
    if _wants_help(args):
        print(KANBAN_USAGE)
        return 0
    try:
        opts = _parse_kanban_args(args)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1

    if opts["stop"]:
        print("ℹ️  看板已并入 Boss Web 单端口守护服务，如需停止请运行：`boss service stop web`")
        return 0

    eff_root = (root_dir or ROOT_DIR).resolve()
    eff_state = state_dir or (eff_root / ".local")
    project_dir = Path(opts["project_dir"]).expanduser().resolve() if opts["project_dir"] else Path.cwd().resolve()

    if not project_dir.is_dir():
        print(f"❌ 项目目录不存在：{project_dir}", file=sys.stderr)
        return 1

    try:
        init_result = init_kanban_data(
            project_dir, mode=opts["mode"], wip_limit=opts["wip_limit"]
        )
    except (OSError, ValueError) as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1

    if opts["init_only"]:
        print(f"✓ 已就绪纯数据看板目录：{init_result['kanbanDir']}")
        print(f"  · board.json: {init_result['boardFile']}")
        print(f"  · cards/:     {init_result['cardsDir']}")
        print(f"  · history.md: {init_result['historyFile']}")
        return 0

    try:
        return _open_workspace_url(
            root_dir=eff_root,
            state_dir=eff_state,
            project_dir=project_dir,
            port=opts["port"],
            url_builder=lambda h, p, wid: f"http://{h}:{p}/w/{wid}/kanban",
            no_open=opts["no_open"],
            title="📋 Boss Web 产品交付看板已就绪",
        )
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1
