#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss 网页代码编辑器服务（基于 coderaft，闲置 2 小时自动关闭）。"""

from __future__ import annotations

import http.client
import json
from pathlib import Path
import socket
import subprocess
import sys
import time
import webbrowser

from boss_runtime import resolve_runtime_executable
from boss_service_state import ServiceRegistry
from service_web_runner import create_detached_process, is_process_alive, stop_server_by_port

ROOT_DIR = Path(__file__).resolve().parent.parent
SERVICE_STATE_DIR = ROOT_DIR / ".local"
HEALTH_PATH = "/healthz"
DEFAULT_CODE_PORT = 6063
DEFAULT_CODE_EXTENSIONS = [
    "ms-ceintl.vscode-language-pack-zh-hans",
    "catppuccin.catppuccin-vsc",
    "catppuccin.catppuccin-vsc-icons",
    "pkief.material-product-icons",
    "usernamehw.errorlens",
    "dbaeumer.vscode-eslint",
    "vue.volar",
    "golang.go",
    "unifiedjs.vscode-mdx",
    "ms-python.python",
]

CODE_USAGE = """用法: boss code [stop] [项目路径] [-p, --port <端口>]

启动或停止轻量网页 VS Code 编辑器（基于 coderaft），闲置 2 小时自动关闭。

参数:
  stop              停止当前项目的网页编辑器
  项目路径          要打开的项目目录，默认为当前目录
  -p, --port <端口> 指定端口，默认 6063
  -h, --help        显示帮助信息"""


def get_bun_executable() -> str:
    """返回沙盒 Bun；未安装时给出明确的修复提示。"""
    return str(resolve_runtime_executable("bun", ROOT_DIR))


def is_port_in_use(port: int) -> bool:
    """检测指定端口是否已被占用（同时检查 IPv4 与 IPv6）。"""
    for family, host in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                sock.settimeout(0.5)
                if sock.connect_ex((host, port)) == 0:
                    return True
        except OSError:
            pass
    return False


def find_available_port(start_port: int, max_attempts: int = 20) -> int:
    """从指定端口开始寻找空闲端口。"""
    for port in range(start_port, start_port + max_attempts):
        if not is_port_in_use(port):
            return port
    raise RuntimeError(f"从 {start_port} 开始的 {max_attempts} 个端口均已被占用")


def is_http_ready(port: int, path: str) -> bool:
    """直接访问本机服务，不经过系统代理，兼容仅监听 IPv6 的服务。"""
    for host in ("127.0.0.1", "::1"):
        conn = http.client.HTTPConnection(host, port, timeout=0.5)
        try:
            conn.request("GET", path)
            response = conn.getresponse()
            response.read()
            if 200 <= response.status < 400:
                return True
        except (OSError, http.client.HTTPException):
            pass
        finally:
            conn.close()
    return False


def wait_for_service(
    port: int,
    path: str,
    proc: subprocess.Popen,
    timeout: int = 30,
) -> bool:
    """等待服务真正可访问，避免启动中的重复调用再次开新进程。"""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if is_http_ready(port, path):
            return True
        if proc.poll() is not None:
            return is_http_ready(port, path)
        time.sleep(0.1)
    return False


def wants_help(args: list[str]) -> bool:
    return any(arg in ("-h", "--help") for arg in args)


def parse_service_args(args: list[str], default_port: int) -> tuple[Path, int, bool, bool]:
    """解析项目路径、停止标记和端口参数。"""
    project_root = Path.cwd()
    port = default_port
    is_stop = False
    port_explicit = False
    index = 0
    while index < len(args):
        arg = args[index]
        if arg == "stop":
            is_stop = True
            index += 1
        elif arg in ("--port", "-p"):
            if index + 1 >= len(args):
                raise ValueError("--port 需要提供端口号参数")
            try:
                port = int(args[index + 1])
            except ValueError as error:
                raise ValueError(f"端口必须是纯数字: {args[index + 1]}") from error
            port_explicit = True
            index += 2
        elif arg.startswith("--port="):
            try:
                port = int(arg.split("=", 1)[1])
            except ValueError as error:
                raise ValueError(f"端口必须是纯数字: {arg}") from error
            port_explicit = True
            index += 1
        elif not arg.startswith("-"):
            project_root = Path(arg).resolve()
            index += 1
        else:
            raise ValueError(f"未知选项: {arg}")
    if not 1 <= port <= 65535:
        raise ValueError(f"端口必须在 1-65535 之间: {port}")
    return project_root.resolve(), port, is_stop, port_explicit


def find_running_code_server(project_root: Path) -> tuple[int, int] | None:
    """兼容发现尚未写入运行记录的 coderaft，返回 PID 和端口。"""
    try:
        out = subprocess.check_output("ps -eo pid,command", shell=True, text=True)
        target = str(project_root.resolve())
        for line in out.splitlines():
            if "coderaft" not in line or "--default-folder" not in line:
                continue
            parts = line.split()
            folder_index = parts.index("--default-folder")
            if folder_index + 1 >= len(parts) or str(Path(parts[folder_index + 1]).resolve()) != target:
                continue
            for flag in ("-p", "--port"):
                if flag in parts and parts.index(flag) + 1 < len(parts):
                    return int(parts[0]), int(parts[parts.index(flag) + 1])
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return None


