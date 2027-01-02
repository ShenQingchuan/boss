/**
 * Deterministic Workspace Registry sharing `<bossRoot>/.local/workspaces.json`
 * with the Python CLI (`bin/workspace_registry.py`).
 *
 * Exact workspaceId algorithm (boss-integration-contract.md §2.3):
 *   1. canonical = realpath(projectDir)
 *   2. slug = lowercase basename, non-[a-z0-9] runs -> '-', trimmed, max 32 (fallback "project")
 *   3. hash8 = first 8 hex chars of SHA-256(canonical UTF-8)
 *   4. id = `${slug}-${hash8}`
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, unlinkSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import type { WorkspaceRecord, WorkspaceRegistryFile } from '@shared/types';
import { listGitWorktrees } from './git-worktrees.ts';
import { HttpError, isoNow, readJsonSafe, safeRealpath, slugify, writeJsonAtomic } from './util.ts';

export function deriveWorkspaceId(projectDir: string): { id: string; canonical: string } {
  const canonical = safeRealpath(projectDir);
  const slug = slugify(basename(canonical), 32, 'project');
  const hash8 = createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 8);
  return { id: `${slug}-${hash8}`, canonical };
}

function sleepSync(ms: number): void {
  const buf = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buf), 0, 0, ms);
}

export class WorkspaceRegistry {
  readonly bossRoot: string;
  readonly filePath: string;
  readonly lockPath: string;

  constructor(bossRoot: string) {
    this.bossRoot = bossRoot;
    const localDir = join(bossRoot, '.local');
    this.filePath = join(localDir, 'workspaces.json');
    this.lockPath = join(localDir, 'workspaces.lock');
  }

  private withLock<T>(fn: () => T): T {
    mkdirSync(join(this.bossRoot, '.local'), { recursive: true });
    let fd: number | null = null;
    const deadline = Date.now() + 3_000;
    while (fd === null) {
      try {
        fd = openSync(this.lockPath, 'wx');
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EEXIST') break;
        // Clear stale lock older than 10s
        try {
          if (Date.now() - statSync(this.lockPath).mtimeMs > 10_000) {
            unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() >= deadline) break;
        sleepSync(25);
      }
    }
    try {
      return fn();
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          /* ignore */
        }
        try {
          unlinkSync(this.lockPath);
        } catch {
          /* ignore */
        }
      }
    }
  }

  private read(): WorkspaceRegistryFile {
    const raw = readJsonSafe<Partial<WorkspaceRegistryFile>>(this.filePath, {});
    if (raw && typeof raw.workspaces === 'object' && raw.workspaces) {
      return { version: 1, workspaces: raw.workspaces };
    }
    return { version: 1, workspaces: {} };
  }

  list(): WorkspaceRecord[] {
    const data = this.read();
    return Object.values(data.workspaces).sort((a, b) =>
      b.lastOpenedAt.localeCompare(a.lastOpenedAt),
    );
  }

  resolveWithParent(id: string): {
    record: WorkspaceRecord;
    parent: WorkspaceRecord;
    isWorktree: boolean;
  } | null {
    const data = this.read();
    const direct = data.workspaces[id];
    if (direct) {
      return { record: direct, parent: direct, isWorktree: false };
    }
    for (const parent of Object.values(data.workspaces)) {
      const worktrees = listGitWorktrees(parent.projectDir);
      const hit = worktrees.find((wt) => wt.id === id);
      if (hit) {
        return {
          record: {
            id: hit.id,
            name: parent.name,
            projectDir: hit.path,
            createdAt: parent.createdAt,
            lastOpenedAt: parent.lastOpenedAt,
          },
          parent,
          isWorktree: true,
        };
      }
    }
    return null;
  }

  get(id: string): WorkspaceRecord | null {
    return this.resolveWithParent(id)?.record ?? null;
  }

  require(id: string): WorkspaceRecord {
    const ws = this.get(id);
    if (!ws) throw new HttpError(404, `Workspace not found: ${id}`, 'workspace_not_found');
    return ws;
  }

  listAllAccessible(): WorkspaceRecord[] {
    const seen = new Set<string>();
    const out: WorkspaceRecord[] = [];
    for (const parent of this.list()) {
      if (!seen.has(parent.id)) {
        seen.add(parent.id);
        out.push(parent);
      }
      for (const wt of listGitWorktrees(parent.projectDir)) {
        if (seen.has(wt.id)) continue;
        seen.add(wt.id);
        out.push({
          id: wt.id,
          name: parent.name,
          projectDir: wt.path,
          createdAt: parent.createdAt,
          lastOpenedAt: parent.lastOpenedAt,
        });
      }
    }
    return out;
  }

  findByPath(projectDir: string): WorkspaceRecord | null {
    const { id, canonical } = deriveWorkspaceId(projectDir);
    const data = this.read();
    if (data.workspaces[id]) return data.workspaces[id]!;
    for (const rec of Object.values(data.workspaces)) {
      if (safeRealpath(rec.projectDir) === canonical) return rec;
    }
    for (const parent of Object.values(data.workspaces)) {
      const worktrees = listGitWorktrees(parent.projectDir);
      const hit = worktrees.find((wt) => wt.id === id || safeRealpath(wt.path) === canonical);
      if (hit) {
        return {
          id: hit.id,
          name: parent.name,
          projectDir: hit.path,
          createdAt: parent.createdAt,
          lastOpenedAt: parent.lastOpenedAt,
        };
      }
    }
    return null;
  }

  /**
   * Matches all accessible workspaces that equal `candidatePath`, contain `candidatePath`
   * (e.g. cwd in a subfolder), or live inside `candidatePath` (e.g. multi-repo workspace root).
   */
  findMatchingPaths(candidatePath: string): WorkspaceRecord[] {
    if (!candidatePath || typeof candidatePath !== 'string') return [];
    const { canonical } = deriveWorkspaceId(candidatePath);
    const prefix = canonical.endsWith(sep) ? canonical : `${canonical}${sep}`;
    const out: WorkspaceRecord[] = [];
    const seen = new Set<string>();
    for (const rec of this.listAllAccessible()) {
      const recPath = safeRealpath(rec.projectDir);
      const recPrefix = recPath.endsWith(sep) ? recPath : `${recPath}${sep}`;
      const matches =
        recPath === canonical ||
        canonical.startsWith(recPrefix) ||
        recPath.startsWith(prefix);
      if (matches && !seen.has(rec.id)) {
        seen.add(rec.id);
        out.push(rec);
      }
    }
    return out;
  }

  register(projectDir: string, name?: string): WorkspaceRecord {
    if (!projectDir || typeof projectDir !== 'string') {
      throw new HttpError(422, 'projectDir is required', 'invalid_project_dir');
    }
    const { id, canonical } = deriveWorkspaceId(projectDir);
    if (!existsSync(canonical) || !statSync(canonical).isDirectory()) {
      throw new HttpError(422, `Directory does not exist: ${projectDir}`, 'missing_project_dir');
    }
    return this.withLock(() => {
      const data = this.read();
      const now = isoNow();
      const existing = data.workspaces[id];
      const record: WorkspaceRecord = existing
        ? {
            ...existing,
            name: name?.trim() || existing.name || basename(canonical),
            projectDir: canonical,
            lastOpenedAt: now,
          }
        : {
            id,
            name: name?.trim() || basename(canonical) || 'project',
            projectDir: canonical,
            createdAt: now,
            lastOpenedAt: now,
          };
      data.workspaces[id] = record;
      writeJsonAtomic(this.filePath, data);
      return record;
    });
  }

  unregister(id: string): boolean {
    return this.withLock(() => {
      const data = this.read();
      if (!data.workspaces[id]) return false;
      delete data.workspaces[id];
      writeJsonAtomic(this.filePath, data);
      return true;
    });
  }
}
