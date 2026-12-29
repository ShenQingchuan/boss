#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""boss_sync_service 兼容层（实际实现已拆分至 service_* 与 boss_service_cli 模块）。"""

from __future__ import annotations

import shutil  # noqa: F401
import sys

from boss_service_cli import (  # noqa: F401
    SERVICE_HELP,
    SUBCOMMAND_HELP,
    _parse_logs_args,
    _parse_schedule_and_scope_args,
    cmd_service,
    main,
)
from service_common import (  # noqa: F401
    BIN_DIR,
    BackendStatus,
    DEFAULT_DAILY_AT,
    DEFAULT_LOG_LINES,
    DEFAULT_SCOPE,
    DEFAULT_WEB_HOST,
    DEFAULT_WEB_PORT,
    LINUX_SERVICE_NAME,
    LINUX_TIMER_NAME,
    LOG_MAX_BYTES,
    MACOS_LABEL,
    ROOT_DIR,
    SCOPE_LABELS,
    ScheduleSpec,
    ServiceBackendError,
    ServicePaths,
    WEB_LINUX_SERVICE_NAME,
    WEB_MACOS_LABEL,
    WEB_WINDOWS_TASK_NAME,
    WINDOWS_TASK_NAME,
    _append_log_line,
    _atomic_write_json,
    _iso_now,
    _log_timestamp,
    _read_json_dict,
    _run_cmd,
    _systemd_quote,
    acquire_job_lock,
    build_job_env,
    default_schedule,
    detect_platform,
    load_last_run_state,
    load_service_config,
    parse_daily_time,
    parse_interval,
    resolve_python_executable,
    resolve_windows_python,
    rotate_log_if_needed,
    save_last_run_state,
    save_service_config,
    summarize_output,
)
from service_sync_backends import (  # noqa: F401
    LinuxSystemdBackend,
    MacOSLaunchdBackend,
    ServiceBackend,
    WindowsTaskSchedulerBackend,
    get_backend,
)
from service_sync_runner import run_sync_job  # noqa: F401

if __name__ == "__main__":
    sys.exit(main())
