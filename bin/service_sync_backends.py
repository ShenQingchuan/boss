#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""跨平台用户态定时技能同步服务后端（launchd / systemd --user / Task Scheduler）。"""

from __future__ import annotations

import contextlib
from datetime import datetime
import os
from pathlib import Path
import plistlib
import shutil
from xml.sax.saxutils import escape as xml_escape

from service_common import (
    BackendStatus, LINUX_SERVICE_NAME, LINUX_TIMER_NAME, MACOS_LABEL,
    ScheduleSpec, ServiceBackendError, ServicePaths, WINDOWS_TASK_NAME,
    build_job_env, detect_platform, is_systemd_no_session_error,
    parse_schtasks_query_output, resolve_python_executable,
    resolve_windows_python, run_cmd as _run_cmd, systemd_quote as _systemd_quote,
)


class ServiceBackend:
    """跨平台用户态定时服务后端基类。"""

    platform_key: str = "unknown"
    backend_name: str = "Unknown"

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None, python_exe: str | None = None
    ) -> None:
        self.repo_root = repo_root.resolve()
        self.paths = ServicePaths(self.repo_root)
        self.home_dir = home_dir if home_dir is not None else Path.home()
        self.python_exe = resolve_python_executable(python_exe)
        self.boss_cli = (self.repo_root / "bin" / "boss").resolve()

    def config_paths(self) -> list[str]: return []
    def start(self, schedule: ScheduleSpec) -> None: raise NotImplementedError
    def stop(self) -> bool: raise NotImplementedError
    def uninstall(self) -> bool: raise NotImplementedError
    def status(self) -> BackendStatus: raise NotImplementedError


class MacOSLaunchdBackend(ServiceBackend):
    """macOS launchd LaunchAgent 用户态后端。"""

    platform_key = "macos"
    backend_name = "macOS launchd (LaunchAgent)"

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None,
        python_exe: str | None = None, uid: int | None = None,
    ) -> None:
        super().__init__(repo_root, home_dir=home_dir, python_exe=python_exe)
        self._uid = uid
        self.label = MACOS_LABEL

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

    def build_plist_dict(self, schedule: ScheduleSpec) -> dict:
        env = build_job_env(self.repo_root, is_windows=False, home_dir=self.home_dir)
        data: dict = {
            "Label": self.label,
            "ProgramArguments": [self.python_exe, str(self.boss_cli), "service", "_run-job"],
            "WorkingDirectory": str(self.repo_root),
            "StandardOutPath": str(self.paths.launchd_log_file),
            "StandardErrorPath": str(self.paths.launchd_log_file),
            "EnvironmentVariables": {"PATH": env["PATH"], "PYTHONIOENCODING": "utf-8"},
        }
        if schedule.mode == "daily":
            data["StartCalendarInterval"] = {"Hour": schedule.hour, "Minute": schedule.minute}
        else:
            data["StartInterval"] = schedule.interval_seconds
        return data

    def render_plist(self, schedule: ScheduleSpec) -> bytes:
        return plistlib.dumps(self.build_plist_dict(schedule), fmt=plistlib.FMT_XML, sort_keys=True)

    def _ensure_launchctl(self) -> None:
        if shutil.which("launchctl") is None:
            raise ServiceBackendError(
                "未找到 launchctl 命令，无法管理 macOS LaunchAgent。",
                hint="请确认在 macOS 用户登录会话中运行；当前仍可执行 boss service run 手动同步。",
            )

    def start(self, schedule: ScheduleSpec) -> None:
        self._ensure_launchctl()
        self.plist_path.parent.mkdir(parents=True, exist_ok=True)
        self.paths.logs_dir.mkdir(parents=True, exist_ok=True)
        self.plist_path.write_bytes(self.render_plist(schedule))
        _run_cmd(["launchctl", "bootout", self.service_target])
        _run_cmd(["launchctl", "enable", self.service_target])
        res = _run_cmd(["launchctl", "bootstrap", self.domain_target, str(self.plist_path)])
        if res.returncode != 0:
            detail = (res.stderr or res.stdout).strip()
            raise ServiceBackendError(
                f"启动 macOS LaunchAgent 失败：{detail or f'退出码 {res.returncode}'}",
                hint=f"请确认当前处于 macOS GUI 用户会话（{self.domain_target}），必要时先执行 boss service uninstall sync。",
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
                backend_available=False, backend_error="未找到 launchctl 命令。",
                backend_hint="请确认在 macOS 环境中运行。", config_paths=self.config_paths(),
            )
        loaded = _run_cmd(["launchctl", "print", self.service_target]).returncode == 0
        return BackendStatus(
            self.platform_key, self.backend_name, installed or loaded, loaded, loaded,
            config_paths=self.config_paths(), detail=f"LaunchAgent: {self.service_target}",
        )


