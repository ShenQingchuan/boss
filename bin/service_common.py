#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss 后台服务公共基础设施（路径、调度规则、状态快照、锁、日志与环境变量）。"""

from __future__ import annotations

import contextlib
from dataclasses import dataclass, field
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from typing import Iterator

BIN_DIR = Path(__file__).resolve().parent
ROOT_DIR = BIN_DIR.parent

DEFAULT_DAILY_AT = "09:00"
DEFAULT_SCOPE = "all"
DEFAULT_LOG_LINES = 50
LOG_MAX_BYTES = 2 * 1024 * 1024  # 2 MiB

DEFAULT_WEB_HOST = "127.0.0.1"
DEFAULT_WEB_PORT = 3055
WEB_HEALTH_PATH = "/api/health"

MACOS_LABEL = "com.shenqingchuan.boss.sync"
LINUX_SERVICE_NAME = "boss-sync.service"
LINUX_TIMER_NAME = "boss-sync.timer"
WINDOWS_TASK_NAME = "BossSkillSync"

WEB_MACOS_LABEL = "com.shenqingchuan.boss.web"
WEB_LINUX_SERVICE_NAME = "boss-web.service"
WEB_WINDOWS_TASK_NAME = "BossWebDaemon"

SCOPE_LABELS = {
    "all": "全部已启用 Profile（默认 + 私有 Profile）",
    "only-private": "仅已启用的私有 Profile",
}

_TIME_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")
_INTERVAL_RE = re.compile(r"^([1-9]\d*)([hmHM])$")

_SYSTEMD_NO_SESSION_PATTERNS = (
    "failed to connect to bus", "failed to connect to user scope bus",
    "system has not been booted with systemd", "no medium found",
    "dbus_session_bus_address", "xdg_runtime_dir", "cannot connect to user bus",
    "failed to get d-bus connection", "transport endpoint is not connected",
    "connection refused",
)


class ServiceBackendError(RuntimeError):
    """平台服务后端执行失败时抛出的友好异常。"""

    def __init__(self, message: str, *, hint: str | None = None) -> None:
        super().__init__(message)
        self.hint = hint


@dataclass(frozen=True)
class ServicePaths:
    """本机后台服务（sync + web）使用的 .local 路径集合。"""

    repo_root: Path

    @property
    def local_dir(self) -> Path: return self.repo_root / ".local"
    @property
    def config_file(self) -> Path: return self.local_dir / "sync-service.json"
    @property
    def state_file(self) -> Path: return self.local_dir / "sync-service-state.json"
    @property
    def lock_file(self) -> Path: return self.local_dir / "sync-service.lock"
    @property
    def logs_dir(self) -> Path: return self.local_dir / "logs"
    @property
    def log_file(self) -> Path: return self.logs_dir / "sync-service.log"
    @property
    def launchd_log_file(self) -> Path: return self.logs_dir / "sync-service-launchd.log"
    @property
    def windows_task_xml(self) -> Path: return self.local_dir / "sync-service-task.xml"
    @property
    def web_config_file(self) -> Path: return self.local_dir / "web-service.json"
    @property
    def web_runtime_file(self) -> Path: return self.local_dir / "web-service-runtime.json"
    @property
    def web_lock_file(self) -> Path: return self.local_dir / "web-service.lock"
    @property
    def web_log_file(self) -> Path: return self.logs_dir / "web-service.log"
    @property
    def web_launchd_log_file(self) -> Path: return self.logs_dir / "web-service-launchd.log"
    @property
    def web_windows_task_xml(self) -> Path: return self.local_dir / "web-service-task.xml"