def find_running_code_record(
    registry: ServiceRegistry,
    project_root: Path,
) -> dict | None:
    """返回当前项目仍可访问的 code 服务记录，并清理失效记录。"""
    record = registry.get("code", project_root)
    if record:
        pid = record.get("pid")
        if (
            isinstance(pid, int)
            and is_process_alive(pid)
            and is_http_ready(record["port"], HEALTH_PATH)
        ):
            return record
        registry.remove("code", project_root)

    detected = find_running_code_server(project_root)
    if detected and is_http_ready(detected[1], HEALTH_PATH):
        return registry.put("code", project_root, detected[1], detected[0])
    return None


def stop_code_service(
    registry: ServiceRegistry,
    project_root: Path,
    requested_port: int,
    port_explicit: bool,
) -> int:
    """优先停止当前项目记录的服务，仅显式指定端口时按端口停止。"""
    with registry.locked():
        record = find_running_code_record(registry, project_root)
        if record:
            port = record["port"]
        elif port_explicit:
            port = requested_port
        else:
            print("ℹ️  当前项目没有运行中的网页编辑器。")
            return 0

        print(f"⏹️  正在停止端口 {port} 的网页编辑器...")
        stopped = stop_server_by_port(port)
        if record and (stopped or not is_port_in_use(port)):
            registry.remove("code", project_root)
        if stopped:
            print(f"✓ 端口 {port} 对应的网页编辑器已停止。")
        else:
            print(f"ℹ️  端口 {port} 当前没有可停止的服务。")
        return 0


def _build_daemon_script(port: int, project_root: Path, bun_bin: str) -> str:
    extension_args: list[str] = []
    for extension in DEFAULT_CODE_EXTENSIONS:
        extension_args.extend(["--preinstall-extension", extension])
    return f"""
import subprocess, time, urllib.request, json, webbrowser

port = {port}
folder = {json.dumps(str(project_root))}
bun_bin = {json.dumps(bun_bin)}
ext_args = {json.dumps(extension_args)}
cmd = [bun_bin, "x", "coderaft", "-p", str(port), "--default-folder", folder, "--no-tui"] + ext_args
proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(30):
    time.sleep(0.3)
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{{port}}/healthz", timeout=1)
        webbrowser.open(f"http://localhost:{{port}}")
        break
    except Exception:
        pass
last_active = time.time()
last_heartbeat = None
while True:
    time.sleep(60)
    if proc.poll() is not None:
        break
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{{port}}/healthz", timeout=2) as resp:
            data = json.loads(resp.read().decode())
            heartbeat = data.get("lastHeartbeat")
            if heartbeat != last_heartbeat:
                last_heartbeat = heartbeat
                last_active = time.time()
    except Exception:
        pass
    if time.time() - last_active > 7200:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        break
"""


def cmd_code(args: list[str]) -> int:
    """启动、复用或停止带闲置自动关闭的网页编辑器。"""
    if wants_help(args):
        print(CODE_USAGE)
        return 0
    try:
        project_root, port, is_stop, port_explicit = parse_service_args(args, DEFAULT_CODE_PORT)
    except ValueError as error:
        print(f"❌ {error}", file=sys.stderr)
        return 1

    registry = ServiceRegistry(SERVICE_STATE_DIR)
    if is_stop:
        return stop_code_service(registry, project_root, port, port_explicit)

    try:
        with registry.locked():
            record = find_running_code_record(registry, project_root)
            if record:
                url = f"http://localhost:{record['port']}"
                print(f"ℹ️  当前工作区已在运行网页编辑器 (端口: {record['port']})，正在打开...")
                webbrowser.open(url)
                return 0

            project_root.mkdir(parents=True, exist_ok=True)
            if is_port_in_use(port):
                next_port = find_available_port(port + 1)
                print(f"ℹ️  默认端口 {port} 已被占用，已自动换用新端口: {next_port}")
                port = next_port
            bun_bin = get_bun_executable()
            daemon_script = _build_daemon_script(port, project_root, bun_bin)
            proc = create_detached_process([sys.executable, "-c", daemon_script])
            if not wait_for_service(port, HEALTH_PATH, proc):
                proc.terminate()
                stop_server_by_port(port)
                print("❌ 网页编辑器启动失败，请检查端口和运行环境。", file=sys.stderr)
                return 1
            record = registry.put("code", project_root, port, proc.pid)
    except (OSError, RuntimeError) as error:
        print(f"❌ {error}", file=sys.stderr)
        return 1

    print(
        f"""
==================================================
🛶 网页代码编辑器 (coderaft) 已在后台启动！
--------------------------------------------------
📌 访问地址: http://localhost:{record['port']}
📁 工作区路径: {project_root}
⚡ 守护机制:   已自动打开浏览器，连续 2 小时闲置后自动关闭
💡 停止服务:   boss code stop {project_root}
==================================================
""".strip()
    )
    return 0
