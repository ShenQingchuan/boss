/**
 * Read-only local directory browser for Finder-style workspace registration.
 * Lists directories only (never reads file contents) and skips unreadable entries.
 */
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import type { FsBreadcrumb, FsBrowseResponse, FsDirEntry, FsFavorite } from '@shared/types';
import { HttpError } from './util.ts';

const INVALID_DIR_MSG = '目录不存在或无法访问';

const FAVORITE_CANDIDATES: ReadonlyArray<{ id: string; label: string; rel: string }> = [
  { id: 'home', label: 'Home', rel: '' },
  { id: 'desktop', label: 'Desktop', rel: 'Desktop' },
  { id: 'documents', label: 'Documents', rel: 'Documents' },
  { id: 'downloads', label: 'Downloads', rel: 'Downloads' },
  { id: 'research', label: 'research', rel: 'research' },
  { id: 'projects', label: 'projects', rel: 'projects' },
  { id: 'projects-cap', label: 'Projects', rel: 'Projects' },
  { id: 'work', label: 'work', rel: 'work' },
  { id: 'code', label: 'code', rel: 'code' },
  { id: 'dev', label: 'dev', rel: 'dev' },
];

function expandHome(raw: string, home: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '~') return home;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(home, trimmed.slice(2));
  }
  return trimmed;
}

function safeRealDir(target: string): string | null {
  try {
    const real = realpathSync(target);
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

function hasPath(target: string): boolean {
  try {
    return existsSync(target);
  } catch {
    return false;
  }
}

function buildBreadcrumbs(absPath: string): FsBreadcrumb[] {
  const { root } = parse(absPath);
  const crumbs: FsBreadcrumb[] = [{ name: root || '/', path: root || '/' }];
  const rest = absPath.slice(root.length);
  if (!rest) return crumbs;
  let current = root;
  for (const part of rest.split(sep)) {
    if (!part) continue;
    current = join(current, part);
    crumbs.push({ name: part, path: current });
  }
  return crumbs;
}

function buildFavorites(home: string): FsFavorite[] {
  const seen = new Set<string>();
  const favorites: FsFavorite[] = [];
  for (const item of FAVORITE_CANDIDATES) {
    const candidate = item.rel ? join(home, item.rel) : home;
    const real = safeRealDir(candidate);
    if (!real || seen.has(real)) continue;
    seen.add(real);
    favorites.push({ id: item.id, label: item.label, path: real });
  }
  return favorites;
}

function inspectEntry(parentPath: string, name: string): FsDirEntry | null {
  const childPath = join(parentPath, name);
  let mtimeIso = '';
  try {
    const st = statSync(childPath);
    if (!st.isDirectory()) return null;
    mtimeIso = st.mtime.toISOString();
  } catch {
    return null;
  }
  const hasAgents = hasPath(join(childPath, '.agents'));
  return {
    name,
    path: childPath,
    hasAgents,
    hasGit: hasPath(join(childPath, '.git')),
    hasSpecs: hasAgents && hasPath(join(childPath, '.agents', 'specs')),
    hasKanban: hasAgents && hasPath(join(childPath, '.agents', 'kanban')),
    updatedAt: mtimeIso,
  };
}

function compareEntries(a: FsDirEntry, b: FsDirEntry): number {
  const rank = (e: FsDirEntry): number => (e.hasAgents ? 0 : e.hasGit ? 1 : 2);
  const diff = rank(a) - rank(b);
  if (diff !== 0) return diff;
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

export interface FsBrowseOptions {
  path?: string | null;
  showHidden?: boolean;
  query?: string | null;
}

export function browseLocalDirectory(opts: FsBrowseOptions = {}): FsBrowseResponse {
  const home = safeRealDir(homedir()) ?? resolve(homedir());
  const rawPath = opts.path?.trim() ?? '';
  const expanded = rawPath ? expandHome(rawPath, home) : home;

  if (!isAbsolute(expanded)) {
    throw new HttpError(400, INVALID_DIR_MSG, 'invalid_directory');
  }

  const target = safeRealDir(resolve(expanded));
  if (!target) {
    throw new HttpError(400, INVALID_DIR_MSG, 'invalid_directory');
  }

  const showHidden = opts.showHidden === true;
  const query = opts.query?.trim().toLowerCase() ?? '';

  let dirents;
  try {
    dirents = readdirSync(target, { withFileTypes: true });
  } catch {
    throw new HttpError(400, INVALID_DIR_MSG, 'invalid_directory');
  }

  const entries: FsDirEntry[] = [];
  for (const dirent of dirents) {
    const name = dirent.name;
    if (!showHidden && name.startsWith('.')) continue;
    if (query && !name.toLowerCase().includes(query)) continue;
    const isDir = dirent.isDirectory();
    const isSymlink = dirent.isSymbolicLink();
    if (!isDir && !isSymlink) continue;
    const entry = inspectEntry(target, name);
    if (entry) entries.push(entry);
  }

  entries.sort(compareEntries);

  const parentDir = dirname(target);
  return {
    path: target,
    parent: parentDir === target ? null : parentDir,
    breadcrumbs: buildBreadcrumbs(target),
    favorites: buildFavorites(home),
    entries,
  };
}
