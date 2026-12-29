#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss Web 守护进程运行器（前台托管、按需 detached 启动、健康检查与 PID/端口管理）。"""

from __future__ import annotations

import contextlib
import http.client
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

from boss_runtime import resolve_runtime_executable
from service_common import (
    DEFAULT_WEB_HOST,
    DEFAULT_WEB_PORT,
    LOG_MAX_BYTES,
    ServicePaths,
    WEB_HEALTH_PATH,
    acquire_job_lock,
    append_log_line,
    build_job_env,
    clear_web_runtime,
    iso_now,
    load_web_config,
    load_web_runtime,
    rotate_log_if_needed,
    save_web_runtime,
)


def web_server_entry(root_dir: Path) -> Path:
    return root_dir.resolve() / "web" / "dist" / "server.mjs"


def build_web_server_command(
    root_dir: Path,
    host: str = DEFAULT_WEB_HOST,
    port: int = DEFAULT_WEB_PORT,
) -> list[str]:
    """构造 Boss Web 守护服务启动命令（使用 Boss 内置 node 运行时）。"""
    resolved_root = root_dir.resolve()
    entry = web_server_entry(resolved_root)
    if not entry.is_file():
        raise RuntimeError(
            f"未找到 Boss Web 构建产物：{entry}\n"
            "请先确认 web/ 已完成构建（例如运行 `cd ~/.boss/web && boss bun install && boss node scripts/build.mjs`）。"
        )
    node_exe = resolve_runtime_executable("node", resolved_root)
    return [
        str(node_exe),
        str(entry),
        "--host",
        host,
        "--port",
        str(port),
        "--boss-root",
        str(resolved_root),
    ]


def resolve_web_endpoint(
    paths: ServicePaths,
    *,
    host: str | None = None,
    port: int | None = None,
) -> tuple[str, int]:
    """按优先级解析 Boss Web 地址：显式参数 > 环境变量 > web-service.json > 默认值。"""
    saved = load_web_config(paths) or {}
    env_host = os.environ.get("BOSS_WEB_HOST")
    env_port = os.environ.get("BOSS_WEB_PORT")

    resolved_host = (host or env_host or saved.get("host") or DEFAULT_WEB_HOST).strip()
    if port is not None:
        resolved_port = int(port)
    elif env_port:
        resolved_port = int(env_port)
    elif isinstance(saved.get("port"), int):
        resolved_port = int(saved["port"])
    else:
        resolved_port = DEFAULT_WEB_PORT

    if not 1 <= resolved_port <= 65535:
        raise ValueError(f"端口必须在 1-65535 之间：{resolved_port}")
    return resolved_host, resolved_port


def is_web_healthy(
    port: int,
    host: str = DEFAULT_WEB_HOST,
    *,
    timeout: float = 0.8,
) -> dict | None:
    """直连 Boss Web /api/health，返回健康 JSON；不可达或异常时返回 None。"""
    conn = http.client.HTTPConnection(host, port, timeout=timeout)
    try:
        conn.request("GET", WEB_HEALTH_PATH)
        resp = conn.getresponse()
        body = resp.read()
        if resp.status != 200:
            return None
        data = json.loads(body.decode("utf-8"))
        if isinstance(data, dict) and data.get("ok") is True:
            return data
        return None
    except (OSError, ValueError, http.client.HTTPException):
        return None
    finally:
        conn.close()


def is_process_alive(pid: int) -> bool:
    """检查记录中的进程是否仍然存在。"""
    if pid <= 0:
        return False
    if os.name == "nt":
        result = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            check=False,
        )
        return str(pid) in result.stdout
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def terminate_pid(pid: int, *, timeout: float = 3.0) -> bool:
    """优雅终止指定 PID，超时后强制结束。"""
    if pid <= 0 or not is_process_alive(pid):
        return False
    if sys.platform.startswith("win"):
        subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(pid)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        return True
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.kill(pid, signal.SIGTERM)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not is_process_alive(pid):
            return True
        time.sleep(0.1)
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.kill(pid, signal.SIGKILL)
    return True


