#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss 统一后台服务 CLI（管理定时同步 sync 与常驻 Boss Web 守护服务 web）。"""

from __future__ import annotations

import contextlib
import json
from pathlib import Path
import sys

from service_common import (
    DEFAULT_LOG_LINES, DEFAULT_SCOPE, ROOT_DIR, SCOPE_LABELS, ScheduleSpec,
    ServiceBackendError, ServicePaths, default_schedule, load_last_run_state,
    load_service_config, load_web_runtime, parse_daily_time, parse_interval,
    parse_port, save_service_config, save_web_config,
)
from service_sync_backends import ServiceBackend, get_backend
from service_sync_runner import run_sync_job
from service_web_backends import WebServiceBackend, get_web_backend
from service_web_runner import (
    is_web_healthy, resolve_web_endpoint, run_web_foreground, stop_detached_web,
)

VALID_TARGETS = ("all", "sync", "web")

SERVICE_HELP = """用法: boss service <子命令> [目标: all|sync|web] [选项...]

管理跨平台用户态后台服务（sync: 定时技能同步 | web: Boss Web 守护服务 http://127.0.0.1:3055）：
  start [all|sync|web] [--at HH:MM | --interval <Nh|Nm>] [--only-private | --all] [--port 3055]
  stop [all|sync|web]
  restart [all|sync|web] [选项]
  status [all|sync|web] [--json]
  run [--only-private | --all]
  logs [sync|web] [-n 50]
  uninstall [all|sync|web]"""

SUBCOMMAND_HELP = {
    "start": "用法: boss service start [all|sync|web] [--at HH:MM | --interval <Nh|Nm>] [--only-private | --all] [--port <端口>]",
    "stop": "用法: boss service stop [all|sync|web]",
    "restart": "用法: boss service restart [all|sync|web] [--at HH:MM | --interval <Nh|Nm>] [--only-private | --all] [--port <端口>]",
    "status": "用法: boss service status [all|sync|web] [--json]",
    "run": "用法: boss service run [--only-private | --all]",
    "logs": "用法: boss service logs [sync|web] [-n <行数> | --lines <行数>]",
    "uninstall": "用法: boss service uninstall [all|sync|web]",
}


def _wants_help(args: list[str]) -> bool:
    return any(arg in ("-h", "--help") for arg in args)


def _print_backend_error(exc: ServiceBackendError) -> None:
    print(f"❌ {exc}", file=sys.stderr)
    if exc.hint:
        print(f"💡 {exc.hint}", file=sys.stderr)


def _extract_target(args: list[str], *, default: str = "all") -> tuple[str, list[str], bool]:
    return (args[0], args[1:], True) if args and args[0] in VALID_TARGETS else (default, args, False)


def _parse_schedule_and_scope_args(
    args: list[str], *, default_schedule_spec: ScheduleSpec | None,
    default_scope: str, allow_schedule: bool = True,
) -> tuple[ScheduleSpec | None, str]:
    sched, scope, _, _ = _parse_service_options(
        args, default_schedule_spec=default_schedule_spec,
        default_scope=default_scope, allow_schedule=allow_schedule, allow_web=False,
    )
    return sched, scope