@dataclass(frozen=True)
class ScheduleSpec:
    """定时调度规则（每日固定时间点或按固定时间间隔）。"""

    mode: str  # "daily" | "interval"
    at: str | None = None
    hour: int | None = None
    minute: int | None = None
    interval: str | None = None
    interval_value: int | None = None
    interval_unit: str | None = None  # "h" | "m"
    interval_seconds: int | None = None

    def describe(self) -> str:
        if self.mode == "daily" and self.at:
            return f"每天 {self.at}"
        if self.mode == "interval" and self.interval_value and self.interval_unit:
            return f"每 {self.interval_value} {'小时' if self.interval_unit == 'h' else '分钟'}"
        return "未知调度规则"

    def to_dict(self) -> dict:
        return {
            "mode": self.mode, "at": self.at, "hour": self.hour, "minute": self.minute,
            "interval": self.interval, "intervalValue": self.interval_value,
            "intervalUnit": self.interval_unit, "intervalSeconds": self.interval_seconds,
            "description": self.describe(),
        }

    @classmethod
    def from_dict(cls, data: dict) -> ScheduleSpec:
        mode = data.get("mode")
        if mode == "daily" and isinstance(data.get("at"), str):
            return parse_daily_time(data["at"])
        if mode == "interval" and isinstance(data.get("interval"), str):
            return parse_interval(data["interval"])
        raise ValueError(f"无效的调度配置：{data!r}")


@dataclass
class BackendStatus:
    """系统级后台服务实时状态快照。"""

    platform_key: str
    backend_name: str
    installed: bool
    enabled: bool
    active: bool
    backend_available: bool = True
    backend_error: str | None = None
    backend_hint: str | None = None
    config_paths: list[str] = field(default_factory=list)
    next_trigger: str | None = None
    detail: str | None = None

    def status_label(self) -> str:
        if not self.backend_available:
            return "环境不可用"
        if self.installed and (self.active or self.enabled):
            return "运行中（已启用）"
        return "已安装（已停用）" if self.installed else "未安装"


def parse_daily_time(value: str) -> ScheduleSpec:
    """解析 --at HH:MM（24 小时制 00:00~23:59）。"""
    match = _TIME_RE.fullmatch(value.strip())
    if not match:
        raise ValueError(f"无效的时间格式：{value!r}（请使用 24 小时制 HH:MM，例如 09:00 或 23:59）")
    hour, minute = int(match.group(1)), int(match.group(2))
    return ScheduleSpec(mode="daily", at=f"{hour:02d}:{minute:02d}", hour=hour, minute=minute)


def parse_interval(value: str) -> ScheduleSpec:
    """解析 --interval <Nh|Nm>（正整数小时或分钟，如 6h、30m）。"""
    match = _INTERVAL_RE.fullmatch(value.strip())
    if not match:
        raise ValueError(f"无效的时间间隔：{value!r}（请使用正整数 + h/m，例如 6h、30m）")
    amount, unit = int(match.group(1)), match.group(2).lower()
    return ScheduleSpec(
        mode="interval", interval=f"{amount}{unit}", interval_value=amount,
        interval_unit=unit, interval_seconds=amount * (3600 if unit == "h" else 60),
    )


def default_schedule() -> ScheduleSpec:
    return parse_daily_time(DEFAULT_DAILY_AT)


def resolve_python_executable(python_exe: str | None = None) -> str:
    """返回当前 Python 解释器的绝对路径（保留 venv/shim 路径不做 symlink 穿透）。"""
    return os.path.abspath(python_exe or sys.executable)


def resolve_windows_python(python_exe: str | None = None) -> str:
    """Windows 上优先选用同目录的 pythonw.exe，避免后台执行时闪烁黑窗。"""
    exe_path = Path(resolve_python_executable(python_exe))
    if exe_path.name.lower() == "pythonw.exe":
        return str(exe_path)
    candidate = exe_path.with_name("pythonw.exe")
    return str(candidate if candidate.is_file() else exe_path)


