/**
 * Automatic Git worktree discovery via `git worktree list --porcelain`.
 * Finds all linked worktrees belonging to a repository regardless of where they live on disk
 * (e.g. sibling `../repo-worktrees/*` folders), with a short TTL cache to keep requests fast.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { GitWorktreeItem } from '@shared/types';
import { deriveWorkspaceId } from './workspaces.ts';
import { safeRealpath } from './util.ts';

const CACHE_TTL_MS = 2_500;

interface CacheEntry {
  expiresAt: number;
  items: GitWorktreeItem[];
}

const worktreeCache = new Map<string, CacheEntry>();

/** Fast filesystem pre-check so non-Git directories never spawn `git`. */
function hasGitMarker(dir: string): boolean {
  let cur = dir;
  for (let depth = 0; depth < 16; depth += 1) {
    if (existsSync(join(cur, '.git'))) return true;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return false;
}

/** Pure parser for `git worktree list --porcelain` output. */
export function parseWorktreePorcelain(
  stdout: string,
  checkExists: (dir: string) => boolean = existsSync,
): GitWorktreeItem[] {
  const blocks = stdout
    .split(/\r?\n\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const items: GitWorktreeItem[] = [];
  let sawFirstWorktree = false;

  for (const block of blocks) {
    let rawPath = '';
    let head = '';
    let branchRef = '';
    let detached = false;
    let bare = false;

    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith('worktree ')) {
        rawPath = line.slice('worktree '.length).trim();
      } else if (line.startsWith('HEAD ')) {
        head = line.slice('HEAD '.length).trim();
      } else if (line.startsWith('branch ')) {
        branchRef = line.slice('branch '.length).trim();
      } else if (line === 'detached') {
        detached = true;
      } else if (line === 'bare') {
        bare = true;
      }
    }

    if (!rawPath || bare) continue;

    // Git always emits the primary worktree first in porcelain output.
    const isMain = !sawFirstWorktree;
    sawFirstWorktree = true;

    if (!checkExists(rawPath)) continue;

    const { id, canonical } = deriveWorkspaceId(rawPath);
    const shortBranch = branchRef
      ? branchRef.replace(/^refs\/heads\//, '')
      : head
        ? head.slice(0, 7)
        : 'HEAD';

    items.push({
      id,
      path: canonical,
      branch: shortBranch,
      ...(head ? { head } : {}),
      detached: detached || !branchRef,
      isMain,
      dirName: basename(canonical) || canonical,
    });
  }

  return items;
}

export function invalidateWorktreeCache(projectDir?: string): void {
  if (!projectDir) {
    worktreeCache.clear();
    return;
  }
  const canonical = safeRealpath(projectDir);
  const hit = worktreeCache.get(canonical);
  worktreeCache.delete(canonical);
  if (hit) {
    for (const item of hit.items) {
      worktreeCache.delete(item.path);
    }
  }
}

export function listGitWorktrees(
  projectDir: string,
  options?: { fresh?: boolean },
): GitWorktreeItem[] {
  if (!projectDir || !existsSync(projectDir)) return [];
  const canonical = safeRealpath(projectDir);
  const now = Date.now();

  if (!options?.fresh) {
    const cached = worktreeCache.get(canonical);
    if (cached && cached.expiresAt > now) {
      return cached.items;
    }
  }

  if (!hasGitMarker(canonical)) {
    worktreeCache.set(canonical, { expiresAt: now + CACHE_TTL_MS, items: [] });
    return [];
  }

  let stdout = '';
  try {
    stdout = execFileSync('git', ['-C', canonical, 'worktree', 'list', '--porcelain'], {
      encoding: 'utf8',
      timeout: 3_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    worktreeCache.set(canonical, { expiresAt: now + CACHE_TTL_MS, items: [] });
    return [];
  }

  const items = parseWorktreePorcelain(stdout);
  const entry: CacheEntry = { expiresAt: now + CACHE_TTL_MS, items };
  worktreeCache.set(canonical, entry);
  for (const item of items) {
    worktreeCache.set(item.path, entry);
  }
  return items;
}