def _parse_service_options(
    args: list[str], *, default_schedule_spec: ScheduleSpec | None,
    default_scope: str, allow_schedule: bool = True, allow_web: bool = True,
) -> tuple[ScheduleSpec | None, str, str | None, int | None]:
    at_val = interval_val = web_host = None
    web_port = None
    only_private = all_profiles = False
    i = 0
    while i < len(args):
        arg = args[i]
        if allow_schedule and arg in ("--at", "--interval"):
            if i + 1 >= len(args):
                raise ValueError(f"{arg} 需要提供参数")
            if arg == "--at": at_val = args[i + 1]
            else: interval_val = args[i + 1]
            i += 2
        elif allow_schedule and arg.startswith("--at="):
            at_val, i = arg.split("=", 1)[1], i + 1
        elif allow_schedule and arg.startswith("--interval="):
            interval_val, i = arg.split("=", 1)[1], i + 1
        elif allow_schedule and arg == "--only-private":
            only_private, i = True, i + 1
        elif allow_schedule and arg == "--all":
            all_profiles, i = True, i + 1
        elif allow_web and arg in ("--port", "-p"):
            if i + 1 >= len(args): raise ValueError(f"{arg} 需要提供端口号")
            web_port, i = parse_port(args[i + 1]), i + 2
        elif allow_web and arg.startswith("--port="):
            web_port, i = parse_port(arg.split("=", 1)[1]), i + 1
        elif allow_web and arg == "--host":
            if i + 1 >= len(args): raise ValueError("--host 需要提供监听地址")
            web_host, i = args[i + 1].strip(), i + 2
        elif allow_web and arg.startswith("--host="):
            web_host, i = arg.split("=", 1)[1].strip(), i + 1
        else:
            raise ValueError(f"未知选项：{arg}")
    if at_val is not None and interval_val is not None:
        raise ValueError("--at 与 --interval 不能同时指定，请二选一")
    if only_private and all_profiles:
        raise ValueError("--only-private 与 --all 不能同时指定，请二选一")
    schedule = parse_daily_time(at_val) if at_val is not None else (
        parse_interval(interval_val) if interval_val is not None else default_schedule_spec
    )
    scope = "only-private" if only_private else ("all" if all_profiles else default_scope)
    return schedule, scope, web_host, web_port


def _parse_logs_args(args: list[str]) -> tuple[str, int]:
    target, rest = (args[0], args[1:]) if args and args[0] in ("sync", "web") else ("sync", args)
    lines, i = DEFAULT_LOG_LINES, 0
    while i < len(rest):
        arg = rest[i]
        if arg in ("-n", "--lines"):
            if i + 1 >= len(rest): raise ValueError(f"{arg} 需要提供正整数行数")
            raw, i = rest[i + 1], i + 2
        elif arg.startswith("--lines="):
            raw, i = arg.split("=", 1)[1], i + 1
        elif arg.startswith("-n") and len(arg) > 2:
            raw, i = arg[2:], i + 1
        else:
            raise ValueError(f"未知选项：{arg}")
        try:
            lines = int(raw)
        except ValueError as exc:
            raise ValueError(f"行数必须是正整数：{raw}") from exc
        if lines <= 0:
            raise ValueError(f"行数必须大于 0：{lines}")
    return target, lines


def _build_sync_status_payload(paths: ServicePaths, backend: ServiceBackend) -> dict:
    st = backend.status()
    saved = load_service_config(paths)
    schedule_dict = scope = None
    if saved:
        raw_s = saved.get("schedule")
        if isinstance(raw_s, dict):
            try:
                schedule_dict = ScheduleSpec.from_dict(raw_s).to_dict()
            except ValueError:
                schedule_dict = raw_s
        if saved.get("scope") in SCOPE_LABELS:
            scope = saved["scope"]
    return {
        "platform": st.platform_key, "backend": st.backend_name,
        "backendAvailable": st.backend_available, "backendError": st.backend_error,
        "backendHint": st.backend_hint, "installed": st.installed, "enabled": st.enabled,
        "active": st.active, "statusLabel": st.status_label(),
        "nextTrigger": st.next_trigger, "detail": st.detail, "schedule": schedule_dict,
        "scope": scope, "scopeLabel": SCOPE_LABELS.get(scope, "未配置") if scope else "未配置",
        "configPaths": st.config_paths, "localConfigPath": str(paths.config_file),
        "logPath": str(paths.log_file), "statePath": str(paths.state_file),
        "lastRun": load_last_run_state(paths),
    }