class LinuxSystemdBackend(ServiceBackend):
    """Linux systemd --user Timer + Service 用户态后端。"""

    platform_key = "linux"
    backend_name = "Linux systemd --user"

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
    def service_path(self) -> Path: return self.unit_dir / LINUX_SERVICE_NAME
    @property
    def timer_path(self) -> Path: return self.unit_dir / LINUX_TIMER_NAME
    def config_paths(self) -> list[str]: return [str(self.service_path), str(self.timer_path)]

    def render_service_unit(self) -> str:
        exec_start = " ".join([_systemd_quote(self.python_exe), _systemd_quote(str(self.boss_cli)), "service", "_run-job"])
        return (
            "[Unit]\nDescription=Boss Agent Skills Auto Sync Service\nAfter=network-online.target\n\n"
            f"[Service]\nType=oneshot\nWorkingDirectory={self.repo_root}\nExecStart={exec_start}\n"
        )

    def render_timer_unit(self, schedule: ScheduleSpec) -> str:
        trigger = (
            f"OnCalendar=*-*-* {schedule.at}:00\nPersistent=true"
            if schedule.mode == "daily"
            else f"OnBootSec=5m\nOnUnitActiveSec={schedule.interval}\nPersistent=true"
        )
        return (
            "[Unit]\nDescription=Boss Agent Skills Auto Sync Timer\n\n"
            f"[Timer]\n{trigger}\nUnit={LINUX_SERVICE_NAME}\n\n"
            "[Install]\nWantedBy=timers.target\n"
        )

    def _run_systemctl(self, *args: str, check: bool = True):
        if shutil.which("systemctl") is None:
            raise ServiceBackendError(
                "当前系统未安装 systemctl，无法管理 systemd --user 定时服务。",
                hint="请确认系统使用 systemd；在容器或无 systemd 环境中，仍可通过 boss service run 手动执行同步。",
            )
        res = _run_cmd(["systemctl", "--user", *args])
        combined = f"{res.stderr}\n{res.stdout}".strip()
        if res.returncode != 0 and is_systemd_no_session_error(combined):
            raise ServiceBackendError(
                "当前环境没有可用的 systemd --user 会话（常见于容器、WSL 或无 D-Bus 的终端会话）。",
                hint="请检查 XDG_RUNTIME_DIR（通常为 /run/user/$(id -u)）并在 systemd 登录会话中重试；仍可直接执行 boss service run。",
            )
        if check and res.returncode != 0:
            raise ServiceBackendError(
                f"执行 systemctl --user {' '.join(args)} 失败：{combined or f'退出码 {res.returncode}'}",
                hint="可运行 systemctl --user status boss-sync.timer 排查，或使用 boss service run 手动同步。",
            )
        return res

    def start(self, schedule: ScheduleSpec) -> None:
        if shutil.which("systemctl") is None:
            raise ServiceBackendError(
                "当前系统未安装 systemctl，无法管理 systemd --user 定时服务。",
                hint="在容器或无 systemd 环境中，仍可通过 boss service run 手动执行同步。",
            )
        prev_s = self.service_path.read_text(encoding="utf-8") if self.service_path.exists() else None
        prev_t = self.timer_path.read_text(encoding="utf-8") if self.timer_path.exists() else None
        self.unit_dir.mkdir(parents=True, exist_ok=True)
        self.service_path.write_text(self.render_service_unit(), encoding="utf-8")
        self.timer_path.write_text(self.render_timer_unit(schedule), encoding="utf-8")
        try:
            self._run_systemctl("daemon-reload", check=True)
            self._run_systemctl("enable", "--now", LINUX_TIMER_NAME, check=True)
        except ServiceBackendError:
            for path, prev in ((self.service_path, prev_s), (self.timer_path, prev_t)):
                if prev is not None:
                    path.write_text(prev, encoding="utf-8")
                elif path.exists():
                    path.unlink()
            raise

    def stop(self) -> bool:
        existed = self.timer_path.is_file() or self.service_path.is_file()
        res = self._run_systemctl("disable", "--now", LINUX_TIMER_NAME, check=False)
        if res.returncode != 0:
            combined = f"{res.stderr}\n{res.stdout}".lower()
            if any(tok in combined for tok in ("does not exist", "not loaded", "not-found")):
                return existed
            if existed:
                raise ServiceBackendError(f"停止 {LINUX_TIMER_NAME} 失败：{(res.stderr or res.stdout).strip()}")
        return existed or res.returncode == 0

    def uninstall(self) -> bool:
        removed = False
        if shutil.which("systemctl") is not None:
            with contextlib.suppress(ServiceBackendError):
                removed = self._run_systemctl("disable", "--now", LINUX_TIMER_NAME, check=False).returncode == 0
        for path in (self.timer_path, self.service_path):
            if path.exists():
                path.unlink()
                removed = True
        if shutil.which("systemctl") is not None:
            with contextlib.suppress(ServiceBackendError):
                self._run_systemctl("daemon-reload", check=False)
        return removed

    def status(self) -> BackendStatus:
        installed = self.service_path.is_file() and self.timer_path.is_file()
        try:
            a_res = self._run_systemctl("is-active", LINUX_TIMER_NAME, check=False)
            e_res = self._run_systemctl("is-enabled", LINUX_TIMER_NAME, check=False)
            active_text, enabled_text = a_res.stdout.strip(), e_res.stdout.strip()
            active = a_res.returncode == 0 and active_text == "active"
            enabled = e_res.returncode == 0 and enabled_text in ("enabled", "static")
            next_trigger: str | None = None
            if installed or active or enabled:
                val = self._run_systemctl("show", LINUX_TIMER_NAME, "-p", "NextElapseUSecRealtime", "--value", check=False).stdout.strip()
                if val and val not in ("n/a", "0"):
                    next_trigger = val
            return BackendStatus(
                self.platform_key, self.backend_name, installed, enabled, active,
                config_paths=self.config_paths(), next_trigger=next_trigger,
                detail=f"active={active_text or 'inactive'}, enabled={enabled_text or 'disabled'}",
            )
        except ServiceBackendError as exc:
            return BackendStatus(
                self.platform_key, self.backend_name, installed, False, False,
                backend_available=False, backend_error=str(exc),
                backend_hint=exc.hint, config_paths=self.config_paths(),
            )