def build_job_env(
    repo_root: Path,
    base_env: dict[str, str] | None = None,
    *,
    is_windows: bool | None = None,
    home_dir: Path | None = None,
) -> dict[str, str]:
    """补全后台任务执行时的 PATH 与编码环境变量，避免 launchd/systemd 找不到工具。"""
    env = dict(os.environ if base_env is None else base_env)
    windows = sys.platform.startswith("win") if is_windows is None else is_windows
    home = home_dir if home_dir is not None else Path.home()
    sep = ";" if windows else ":"
    existing = [item for item in env.get("PATH", "").split(sep) if item]
    if windows:
        sys_root = env.get("SystemRoot") or r"C:\Windows"
        extras = [
            str(repo_root / ".runtime" / "bin"), str(home / ".local" / "bin"),
            r"C:\Program Files\Git\cmd", r"C:\Program Files\Git\bin",
            os.path.join(sys_root, "System32"),
        ]
    else:
        extras = [
            str(repo_root / ".runtime" / "bin"), str(home / ".local" / "bin"),
            "/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin",
            "/usr/bin", "/bin", "/usr/sbin", "/sbin",
        ]
    merged: list[str] = []
    seen: set[str] = set()
    for entry in [*existing, *extras]:
        key = entry.lower() if windows else entry
        if key not in seen:
            seen.add(key)
            merged.append(entry)
    env["PATH"] = sep.join(merged)
    env.setdefault("PYTHONIOENCODING", "utf-8")
    env.setdefault("PYTHONUNBUFFERED", "1")
    return env


def atomic_write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, path)


def read_json_dict(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return None
    return data if isinstance(data, dict) else None


def iso_now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def log_timestamp() -> str:
    return datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S")


def load_service_config(paths: ServicePaths) -> dict | None:
    return read_json_dict(paths.config_file)


def save_service_config(
    paths: ServicePaths, *, schedule: ScheduleSpec, scope: str, platform_key: str
) -> dict:
    payload = {
        "version": 1, "schedule": schedule.to_dict(), "scope": scope,
        "platform": platform_key, "repoRoot": str(paths.repo_root.resolve()),
        "updatedAt": iso_now(),
    }
    atomic_write_json(paths.config_file, payload)
    return payload


def load_last_run_state(paths: ServicePaths) -> dict | None:
    return read_json_dict(paths.state_file)


def save_last_run_state(paths: ServicePaths, state: dict) -> None:
    atomic_write_json(paths.state_file, state)


def load_web_config(paths: ServicePaths) -> dict | None:
    return read_json_dict(paths.web_config_file)


def save_web_config(paths: ServicePaths, *, host: str, port: int, platform_key: str) -> dict:
    payload = {
        "version": 1, "host": host, "port": port, "platform": platform_key,
        "repoRoot": str(paths.repo_root.resolve()), "updatedAt": iso_now(),
    }
    atomic_write_json(paths.web_config_file, payload)
    return payload


def load_web_runtime(paths: ServicePaths) -> dict | None:
    return read_json_dict(paths.web_runtime_file)


def save_web_runtime(paths: ServicePaths, payload: dict) -> None:
    atomic_write_json(paths.web_runtime_file, payload)


def clear_web_runtime(paths: ServicePaths) -> None:
    with contextlib.suppress(OSError):
        paths.web_runtime_file.unlink()


def rotate_log_if_needed(log_file: Path, max_bytes: int = LOG_MAX_BYTES) -> bool:
    """日志超过上限时轮转为 .1 备份（覆盖旧备份），防止无限增长。"""
    try:
        if log_file.is_file() and log_file.stat().st_size >= max_bytes:
            os.replace(log_file, log_file.with_name(log_file.name + ".1"))
            return True
    except OSError:
        return False
    return False


@contextlib.contextmanager
def acquire_job_lock(lock_file: Path, *, blocking: bool = False) -> Iterator[bool]:
    """跨平台文件锁（默认非阻塞，防止后台定时任务与手动执行重叠）。"""
    lock_file.parent.mkdir(parents=True, exist_ok=True)
    with lock_file.open("a+b") as handle:
        if os.name == "nt":
            import msvcrt

            handle.seek(0, os.SEEK_END)
            if handle.tell() == 0:
                handle.write(b"\0")
                handle.flush()
            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK if blocking else msvcrt.LK_NBLCK, 1)
            except OSError:
                yield False
                return
            try:
                yield True
            finally:
                handle.seek(0)
                with contextlib.suppress(OSError):
                    msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX if blocking else (fcntl.LOCK_EX | fcntl.LOCK_NB))
            except OSError:
                yield False
                return
            try:
                yield True
            finally:
                with contextlib.suppress(OSError):
                    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def summarize_output(lines: list[str], max_lines: int = 5) -> str:
    non_empty = [line.strip() for line in lines if line.strip()]
    return "\n".join(non_empty[-max_lines:]) if non_empty else ""


