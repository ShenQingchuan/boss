/**
 * Shared server helpers: errors, canonical path containment, atomic I/O,
 * YAML frontmatter parsing/serialization, and safe slug/ID utilities.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import YAML from 'yaml';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isoNow(): string {
  return new Date().toISOString();
}

export function isoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fileMtimeDate(path: string): string {
  try {
    return isoDate(statSync(path).mtime);
  } catch {
    return isoDate();
  }
}

export function shortId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

export function slugify(raw: string, maxLen = 32, fallback = 'item'): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return slug || fallback;
}

export function safeRealpath(target: string): string {
  const abs = resolve(target);
  try {
    return realpathSync(abs);
  } catch {
    // Walk up until an existing parent is found so symlinks like /var -> /private/var resolve consistently.
    const parent = dirname(abs);
    if (parent === abs) return abs;
    const tail = relative(parent, abs);
    return join(safeRealpath(parent), tail);
  }
}

/**
 * Ensures `candidate` resolves strictly inside `root` (or equals `root` when `allowRoot` is true).
 * Prevents `..` traversal and symlink escape outside `.agents/`.
 */
export function ensureContainedPath(root: string, candidate: string, allowRoot = false): string {
  const realRoot = safeRealpath(root);
  const abs = isAbsolute(candidate) ? resolve(candidate) : resolve(realRoot, candidate);
  const realTarget = safeRealpath(abs);
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (allowRoot && realTarget === realRoot) return realTarget;
  if (!realTarget.startsWith(prefix)) {
    throw new HttpError(403, `Path escapes allowed root: ${candidate}`, 'path_escape');
  }
  return realTarget;
}

export function ensureAgentsRoot(projectDir: string): string {
  return safeRealpath(join(projectDir, '.agents'));
}

export function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeFileAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${shortId('tmp')}`);
  try {
    writeFileSync(tmp, content, 'utf8');
    renameSync(tmp, filePath);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* ignore cleanup */
    }
    throw err;
  }
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export interface ParsedFrontmatter {
  hasFrontmatter: boolean;
  data: Record<string, unknown>;
  body: string;
}

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const normalized = markdown.replace(/^\uFEFF/, '');
  const match = FM_RE.exec(normalized);
  if (!match) {
    return { hasFrontmatter: false, data: {}, body: normalized };
  }
  try {
    const parsed = YAML.parse(match[1] ?? '');
    const data = isPlainObject(parsed) ? parsed : {};
    return {
      hasFrontmatter: true,
      data,
      body: normalized.slice(match[0].length),
    };
  } catch {
    return { hasFrontmatter: false, data: {}, body: normalized };
  }
}

export function stringifyFrontmatter(data: Record<string, unknown>, body: string): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) clean[k] = v;
  }
  const yamlText = YAML.stringify(clean, { lineWidth: 0 }).trimEnd();
  const bodyClean = body.replace(/^\r?\n/, '');
  return bodyClean ? `---\n${yamlText}\n---\n\n${bodyClean}` : `---\n${yamlText}\n---\n`;
}

export function mimeTypeOf(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.md') || lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'text/yaml; charset=utf-8';
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}

export function isLoopbackOrigin(origin: string | undefined, port: number): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostOk = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1';
    if (!hostOk) return false;
    if (!parsed.port) return false;
    return Number(parsed.port) === port;
  } catch {
    return false;
  }
}

export function firstHeading(markdown: string): string | undefined {
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^#\s+(.+)$/.exec(line.trim());
    if (m?.[1]) return m[1].trim();
  }
  return undefined;
}
