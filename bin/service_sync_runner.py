#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss 技能定时同步任务执行器（并发锁、日志轮转与执行状态持久化）。"""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys
import time

from service_common import (
    DEFAULT_SCOPE,
    LOG_MAX_BYTES,
    SCOPE_LABELS,
    ServicePaths,
    acquire_job_lock,
    append_log_line,
    build_job_env,
    iso_now,
    load_service_config,
    log_timestamp,
    resolve_python_executable,
    rotate_log_if_needed,
    save_last_run_state,
    summarize_output,
)


def run_sync_job(
    repo_root: Path,
    *,
    scope: str | None = None,
    trigger: str = "scheduled",
    echo: bool = False,
    max_log_bytes: int = LOG_MAX_BYTES,
    python_exe: str | None = None,
) -> int:
    """执行一次完整的技能同步并记录日志与状态文件。"""
    repo_root = repo_root.resolve()
    paths = ServicePaths(repo_root)

    effective_scope = scope
    if effective_scope is None:
        saved = load_service_config(paths)
        saved_scope = saved.get("scope") if saved else None
        effective_scope = saved_scope if saved_scope in SCOPE_LABELS else DEFAULT_SCOPE

    with acquire_job_lock(paths.lock_file) as acquired:
        if not acquired:
            msg = "⏳ 检测到另一个同步任务正在运行，已跳过本次重复执行。"
            append_log_line(paths.log_file, msg)
            if echo:
                print(msg)
            return 0

        paths.logs_dir.mkdir(parents=True, exist_ok=True)
        rotate_log_if_needed(paths.log_file, max_bytes=max_log_bytes)

        sync_script = repo_root / "bin" / "sync_skills.py"
        if not sync_script.is_file():
            err_msg = f"❌ 找不到同步脚本：{sync_script}"
            append_log_line(paths.log_file, err_msg)
            if echo:
                print(err_msg, file=sys.stderr)
            now = iso_now()
            save_last_run_state(
                paths,
                {
                    "version": 1,
                    "startedAt": now,
                    "finishedAt": now,
                    "durationSec": 0.0,
                    "exitCode": 1,
                    "status": "failed",
                    "scope": effective_scope,
                    "trigger": trigger,
                    "summary": err_msg,
                },
            )
            return 1

        cmd = [resolve_python_executable(python_exe), str(sync_script)]
        if effective_scope == "only-private":
            cmd.append("--only-private")

        env = build_job_env(repo_root)
        started_iso = iso_now()
        started_mono = time.monotonic()
        output_lines: list[str] = []

        header = f"=== 开始执行同步任务 (scope={effective_scope}, trigger={trigger}) ==="
        if echo:
            print(f"🔄 正在执行同步任务（范围：{SCOPE_LABELS.get(effective_scope, effective_scope)}）...")

        with paths.log_file.open("a", encoding="utf-8") as log_fh:
            log_fh.write(f"[{log_timestamp()}] {header}\n")
            log_fh.flush()

            try:
                with subprocess.Popen(
                    cmd,
                    cwd=str(repo_root),
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                ) as proc:
                    assert proc.stdout is not None
                    for raw_line in proc.stdout:
                        line = raw_line.rstrip("\r\n")
                        output_lines.append(line)
                        log_fh.write(f"[{log_timestamp()}] {line}\n")
                        log_fh.flush()
                        if echo:
                            print(line)
                    exit_code = proc.wait()
            except OSError as exc:
                err_line = f"❌ 启动同步进程失败：{exc}"
                output_lines.append(err_line)
                log_fh.write(f"[{log_timestamp()}] {err_line}\n")
                if echo:
                    print(err_line, file=sys.stderr)
                exit_code = 1

            duration = round(max(0.0, time.monotonic() - started_mono), 2)
            finished_iso = iso_now()
            status = "ok" if exit_code == 0 else "failed"
            footer = (
                f"=== 同步任务结束 (status={status}, exitCode={exit_code}, "
                f"duration={duration:.2f}s) ==="
            )
            log_fh.write(f"[{log_timestamp()}] {footer}\n")
            log_fh.flush()

        save_last_run_state(
            paths,
            {
                "version": 1,
                "startedAt": started_iso,
                "finishedAt": finished_iso,
                "durationSec": duration,
                "exitCode": exit_code,
                "status": status,
                "scope": effective_scope,
                "trigger": trigger,
                "summary": summarize_output(output_lines),
            },
        )

        if echo:
            if exit_code == 0:
                print(f"✓ 同步完成（耗时 {duration:.2f}s），日志已写入 {paths.log_file}")
            else:
                print(
                    f"❌ 同步失败（退出码 {exit_code}，耗时 {duration:.2f}s），"
                    f"详情请查看 {paths.log_file}",
                    file=sys.stderr,
                )
        return exit_code
