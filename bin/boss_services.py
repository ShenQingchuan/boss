#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""boss_services 兼容门面（实际实现已拆分至 boss_code_service 与 boss_web_client）。"""

from __future__ import annotations

from boss_code_service import (  # noqa: F401
    DEFAULT_CODE_EXTENSIONS,
    DEFAULT_CODE_PORT,
    ROOT_DIR,
    SERVICE_STATE_DIR,
    cmd_code,
    find_available_port,
    find_running_code_record,
    find_running_code_server,
    get_bun_executable,
    is_http_ready,
    is_port_in_use,
    parse_service_args,
    stop_code_service,
    wait_for_service,
    wants_help,
)
from boss_web_client import (  # noqa: F401
    cmd_artifacts,
    cmd_kanban,
    init_kanban_data,
)
from service_web_runner import (  # noqa: F401
    create_detached_process,
    is_process_alive,
    stop_server_by_port,
)

__all__ = [
    "DEFAULT_CODE_EXTENSIONS",
    "DEFAULT_CODE_PORT",
    "ROOT_DIR",
    "SERVICE_STATE_DIR",
    "cmd_artifacts",
    "cmd_code",
    "cmd_kanban",
    "create_detached_process",
    "find_available_port",
    "find_running_code_record",
    "find_running_code_server",
    "get_bun_executable",
    "init_kanban_data",
    "is_http_ready",
    "is_port_in_use",
    "is_process_alive",
    "parse_service_args",
    "stop_code_service",
    "stop_server_by_port",
    "wait_for_service",
    "wants_help",
]