def _build_web_status_payload(paths: ServicePaths, web_backend: WebServiceBackend) -> dict:
    st = web_backend.status()
    host, port = resolve_web_endpoint(paths)
    health = is_web_healthy(port, host)
    runtime = load_web_runtime(paths) or {}
    healthy = health is not None
    label = f"运行中（{runtime.get('managedBy', 'detached')}）" if (not st.installed and healthy) else st.status_label()
    return {
        "service": "boss-web", "platform": st.platform_key, "backend": st.backend_name,
        "backendAvailable": st.backend_available, "backendError": st.backend_error,
        "backendHint": st.backend_hint, "installed": st.installed, "enabled": st.enabled,
        "active": st.active or healthy, "healthy": healthy, "statusLabel": label,
        "host": host, "port": port, "url": f"http://{host}:{port}",
        "pid": health.get("pid") if health else runtime.get("pid"),
        "managedBy": runtime.get("managedBy") or (web_backend.managed_by if st.installed else None),
        "configPaths": st.config_paths, "localConfigPath": str(paths.web_config_file),
        "runtimePath": str(paths.web_runtime_file), "logPath": str(paths.web_log_file),
        "detail": st.detail, "health": health,
    }


def _render_panels(sync_p: dict | None, web_p: dict | None) -> str:
    lines = ["==================================================", "Boss 后台服务状态", "--------------------------------------------------"]
    if sync_p is not None:
        sched = (sync_p.get("schedule") or {}).get("description") if isinstance(sync_p.get("schedule"), dict) else None
        last = sync_p.get("lastRun")
        run_txt = (
            f"{'✓ 成功' if last.get('status') == 'ok' else '❌ 失败'} (code={last.get('exitCode', '?')}, {last.get('durationSec', '-')}s)"
            if isinstance(last, dict) else "尚无执行记录（可运行 boss service run 立即同步）"
        )
        lines.extend([
            "⏱️  定时技能同步 (sync)",
            f"  平台后端: {sync_p['backend']} | 状态: {sync_p['statusLabel']}",
            f"  调度规则: {sched or '未配置（默认每天 09:00）'} | 范围: {sync_p.get('scopeLabel') or '未配置'}",
            f"  日志路径: {sync_p['logPath']}",
            f"  最近执行: {run_txt}",
        ])
        if sync_p.get("backendError"): lines.append(f"  ⚠️ 环境提示: {sync_p['backendError']}")
        if sync_p.get("nextTrigger"): lines.append(f"  下次触发: {sync_p['nextTrigger']}")
    if sync_p is not None and web_p is not None:
        lines.append("--------------------------------------------------")
    if web_p is not None:
        pid_txt = f" | PID: {web_p['pid']}" if web_p.get("pid") else ""
        lines.extend([
            "🌐 Boss Web 守护服务 (web)",
            f"  平台后端: {web_p['backend']} | 状态: {web_p['statusLabel']}",
            f"  访问地址: {web_p['url']} ({'✓ 健康' if web_p.get('healthy') else '未响应'}{pid_txt})",
            f"  日志路径: {web_p['logPath']}",
        ])
        if web_p.get("backendError"): lines.append(f"  ⚠️ 环境提示: {web_p['backendError']}")
    lines.append("==================================================")
    return "\n".join(lines)