def stop_server_by_port(port: int) -> bool:
    """停止监听指定端口的进程。"""
    stopped = False
    try:
        if sys.platform.startswith("win"):
            out = subprocess.check_output(f"netstat -ano | findstr :{port}", shell=True, text=True)
            for line in out.strip().splitlines():
                parts = line.strip().split()
                if len(parts) >= 5 and f":{port}" in parts[1]:
                    subprocess.run(
                        f"taskkill /F /PID {parts[-1]}",
                        shell=True,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        check=False,
                    )
                    stopped = True
        else:
            out = subprocess.check_output(f"lsof -ti :{port}", shell=True, text=True)
            for pid_text in out.strip().split():
                with contextlib.suppress(ValueError, ProcessLookupError, PermissionError):
                    os.kill(int(pid_text), signal.SIGTERM)
                    stopped = True
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return stopped


def stop_detached_web(paths: ServicePaths) -> bool:
    """停止由按需模式（detached）启动的 Boss Web 实例，避免与 OS 守护服务抢端口。"""
    runtime = load_web_runtime(paths)
    if not runtime or runtime.get("managedBy") != "detached":
        return False
    pid = runtime.get("pid")
    port = runtime.get("port")
    stopped = False
    if isinstance(pid, int) and is_process_alive(pid):
        stopped = terminate_pid(pid)
    if isinstance(port, int) and is_web_healthy(port):
        stopped = stop_server_by_port(port) or stopped
    clear_web_runtime(paths)
    return stopped


def create_detached_process(
    cmd: list[str],
    cwd: Path | None = None,
    *,
    log_file: Path | None = None,
    env: dict[str, str] | None = None,
) -> subprocess.Popen:
    """启动与终端输入/输出完全分离的后台进程。"""
    log_handle = None
    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        rotate_log_if_needed(log_file, max_bytes=LOG_MAX_BYTES)
        log_handle = log_file.open("ab")
    options: dict = {
        "cwd": str(cwd) if cwd else None,
        "env": env,
        "stdin": subprocess.DEVNULL,
        "stdout": log_handle if log_handle is not None else subprocess.DEVNULL,
        "stderr": log_handle if log_handle is not None else subprocess.DEVNULL,
    }
    if sys.platform.startswith("win"):
        creation_flags = 0
        if hasattr(subprocess, "CREATE_NEW_PROCESS_GROUP"):
            creation_flags |= subprocess.CREATE_NEW_PROCESS_GROUP
        if hasattr(subprocess, "DETACHED_PROCESS"):
            creation_flags |= subprocess.DETACHED_PROCESS
        options["creationflags"] = creation_flags
    else:
        options["start_new_session"] = True
    try:
        return subprocess.Popen(cmd, **options)
    finally:
        if log_handle is not None:
            log_handle.close()


def wait_for_web(
    port: int,
    host: str = DEFAULT_WEB_HOST,
    proc: subprocess.Popen | None = None,
    *,
    timeout: float = 15.0,
) -> dict | None:
    """等待 Boss Web /api/health 就绪，最多等待 timeout 秒。"""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        health = is_web_healthy(port, host)
        if health is not None:
            return health
        if proc is not None and proc.poll() is not None:
            return is_web_healthy(port, host)
        time.sleep(0.15)
    return None