def append_log_line(log_file: Path, text: str) -> None:
    log_file.parent.mkdir(parents=True, exist_ok=True)
    with log_file.open("a", encoding="utf-8") as fh:
        fh.write(f"[{log_timestamp()}] {text}\n")


def run_cmd(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd, stdin=subprocess.DEVNULL, capture_output=True,
        text=True, encoding="utf-8", errors="replace", check=False,
    )


def systemd_quote(value: str) -> str:
    if not value or any(ch in value for ch in ' \t\n\r"\'\\'):
        return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return value


def is_systemd_no_session_error(output: str) -> bool:
    lowered = output.lower()
    return any(pattern in lowered for pattern in _SYSTEMD_NO_SESSION_PATTERNS)


def parse_schtasks_query_output(output: str) -> tuple[bool, bool, str | None]:
    """解析 schtasks /Query /FO LIST /V 输出（兼容中英文 Windows）。"""
    status_val = task_state_val = ""
    next_run: str | None = None
    for raw_line in output.splitlines():
        if ":" not in raw_line and "：" not in raw_line:
            continue
        sep = ":" if ":" in raw_line else "："
        key, val = raw_line.split(sep, 1)
        key_norm, val_clean = key.strip().lower(), val.strip()
        if key_norm in ("status", "状态"):
            status_val = val_clean
        elif key_norm in ("scheduled task state", "计划任务状态"):
            task_state_val = val_clean
        elif key_norm in ("next run time", "下次运行时间"):
            if val_clean and val_clean.lower() not in ("n/a", "disabled", "不适用", "已禁用"):
                next_run = val_clean
    disabled = ("disabled", "已禁用")
    if any(t in status_val.lower() for t in disabled) or any(t in task_state_val.lower() for t in disabled):
        return False, False, next_run
    ready = ("ready", "running", "就绪", "正在运行")
    enabled = any(t in task_state_val.lower() for t in ("enabled", "已启用")) or any(
        t in status_val.lower() for t in ready
    )
    active = any(t in status_val.lower() for t in ready) or enabled
    return enabled, active, next_run


def detect_platform(platform_name: str | None = None) -> str:
    plat = (platform_name or sys.platform).lower()
    if plat in ("darwin", "macos"):
        return "macos"
    if plat.startswith("win"):
        return "windows"
    if plat.startswith("linux"):
        return "linux"
    raise ServiceBackendError(
        f"当前操作系统不受支持：{plat}",
        hint="boss service 目前支持 macOS (launchd)、Linux (systemd --user) 与 Windows (Task Scheduler)；你仍可执行 boss service run 手动同步。",
    )


def parse_port(raw: str) -> int:
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"端口必须是纯数字：{raw}") from exc
    if not 1 <= value <= 65535:
        raise ValueError(f"端口必须在 1-65535 之间：{value}")
    return value


_atomic_write_json = atomic_write_json
_read_json_dict = read_json_dict
_iso_now = iso_now
_log_timestamp = log_timestamp
_append_log_line = append_log_line
_run_cmd = run_cmd
_systemd_quote = systemd_quote
