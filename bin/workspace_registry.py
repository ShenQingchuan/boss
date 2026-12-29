#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Boss Web 工作区持久化注册表（~/.boss/.local/workspaces.json）。"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re

from service_common import acquire_job_lock, atomic_write_json, iso_now, read_json_dict

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


def canonical_project_dir(project_dir: Path | str) -> str:
    """解析项目目录的规范绝对路径（穿透符号链接，与 Node fs.realpathSync 一致）。"""
    return os.path.realpath(os.path.expanduser(str(project_dir)))


def compute_workspace_id(project_dir: Path | str) -> str:
    """根据项目目录确定性生成 workspaceId = '<slug>-<sha256[:8]>'。

    与 Boss Web Node/Bun 服务端使用完全相同的算法，无需网络往返即可推导 URL。
    """
    canonical = canonical_project_dir(project_dir)
    basename = os.path.basename(canonical.rstrip("\\/"))
    slug = _NON_ALNUM_RE.sub("-", basename.lower()).strip("-")[:32] or "project"
    hash8 = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:8]
    return f"{slug}-{hash8}"


class WorkspaceRegistry:
    """线程/进程安全地读写 ~/.boss/.local/workspaces.json。"""

    def __init__(self, state_dir: Path) -> None:
        self.state_dir = state_dir
        self.state_file = state_dir / "workspaces.json"
        self.lock_file = state_dir / "workspaces.lock"

    def _load_map(self) -> dict[str, dict]:
        data = read_json_dict(self.state_file)
        if not data:
            return {}
        raw = data.get("workspaces")
        if not isinstance(raw, dict):
            return {}
        return {k: dict(v) for k, v in raw.items() if isinstance(k, str) and isinstance(v, dict)}

    def _write_map(self, workspaces: dict[str, dict]) -> None:
        payload = {"version": 1, "workspaces": workspaces}
        atomic_write_json(self.state_file, payload)

    def list(self) -> list[dict]:
        """返回全部已注册工作区（按 lastOpenedAt 降序）。"""
        items = list(self._load_map().values())
        items.sort(key=lambda item: str(item.get("lastOpenedAt") or ""), reverse=True)
        return items

    def get(self, workspace_id: str) -> dict | None:
        entry = self._load_map().get(workspace_id)
        return dict(entry) if entry else None

    def find_by_dir(self, project_dir: Path | str) -> dict | None:
        wid = compute_workspace_id(project_dir)
        return self.get(wid)

    def register(self, project_dir: Path | str, *, name: str | None = None) -> dict:
        """幂等注册或刷新项目工作区，返回工作区记录。"""
        canonical = canonical_project_dir(project_dir)
        wid = compute_workspace_id(canonical)
        display_name = (name or "").strip() or os.path.basename(canonical.rstrip("\\/")) or wid
        now = iso_now()

        with acquire_job_lock(self.lock_file, blocking=True):
            workspaces = self._load_map()
            existing = workspaces.get(wid, {})
            entry = {
                "id": wid,
                "name": display_name if name else (existing.get("name") or display_name),
                "projectDir": canonical,
                "createdAt": existing.get("createdAt") or now,
                "lastOpenedAt": now,
            }
            workspaces[wid] = entry
            self._write_map(workspaces)
            return dict(entry)

    def unregister(self, target: Path | str) -> dict | None:
        """按 workspaceId 或项目目录路径注销工作区（绝不删除项目文件）。"""
        target_str = str(target).strip()
        if not target_str:
            return None

        with acquire_job_lock(self.lock_file, blocking=True):
            workspaces = self._load_map()
            removed = workspaces.pop(target_str, None)
            if removed is None:
                wid = compute_workspace_id(target_str)
                removed = workspaces.pop(wid, None)
            if removed is None:
                canonical = canonical_project_dir(target_str)
                for key, item in list(workspaces.items()):
                    if item.get("projectDir") == canonical:
                        removed = workspaces.pop(key)
                        break
            if removed is not None:
                self._write_map(workspaces)
            return dict(removed) if removed else None