class WindowsTaskSchedulerBackend(ServiceBackend):
    """Windows Task Scheduler 用户态后端（基于 schtasks /XML）。"""

    platform_key = "windows"
    backend_name = "Windows Task Scheduler (schtasks)"
    parse_query_output = staticmethod(parse_schtasks_query_output)

    def __init__(
        self, repo_root: Path, *, home_dir: Path | None = None, python_exe: str | None = None
    ) -> None:
        super().__init__(repo_root, home_dir=home_dir, python_exe=python_exe)
        self.task_name = WINDOWS_TASK_NAME

    @property
    def task_xml_path(self) -> Path: return self.paths.windows_task_xml
    def config_paths(self) -> list[str]: return [str(self.task_xml_path), f"Task Scheduler: \\{self.task_name}"]
    def task_python_executable(self) -> str: return resolve_windows_python(self.python_exe)

    def build_task_xml(self, schedule: ScheduleSpec, *, start_boundary: str | None = None) -> str:
        now = datetime.now()
        if schedule.mode == "daily":
            boundary = start_boundary or f"{now.strftime('%Y-%m-%d')}T{schedule.at}:00"
            trigger_xml = (
                f"    <CalendarTrigger><StartBoundary>{xml_escape(boundary)}</StartBoundary>"
                "<Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>"
            )
        else:
            boundary = start_boundary or now.strftime("%Y-%m-%dT%H:%M:00")
            iso_unit = "H" if schedule.interval_unit == "h" else "M"
            trigger_xml = (
                f"    <TimeTrigger><Repetition><Interval>PT{schedule.interval_value}{iso_unit}</Interval>"
                f"<StopAtDurationEnd>false</StopAtDurationEnd></Repetition>"
                f"<StartBoundary>{xml_escape(boundary)}</StartBoundary><Enabled>true</Enabled></TimeTrigger>"
            )
        arguments = f'"{self.boss_cli}" service _run-job'
        return (
            '<?xml version="1.0" encoding="UTF-16"?>\n'
            '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">\n'
            "  <RegistrationInfo><Description>Boss Agent Skills Auto Sync Service</Description></RegistrationInfo>\n"
            f"  <Triggers>\n{trigger_xml}\n  </Triggers>\n"
            '  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>\n'
            "  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>"
            "<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"
            "<AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>true</StartWhenAvailable>"
            "<RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><AllowStartOnDemand>true</AllowStartOnDemand>"
            "<Enabled>true</Enabled><Hidden>false</Hidden><ExecutionTimeLimit>PT1H</ExecutionTimeLimit></Settings>\n"
            f'  <Actions Context="Author"><Exec><Command>{xml_escape(self.task_python_executable())}</Command>'
            f"<Arguments>{xml_escape(arguments)}</Arguments><WorkingDirectory>{xml_escape(str(self.repo_root))}</WorkingDirectory></Exec></Actions>\n"
            "</Task>\n"
        )

    def render_task_xml_bytes(self, schedule: ScheduleSpec, *, start_boundary: str | None = None) -> bytes:
        return self.build_task_xml(schedule, start_boundary=start_boundary).encode("utf-16")

    def _ensure_schtasks(self) -> None:
        if shutil.which("schtasks") is None:
            raise ServiceBackendError("未找到 schtasks 命令，无法管理 Windows 任务计划程序。")

    def start(self, schedule: ScheduleSpec) -> None:
        self._ensure_schtasks()
        self.task_xml_path.parent.mkdir(parents=True, exist_ok=True)
        self.task_xml_path.write_bytes(self.render_task_xml_bytes(schedule))
        res = _run_cmd(["schtasks", "/Create", "/F", "/TN", self.task_name, "/XML", str(self.task_xml_path)])
        if res.returncode != 0:
            raise ServiceBackendError(f"创建 Windows 计划任务 {self.task_name} 失败：{(res.stderr or res.stdout).strip()}")

    def stop(self) -> bool:
        self._ensure_schtasks()
        res = _run_cmd(["schtasks", "/Change", "/TN", self.task_name, "/DISABLE"])
        if res.returncode != 0:
            if any(tok in f"{res.stderr}\n{res.stdout}".lower() for tok in ("cannot find", "does not exist", "找不到")):
                return False
            raise ServiceBackendError(f"停用 Windows 计划任务 {self.task_name} 失败：{(res.stderr or res.stdout).strip()}")
        return True

    def uninstall(self) -> bool:
        removed = shutil.which("schtasks") is not None and _run_cmd(["schtasks", "/Delete", "/F", "/TN", self.task_name]).returncode == 0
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
        enabled, active, next_run = parse_schtasks_query_output(res.stdout)
        return BackendStatus(
            self.platform_key, self.backend_name, True, enabled, active,
            config_paths=self.config_paths(), next_trigger=next_run, detail=f"TaskName: {self.task_name}",
        )


def get_backend(
    repo_root: Path, *, platform_name: str | None = None,
    home_dir: Path | None = None, python_exe: str | None = None,
) -> ServiceBackend:
    key = detect_platform(platform_name)
    cls = {"macos": MacOSLaunchdBackend, "windows": WindowsTaskSchedulerBackend}.get(key, LinuxSystemdBackend)
    return cls(repo_root, home_dir=home_dir, python_exe=python_exe)