def _handle_start_or_restart(
    args: list[str], paths: ServicePaths, *, is_restart: bool,
    backend: ServiceBackend | None, web_backend: WebServiceBackend | None,
) -> int:
    if _wants_help(args):
        print(SUBCOMMAND_HELP["restart" if is_restart else "start"])
        return 0
    target, rest, explicit = _extract_target(args, default="all")
    if not explicit and backend is not None and web_backend is None:
        target = "sync"
    base_sched, base_scope = default_schedule(), DEFAULT_SCOPE
    if is_restart and (saved := load_service_config(paths)):
        if isinstance(saved.get("schedule"), dict):
            with contextlib.suppress(ValueError):
                base_sched = ScheduleSpec.from_dict(saved["schedule"])
        if saved.get("scope") in SCOPE_LABELS:
            base_scope = saved["scope"]
    try:
        schedule, scope, req_host, req_port = _parse_service_options(
            rest, default_schedule_spec=base_sched, default_scope=base_scope,
            allow_schedule=target in ("all", "sync"), allow_web=target in ("all", "web"),
        )
        host, port = resolve_web_endpoint(paths, host=req_host, port=req_port)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1
    rc = 0
    verb = "重启" if is_restart else "启动"
    if target in ("all", "sync"):
        assert schedule is not None
        sync_be = backend or get_backend(paths.repo_root)
        try:
            sync_be.start(schedule)
            save_service_config(paths, schedule=schedule, scope=scope, platform_key=sync_be.platform_key)
            print(f"⏱️  后台定时同步服务已{verb}！（{sync_be.backend_name} | {schedule.describe()} | {SCOPE_LABELS[scope]}）")
        except ServiceBackendError as exc:
            _print_backend_error(exc)
            rc = 1
    if target in ("all", "web"):
        web_be = web_backend or get_web_backend(paths.repo_root)
        stop_detached_web(paths)
        try:
            web_be.start(host, port)
            save_web_config(paths, host=host, port=port, platform_key=web_be.platform_key)
            print(f"🌐 Boss Web 守护服务已{verb}！（{web_be.backend_name} | http://{host}:{port}）")
        except ServiceBackendError as exc:
            _print_backend_error(exc)
            rc = 1
    return rc


def _handle_stop_or_uninstall(
    args: list[str], paths: ServicePaths, *, uninstall: bool,
    backend: ServiceBackend | None, web_backend: WebServiceBackend | None,
) -> int:
    if _wants_help(args):
        print(SUBCOMMAND_HELP["uninstall" if uninstall else "stop"])
        return 0
    target, rest, explicit = _extract_target(args, default="all")
    if rest:
        print(f"❌ 未知选项：{rest[0]}", file=sys.stderr)
        return 1
    if not explicit and backend is not None and web_backend is None:
        target = "sync"
    rc, icon, verb = 0, ("🗑️ " if uninstall else "⏹️ "), ("卸载" if uninstall else "停止并停用")
    if target in ("all", "sync"):
        sync_be = backend or get_backend(paths.repo_root)
        try:
            changed = sync_be.uninstall() if uninstall else sync_be.stop()
            if uninstall and paths.config_file.exists():
                paths.config_file.unlink()
                changed = True
            print(f"{icon} 定时同步服务已{verb}。" if changed else "ℹ️  未检测到已安装的定时同步服务。")
        except ServiceBackendError as exc:
            _print_backend_error(exc)
            rc = 1
    if target in ("all", "web"):
        web_be = web_backend or get_web_backend(paths.repo_root)
        stopped_det = stop_detached_web(paths)
        try:
            changed = (web_be.uninstall() if uninstall else web_be.stop()) or stopped_det
            if uninstall and paths.web_config_file.exists():
                paths.web_config_file.unlink()
                changed = True
            print(f"{icon} Boss Web 守护服务已{verb}。" if changed else "ℹ️  未检测到运行中或已安装的 Boss Web 守护服务。")
        except ServiceBackendError as exc:
            _print_backend_error(exc)
            rc = 1
    return rc


def _handle_status(
    args: list[str], paths: ServicePaths, *,
    backend: ServiceBackend | None, web_backend: WebServiceBackend | None,
) -> int:
    if _wants_help(args):
        print(SUBCOMMAND_HELP["status"])
        return 0
    target, rest, _ = _extract_target(args, default="all")
    as_json = False
    for arg in rest:
        if arg == "--json":
            as_json = True
        else:
            print(f"❌ 未知选项：{arg}", file=sys.stderr)
            return 1
    sync_p = _build_sync_status_payload(paths, backend or get_backend(paths.repo_root)) if target in ("all", "sync") else None
    web_p = _build_web_status_payload(paths, web_backend or get_web_backend(paths.repo_root)) if target in ("all", "web") else None
    if as_json:
        if target == "sync":
            payload = sync_p
        elif target == "web":
            payload = web_p
        else:
            assert sync_p is not None and web_p is not None
            payload = {**sync_p, "installed": bool(sync_p["installed"] or web_p["installed"]), "sync": sync_p, "web": web_p}
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(_render_panels(sync_p, web_p))
    return 0


