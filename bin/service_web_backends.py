#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss Web 常驻守护服务的跨平台用户态后端（launchd / systemd --user / Task Scheduler）。"""

from __future__ import annotations

import contextlib
import os
from pathlib import Path
import plistlib
import shutil
from xml.sax.saxutils import escape as xml_escape

from service_common import (
    BackendStatus, DEFAULT_WEB_HOST, DEFAULT_WEB_PORT, ServiceBackendError,
    ServicePaths, WEB_LINUX_SERVICE_NAME, WEB_MACOS_LABEL, WEB_WINDOWS_TASK_NAME,
    build_job_env, detect_platform, is_systemd_no_session_error,
    parse_schtasks_query_output, resolve_python_executable,
    resolve_windows_python, run_cmd as _run_cmd, systemd_quote as _systemd_quote,
)


class WebServiceBackend:
    """跨平台 Boss Web 常驻守护后端基类。"""

    platform_key: str = "unknown"
    backend_name: str = "Unknown"
    managed_by: str = "unknown"

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None, python_exe: str | None = None
    ) -> None:
        self.repo_root = repo_root.resolve()
        self.paths = ServicePaths(self.repo_root)
        self.home_dir = home_dir if home_dir is not None else Path.home()
        self.python_exe = resolve_python_executable(python_exe)
        self.boss_cli = (self.repo_root / "bin" / "boss").resolve()

    def config_paths(self) -> list[str]: return []
    def start(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> None: raise NotImplementedError
    def stop(self) -> bool: raise NotImplementedError
    def uninstall(self) -> bool: raise NotImplementedError
    def status(self) -> BackendStatus: raise NotImplementedError


class MacOSWebLaunchdBackend(WebServiceBackend):
    """macOS launchd 常驻 LaunchAgent（KeepAlive + RunAtLoad）。"""

    platform_key = "macos"
    backend_name = "macOS launchd (KeepAlive)"
    managed_by = "launchd"

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None,
        python_exe: str | None = None, uid: int | None = None,
    ) -> None:
        super().__init__(repo_root, home_dir=home_dir, python_exe=python_exe)
        self._uid = uid
        self.label = WEB_MACOS_LABEL

    @property
    def uid(self) -> int:
        if self._uid is not None:
            return self._uid
        getuid = getattr(os, "getuid", None)
        return int(getuid()) if callable(getuid) else 501

    @property
    def domain_target(self) -> str: return f"gui/{self.uid}"
    @property
    def service_target(self) -> str: return f"{self.domain_target}/{self.label}"
    @property
    def plist_path(self) -> Path:
        return self.home_dir / "Library" / "LaunchAgents" / f"{self.label}.plist"

    def config_paths(self) -> list[str]: return [str(self.plist_path)]

    def build_plist_dict(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> dict:
        env = build_job_env(self.repo_root, is_windows=False, home_dir=self.home_dir)
        return {
            "Label": self.label,
            "ProgramArguments": [
                self.python_exe, str(self.boss_cli), "service", "_run-web",
                "--host", host, "--port", str(port), "--managed-by", self.managed_by,
            ],
            "WorkingDirectory": str(self.repo_root),
            "RunAtLoad": True,
            "KeepAlive": True,
            "StandardOutPath": str(self.paths.web_launchd_log_file),
            "StandardErrorPath": str(self.paths.web_launchd_log_file),
            "EnvironmentVariables": {
                "PATH": env["PATH"], "PYTHONIOENCODING": "utf-8",
                "BOSS_WEB_HOST": host, "BOSS_WEB_PORT": str(port),
            },
        }

    def render_plist(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> bytes:
        return plistlib.dumps(self.build_plist_dict(host, port), fmt=plistlib.FMT_XML, sort_keys=True)

    def _ensure_launchctl(self) -> None:
        if shutil.which("launchctl") is None:
            raise ServiceBackendError("未找到 launchctl 命令，无法管理 macOS Boss Web 守护服务。")

    def start(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> None:
        self._ensure_launchctl()
        self.plist_path.parent.mkdir(parents=True, exist_ok=True)
        self.paths.logs_dir.mkdir(parents=True, exist_ok=True)
        self.plist_path.write_bytes(self.render_plist(host, port))
        _run_cmd(["launchctl", "bootout", self.service_target])
        _run_cmd(["launchctl", "enable", self.service_target])
        res = _run_cmd(["launchctl", "bootstrap", self.domain_target, str(self.plist_path)])
        if res.returncode != 0:
            raise ServiceBackendError(
                f"启动 Boss Web LaunchAgent 失败：{(res.stderr or res.stdout).strip() or f'退出码 {res.returncode}'}",
                hint=f"请确认当前处于 macOS GUI 用户会话（{self.domain_target}）。",
            )

    def stop(self) -> bool:
        self._ensure_launchctl()
        was_present = self.plist_path.is_file()
        res = _run_cmd(["launchctl", "bootout", self.service_target])
        _run_cmd(["launchctl", "disable", self.service_target])
        return was_present or res.returncode == 0

    def uninstall(self) -> bool:
        removed = shutil.which("launchctl") is not None and _run_cmd(["launchctl", "bootout", self.service_target]).returncode == 0
        if self.plist_path.exists():
            self.plist_path.unlink()
            removed = True
        return removed

    def status(self) -> BackendStatus:
        installed = self.plist_path.is_file()
        if shutil.which("launchctl") is None:
            return BackendStatus(
                self.platform_key, self.backend_name, installed, False, False,
                backend_available=False, backend_error="未找到 launchctl 命令。", config_paths=self.config_paths(),
            )
        loaded = _run_cmd(["launchctl", "print", self.service_target]).returncode == 0
        return BackendStatus(
            self.platform_key, self.backend_name, installed or loaded, loaded, loaded,
            config_paths=self.config_paths(), detail=f"LaunchAgent: {self.service_target}",
        )


class LinuxWebSystemdBackend(WebServiceBackend):
    """Linux systemd --user 常驻服务后端（Type=simple + Restart=on-failure）。"""

    platform_key = "linux"
    backend_name = "Linux systemd --user"
    managed_by = "systemd"

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None,
        python_exe: str | None = None, xdg_config_home: str | None = None,
    ) -> None:
        super().__init__(repo_root, home_dir=home_dir, python_exe=python_exe)
        self._xdg_config_home = xdg_config_home

    @property
    def unit_dir(self) -> Path:
        xdg = self._xdg_config_home if self._xdg_config_home is not None else os.environ.get("XDG_CONFIG_HOME")
        return (Path(xdg) if xdg else (self.home_dir / ".config")) / "systemd" / "user"

    @property
    def service_path(self) -> Path: return self.unit_dir / WEB_LINUX_SERVICE_NAME
    def config_paths(self) -> list[str]: return [str(self.service_path)]

    def render_service_unit(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> str:
        exec_start = " ".join([
            _systemd_quote(self.python_exe), _systemd_quote(str(self.boss_cli)),
            "service", "_run-web", "--host", _systemd_quote(host),
            "--port", str(port), "--managed-by", self.managed_by,
        ])
        return (
            "[Unit]\nDescription=Boss Web Workspace Daemon\nAfter=network.target\n\n"
            f"[Service]\nType=simple\nWorkingDirectory={self.repo_root}\n"
            f"ExecStart={exec_start}\nRestart=on-failure\nRestartSec=2\n\n"
            "[Install]\nWantedBy=default.target\n"
        )

    def _run_systemctl(self, *args: str, check: bool = True):
        if shutil.which("systemctl") is None:
            raise ServiceBackendError(
                "当前系统未安装 systemctl，无法管理 Boss Web systemd 服务。",
                hint="无 systemd 环境下可直接使用 `boss artifacts` 或 `boss kanban` 按需后台启动。",
            )
        res = _run_cmd(["systemctl", "--user", *args])
        combined = f"{res.stderr}\n{res.stdout}".strip()
        if res.returncode != 0 and is_systemd_no_session_error(combined):
            raise ServiceBackendError(
                "当前环境没有可用的 systemd --user 会话。",
                hint="无 systemd 会话时可直接使用 `boss artifacts` 或 `boss kanban` 自动后台拉起。",
            )
        if check and res.returncode != 0:
            raise ServiceBackendError(f"执行 systemctl --user {' '.join(args)} 失败：{combined or f'退出码 {res.returncode}'}")
        return res

    def start(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> None:
        if shutil.which("systemctl") is None:
            raise ServiceBackendError("当前系统未安装 systemctl，无法管理 Boss Web systemd 服务。")
        prev = self.service_path.read_text(encoding="utf-8") if self.service_path.exists() else None
        self.unit_dir.mkdir(parents=True, exist_ok=True)
        self.service_path.write_text(self.render_service_unit(host, port), encoding="utf-8")
        try:
            self._run_systemctl("daemon-reload", check=True)
            self._run_systemctl("enable", "--now", WEB_LINUX_SERVICE_NAME, check=True)
            self._run_systemctl("restart", WEB_LINUX_SERVICE_NAME, check=True)
        except ServiceBackendError:
            if prev is not None:
                self.service_path.write_text(prev, encoding="utf-8")
            elif self.service_path.exists():
                self.service_path.unlink()
            raise

    def stop(self) -> bool:
        existed = self.service_path.is_file()
        res = self._run_systemctl("disable", "--now", WEB_LINUX_SERVICE_NAME, check=False)
        if res.returncode != 0:
            if any(tok in f"{res.stderr}\n{res.stdout}".lower() for tok in ("does not exist", "not loaded", "not-found")):
                return existed
            if existed:
                raise ServiceBackendError(f"停止 {WEB_LINUX_SERVICE_NAME} 失败：{(res.stderr or res.stdout).strip()}")
        return existed or res.returncode == 0

    def uninstall(self) -> bool:
        removed = False
        if shutil.which("systemctl") is not None:
            with contextlib.suppress(ServiceBackendError):
                removed = self._run_systemctl("disable", "--now", WEB_LINUX_SERVICE_NAME, check=False).returncode == 0
        if self.service_path.exists():
            self.service_path.unlink()
            removed = True
        if shutil.which("systemctl") is not None:
            with contextlib.suppress(ServiceBackendError):
                self._run_systemctl("daemon-reload", check=False)
        return removed

    def status(self) -> BackendStatus:
        installed = self.service_path.is_file()
        try:
            a_res = self._run_systemctl("is-active", WEB_LINUX_SERVICE_NAME, check=False)
            e_res = self._run_systemctl("is-enabled", WEB_LINUX_SERVICE_NAME, check=False)
            active_text, enabled_text = a_res.stdout.strip(), e_res.stdout.strip()
            return BackendStatus(
                self.platform_key, self.backend_name, installed,
                e_res.returncode == 0 and enabled_text in ("enabled", "static"),
                a_res.returncode == 0 and active_text == "active",
                config_paths=self.config_paths(),
                detail=f"active={active_text or 'inactive'}, enabled={enabled_text or 'disabled'}",
            )
        except ServiceBackendError as exc:
            return BackendStatus(
                self.platform_key, self.backend_name, installed, False, False,
                backend_available=False, backend_error=str(exc),
                backend_hint=exc.hint, config_paths=self.config_paths(),
            )


class WindowsWebTaskSchedulerBackend(WebServiceBackend):
    """Windows Task Scheduler 常驻后端（LogonTrigger + ExecutionTimeLimit=PT0S）。"""

    platform_key = "windows"
    backend_name = "Windows Task Scheduler (LogonTrigger)"
    managed_by = "schtasks"

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None, python_exe: str | None = None
    ) -> None:
        super().__init__(repo_root, home_dir=home_dir, python_exe=python_exe)
        self.task_name = WEB_WINDOWS_TASK_NAME

    @property
    def task_xml_path(self) -> Path: return self.paths.web_windows_task_xml
    def config_paths(self) -> list[str]: return [str(self.task_xml_path), f"Task Scheduler: \\{self.task_name}"]
    def task_python_executable(self) -> str: return resolve_windows_python(self.python_exe)

    def build_task_xml(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> str:
        arguments = f'"{self.boss_cli}" service _run-web --host {host} --port {port} --managed-by {self.managed_by}'
        return (
            '<?xml version="1.0" encoding="UTF-16"?>\n'
            '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">\n'
            "  <RegistrationInfo><Description>Boss Web Workspace Daemon</Description></RegistrationInfo>\n"
            "  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>\n"
            '  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>\n'
            "  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>"
            "<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"
            "<AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>true</StartWhenAvailable>"
            "<AllowStartOnDemand>true</AllowStartOnDemand><Enabled>true</Enabled><Hidden>false</Hidden>"
            "<ExecutionTimeLimit>PT0S</ExecutionTimeLimit></Settings>\n"
            f'  <Actions Context="Author"><Exec><Command>{xml_escape(self.task_python_executable())}</Command>'
            f"<Arguments>{xml_escape(arguments)}</Arguments><WorkingDirectory>{xml_escape(str(self.repo_root))}</WorkingDirectory></Exec></Actions>\n"
            "</Task>\n"
        )

    def render_task_xml_bytes(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> bytes:
        return self.build_task_xml(host, port).encode("utf-16")

    def _ensure_schtasks(self) -> None:
        if shutil.which("schtasks") is None:
            raise ServiceBackendError("未找到 schtasks 命令，无法管理 Windows Boss Web 守护服务。")

    def start(self, host: str = DEFAULT_WEB_HOST, port: int = DEFAULT_WEB_PORT) -> None:
        self._ensure_schtasks()
        self.task_xml_path.parent.mkdir(parents=True, exist_ok=True)
        self.task_xml_path.write_bytes(self.render_task_xml_bytes(host, port))
        res = _run_cmd(["schtasks", "/Create", "/F", "/TN", self.task_name, "/XML", str(self.task_xml_path)])
        if res.returncode != 0:
            raise ServiceBackendError(f"创建 Windows 守护任务 {self.task_name} 失败：{(res.stderr or res.stdout).strip()}")
        _run_cmd(["schtasks", "/Run", "/TN", self.task_name])

    def stop(self) -> bool:
        self._ensure_schtasks()
        _run_cmd(["schtasks", "/End", "/TN", self.task_name])
        res = _run_cmd(["schtasks", "/Change", "/TN", self.task_name, "/DISABLE"])
        if res.returncode != 0:
            if any(tok in f"{res.stderr}\n{res.stdout}".lower() for tok in ("cannot find", "does not exist", "找不到")):
                return False
            raise ServiceBackendError(f"停用 Windows 守护任务 {self.task_name} 失败：{(res.stderr or res.stdout).strip()}")
        return True

    def uninstall(self) -> bool:
        removed = False
        if shutil.which("schtasks") is not None:
            _run_cmd(["schtasks", "/End", "/TN", self.task_name])
            removed = _run_cmd(["schtasks", "/Delete", "/F", "/TN", self.task_name]).returncode == 0
        if self.task_xml_path.exists():
            self.task_xml_path.unlink()
            removed = True
        return removed

    def status(self) -> BackendStatus:
        if shutil.which("schtasks") is None:
            return BackendStatus(
                self.platform_key, self.backend_name, self.task_xml_path.is_file(), False, False,
                backend_available=False, backend_error="未找到 schtasks 命令。", config_paths=self.config_paths(),
            )
        res = _run_cmd(["schtasks", "/Query", "/TN", self.task_name, "/FO", "LIST", "/V"])
        if res.returncode != 0:
            return BackendStatus(self.platform_key, self.backend_name, False, False, False, config_paths=self.config_paths())
        enabled, active, _ = parse_schtasks_query_output(res.stdout)
        return BackendStatus(
            self.platform_key, self.backend_name, True, enabled, active,
            config_paths=self.config_paths(), detail=f"TaskName: {self.task_name}",
        )


def get_web_backend(
    repo_root: Path, *, platform_name: str | None = None,
    home_dir: Path | None = None, python_exe: str | None = None,
) -> WebServiceBackend:
    key = detect_platform(platform_name)
    cls = {"macos": MacOSWebLaunchdBackend, "windows": WindowsWebTaskSchedulerBackend}.get(key, LinuxWebSystemdBackend)
    return cls(repo_root, home_dir=home_dir, python_exe=python_exe)