def run_web_foreground(
    repo_root: Path,
    *,
    host: str = DEFAULT_WEB_HOST,
    port: int = DEFAULT_WEB_PORT,
    managed_by: str = "launchd",
) -> int:
    """前台托管 Boss Web 进程（供 launchd / systemd / schtasks 直接调用）。"""
    resolved_root = repo_root.resolve()
    paths = ServicePaths(resolved_root)
    paths.logs_dir.mkdir(parents=True, exist_ok=True)
    rotate_log_if_needed(paths.web_log_file, max_bytes=LOG_MAX_BYTES)

    try:
        cmd = build_web_server_command(resolved_root, host, port)
    except RuntimeError as exc:
        append_log_line(paths.web_log_file, f"❌ Boss Web 启动失败：{exc}")
        print(f"❌ {exc}", file=sys.stderr)
        return 1

    env = build_job_env(resolved_root)
    env["BOSS_WEB_HOST"] = host
    env["BOSS_WEB_PORT"] = str(port)
    append_log_line(
        paths.web_log_file,
        f"=== 启动 Boss Web 守护服务 (host={host}, port={port}, managedBy={managed_by}) ===",
    )
    with paths.web_log_file.open("ab") as log_fh:
        proc = subprocess.Popen(
            cmd,
            cwd=str(resolved_root),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log_fh,
            stderr=log_fh,
        )

        def _forward_signal(signum: int, _frame) -> None:
            if proc.poll() is None:
                with contextlib.suppress(ProcessLookupError, PermissionError):
                    proc.send_signal(signum)

        prev_sigterm = signal.signal(signal.SIGTERM, _forward_signal)
        prev_sigint = signal.signal(signal.SIGINT, _forward_signal)
        save_web_runtime(
            paths,
            {
                "pid": proc.pid,
                "host": host,
                "port": port,
                "startedAt": iso_now(),
                "managedBy": managed_by,
                "version": 1,
            },
        )
        try:
            return proc.wait()
        finally:
            signal.signal(signal.SIGTERM, prev_sigterm)
            signal.signal(signal.SIGINT, prev_sigint)
            current = load_web_runtime(paths)
            if current and current.get("pid") == proc.pid:
                clear_web_runtime(paths)
            append_log_line(
                paths.web_log_file,
                f"=== Boss Web 守护服务已退出 (pid={proc.pid}, code={proc.returncode}) ===",
            )


def ensure_web_running(
    repo_root: Path,
    *,
    host: str | None = None,
    port: int | None = None,
    timeout: float = 15.0,
) -> dict:
    """确保 Boss Web 可访问；未运行时按需以 detached 模式后台拉起。"""
    resolved_root = repo_root.resolve()
    paths = ServicePaths(resolved_root)
    resolved_host, resolved_port = resolve_web_endpoint(paths, host=host, port=port)

    health = is_web_healthy(resolved_port, resolved_host)
    if health is not None:
        return {"host": resolved_host, "port": resolved_port, "started": False, "health": health}

    with acquire_job_lock(paths.web_lock_file, blocking=True):
        health = is_web_healthy(resolved_port, resolved_host)
        if health is not None:
            return {"host": resolved_host, "port": resolved_port, "started": False, "health": health}

        cmd = build_web_server_command(resolved_root, resolved_host, resolved_port)
        env = build_job_env(resolved_root)
        env["BOSS_WEB_HOST"] = resolved_host
        env["BOSS_WEB_PORT"] = str(resolved_port)
        append_log_line(
            paths.web_log_file,
            f"=== 按需后台启动 Boss Web (host={resolved_host}, port={resolved_port}, managedBy=detached) ===",
        )
        proc = create_detached_process(
            cmd,
            cwd=resolved_root,
            log_file=paths.web_log_file,
            env=env,
        )
        save_web_runtime(
            paths,
            {
                "pid": proc.pid,
                "host": resolved_host,
                "port": resolved_port,
                "startedAt": iso_now(),
                "managedBy": "detached",
                "version": 1,
            },
        )
        health = wait_for_web(resolved_port, resolved_host, proc, timeout=timeout)
        if health is None:
            terminate_pid(proc.pid)
            clear_web_runtime(paths)
            raise RuntimeError(
                f"Boss Web 启动超时（http://{resolved_host}:{resolved_port}），"
                f"请检查日志：{paths.web_log_file}"
            )
        return {
            "host": resolved_host,
            "port": resolved_port,
            "pid": proc.pid,
            "started": True,
            "managedBy": "detached",
            "health": health,
        }