def _handle_run(args: list[str], paths: ServicePaths, *, trigger: str, echo: bool) -> int:
    if trigger == "manual" and _wants_help(args):
        print(SUBCOMMAND_HELP["run"])
        return 0
    try:
        _, scope = _parse_schedule_and_scope_args(args, default_schedule_spec=None, default_scope="", allow_schedule=False)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1
    return run_sync_job(paths.repo_root, scope=scope or None, trigger=trigger, echo=echo)


def _handle_run_web(args: list[str], paths: ServicePaths) -> int:
    host, port, managed_by, i = None, None, "launchd", 0
    while i < len(args):
        arg = args[i]
        if arg == "--host" and i + 1 < len(args): host, i = args[i + 1], i + 2
        elif arg == "--port" and i + 1 < len(args): port, i = parse_port(args[i + 1]), i + 2
        elif arg == "--managed-by" and i + 1 < len(args): managed_by, i = args[i + 1], i + 2
        else: i += 1
    resolved_host, resolved_port = resolve_web_endpoint(paths, host=host, port=port)
    return run_web_foreground(paths.repo_root, host=resolved_host, port=resolved_port, managed_by=managed_by)


def _handle_logs(args: list[str], paths: ServicePaths) -> int:
    if _wants_help(args):
        print(SUBCOMMAND_HELP["logs"])
        return 0
    try:
        target, num_lines = _parse_logs_args(args)
    except ValueError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1
    log_file = paths.web_log_file if target == "web" else paths.log_file
    if not log_file.is_file():
        print(f"ℹ️  尚未生成{'Boss Web 日志' if target == 'web' else '同步日志'}（文件不存在）：{log_file}")
        return 0
    lines = log_file.read_text(encoding="utf-8", errors="replace").splitlines()
    if not lines:
        print(f"ℹ️  日志文件当前为空：{log_file}")
        return 0
    for line in lines[-num_lines:]:
        print(line)
    return 0


def cmd_service(
    args: list[str], *, repo_root: Path | None = None,
    backend: ServiceBackend | None = None, web_backend: WebServiceBackend | None = None,
) -> int:
    """boss service 主入口。"""
    if not args or args[0] in ("-h", "--help"):
        print(SERVICE_HELP)
        return 0
    sub, rest = args[0], args[1:]
    paths = ServicePaths((repo_root or ROOT_DIR).resolve())
    if sub == "run": return _handle_run(rest, paths, trigger="manual", echo=True)
    if sub == "_run-job": return _handle_run(rest, paths, trigger="scheduled", echo=False)
    if sub == "_run-web": return _handle_run_web(rest, paths)
    if sub == "logs": return _handle_logs(rest, paths)
    if sub not in ("start", "stop", "restart", "status", "uninstall"):
        print(f"❌ 未知 service 子命令：{sub}\n\n{SERVICE_HELP}", file=sys.stderr)
        return 1
    try:
        if sub in ("start", "restart"):
            return _handle_start_or_restart(rest, paths, is_restart=(sub == "restart"), backend=backend, web_backend=web_backend)
        if sub in ("stop", "uninstall"):
            return _handle_stop_or_uninstall(rest, paths, uninstall=(sub == "uninstall"), backend=backend, web_backend=web_backend)
        return _handle_status(rest, paths, backend=backend, web_backend=web_backend)
    except ServiceBackendError as exc:
        _print_backend_error(exc)
        return 1


def main(argv: list[str] | None = None) -> int:
    return cmd_service(sys.argv[1:] if argv is None else argv)


if __name__ == "__main__":
    sys.exit(main())
