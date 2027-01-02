/**
 * Dual-layer Artifacts Store scanning & scaffolding:
 *   - Project scope: `.agents/artifacts/<slug>/`
 *   - Spec scope:    `.agents/specs/<specName>/artifacts/<slug>/`
 * Supports the exact 5 retained types: page, design, whiteboard, docs, slides.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ArtifactScope,
  ArtifactSummary,
  ArtifactType,
  CommentThread,
  SessionRef,
} from '@shared/types';
import { ARTIFACT_TYPES } from '../shared/types.ts';
import {
  HttpError,
  ensureAgentsRoot,
  ensureContainedPath,
  isoNow,
  readJsonSafe,
  slugify,
  writeFileAtomic,
  writeJsonAtomic,
} from './util.ts';
import { SPEC_NAME_RE } from './specs.ts';

const TYPE_SET = new Set<string>(ARTIFACT_TYPES);
export const ARTIFACT_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export function artifactIdOf(scope: ArtifactScope, slug: string, specName?: string): string {
  return scope === 'spec' && specName ? `spec:${specName}:${slug}` : `project:${slug}`;
}

export function parseArtifactId(id: string): { scope: ArtifactScope; specName?: string; slug: string } | null {
  if (id.startsWith('project:')) {
    const slug = id.slice('project:'.length);
    return ARTIFACT_SLUG_RE.test(slug) ? { scope: 'project', slug } : null;
  }
  if (id.startsWith('spec:')) {
    const parts = id.slice('spec:'.length).split(':');
    if (parts.length === 2 && SPEC_NAME_RE.test(parts[0]!) && ARTIFACT_SLUG_RE.test(parts[1]!)) {
      return { scope: 'spec', specName: parts[0], slug: parts[1]! };
    }
  }
  return null;
}

export interface ArtifactManifest {
  type: ArtifactType;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  capabilities?: Record<string, unknown>;
}

function inferType(dir: string, manifest: Partial<ArtifactManifest>): ArtifactType {
  if (typeof manifest.type === 'string' && TYPE_SET.has(manifest.type)) {
    return manifest.type as ArtifactType;
  }
  if (existsSync(join(dir, 'project', 'deck.json'))) return 'slides';
  if (existsSync(join(dir, 'project', 'canvas.json'))) return 'design';
  if (existsSync(join(dir, 'db', 'board', 'meta.json')) || existsSync(join(dir, 'db', 'elements'))) return 'whiteboard';
  if (existsSync(join(dir, 'doc', 'doc.json'))) return 'docs';
  return 'page';
}

function hasEntryFile(dir: string, type: ArtifactType): boolean {
  switch (type) {
    case 'page':
      return existsSync(join(dir, 'index.html'));
    case 'design':
      return existsSync(join(dir, 'project', 'canvas.json'));
    case 'slides':
      return existsSync(join(dir, 'project', 'deck.json'));
    case 'whiteboard':
      return existsSync(join(dir, 'db', 'board', 'meta.json'));
    case 'docs':
      return existsSync(join(dir, 'doc', 'doc.json'));
  }
}

function readSummary(
  dir: string,
  scope: ArtifactScope,
  slug: string,
  specName?: string,
): ArtifactSummary | null {
  try {
    if (!statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  const manifest = readJsonSafe<Partial<ArtifactManifest>>(join(dir, '.artifact.json'), {});
  const type = inferType(dir, manifest);
  const threads = readJsonSafe<CommentThread[]>(join(dir, 'comments.json'), []);
  const safeThreads = Array.isArray(threads) ? threads : [];
  const owner = readJsonSafe<SessionRef | null>(join(dir, '_agent', 'owner.json'), null);
  let mtimeIso = isoNow();
  try {
    mtimeIso = statSync(dir).mtime.toISOString();
  } catch {
    /* ignore */
  }
  const relPath =
    scope === 'spec' && specName
      ? `.agents/specs/${specName}/artifacts/${slug}`
      : `.agents/artifacts/${slug}`;
  return {
    id: artifactIdOf(scope, slug, specName),
    slug,
    title: (typeof manifest.title === 'string' && manifest.title.trim()) || slug,
    type,
    scope,
    specName: scope === 'spec' ? specName : undefined,
    relPath,
    root: dir,
    updatedAt: manifest.updatedAt || mtimeIso,
    createdAt: manifest.createdAt,
    commentCount: safeThreads.length,
    openCommentCount: safeThreads.filter((t) => t.status === 'open').length,
    ownerSession: owner && owner.session ? owner : undefined,
    hasEntry: hasEntryFile(dir, type),
  };
}

export function listArtifacts(
  projectDir: string,
  filter?: { scope?: 'all' | ArtifactScope; spec?: string; type?: ArtifactType },
): ArtifactSummary[] {
  const results: ArtifactSummary[] = [];

  if (!filter?.scope || filter.scope === 'all' || filter.scope === 'project') {
    const projRoot = join(projectDir, '.agents', 'artifacts');
    if (existsSync(projRoot)) {
      for (const slug of readdirSync(projRoot).sort()) {
        if (slug.startsWith('.') || !ARTIFACT_SLUG_RE.test(slug)) continue;
        const summary = readSummary(join(projRoot, slug), 'project', slug);
        if (summary) results.push(summary);
      }
    }
  }

  if (!filter?.scope || filter.scope === 'all' || filter.scope === 'spec') {
    const specsRoot = join(projectDir, '.agents', 'specs');
    if (existsSync(specsRoot)) {
      for (const specName of readdirSync(specsRoot).sort()) {
        if (specName.startsWith('.') || !SPEC_NAME_RE.test(specName)) continue;
        if (filter?.spec && filter.spec !== specName) continue;
        const artRoot = join(specsRoot, specName, 'artifacts');
        if (!existsSync(artRoot)) continue;
        for (const slug of readdirSync(artRoot).sort()) {
          if (slug.startsWith('.') || !ARTIFACT_SLUG_RE.test(slug)) continue;
          const summary = readSummary(join(artRoot, slug), 'spec', slug, specName);
          if (summary) results.push(summary);
        }
      }
    }
  }

  const filtered = filter?.type ? results.filter((a) => a.type === filter.type) : results;
  return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function resolveArtifact(
  projectDir: string,
  scope: ArtifactScope,
  slug: string,
  specName?: string,
): ArtifactSummary {
  if (!ARTIFACT_SLUG_RE.test(slug)) {
    throw new HttpError(400, `Invalid artifact slug: ${slug}`, 'invalid_slug');
  }
  const agentsRoot = ensureAgentsRoot(projectDir);
  let targetDir: string;
  if (scope === 'spec') {
    if (!specName || !SPEC_NAME_RE.test(specName)) {
      throw new HttpError(400, `Invalid spec name: ${specName ?? ''}`, 'invalid_spec_name');
    }
    targetDir = ensureContainedPath(agentsRoot, join(agentsRoot, 'specs', specName, 'artifacts', slug));
  } else {
    targetDir = ensureContainedPath(agentsRoot, join(agentsRoot, 'artifacts', slug));
  }
  const summary = readSummary(targetDir, scope, slug, specName);
  if (!summary) {
    throw new HttpError(404, `Artifact not found: ${artifactIdOf(scope, slug, specName)}`, 'artifact_not_found');
  }
  return summary;
}

export interface CreateArtifactInput {
  scope: ArtifactScope;
  specName?: string;
  slug: string;
  type: ArtifactType;
  title: string;
}

function docShortId(): string {
  const hex = randomBytes(6).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8)}`;
}

function docSessionId(): string {
  const bytes = randomBytes(11);
  return Array.from(bytes, (byte, at) => (at === 0 ? 10 + (byte % 26) : byte % 36).toString(36)).join('');
}

function defaultPageHtml(title: string): string {
  const esc = title.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc}</title>
  <style>
    :root { color-scheme: light dark; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; padding: 32px; line-height: 1.5; }
    h1 { font-size: 1.5rem; margin: 0 0 0.75rem; }
    p { opacity: 0.75; }
  </style>
</head>
<body>
  <main>
    <h1>${esc}</h1>
    <p>Interactive page artifact ready to edit.</p>
  </main>
</body>
</html>
`;
}

export function createArtifact(projectDir: string, input: CreateArtifactInput): ArtifactSummary {
  if (!TYPE_SET.has(input.type)) {
    throw new HttpError(422, `Unsupported artifact type: ${input.type}`, 'invalid_type');
  }
  const slug = slugify(input.slug || input.title, 48, 'artifact');
  if (!ARTIFACT_SLUG_RE.test(slug)) {
    throw new HttpError(422, `Invalid artifact slug: ${input.slug}`, 'invalid_slug');
  }
  const agentsRoot = ensureAgentsRoot(projectDir);
  let dir: string;
  if (input.scope === 'spec') {
    if (!input.specName || !SPEC_NAME_RE.test(input.specName)) {
      throw new HttpError(422, 'specName is required for spec-scoped artifacts', 'invalid_spec_name');
    }
    const specReadme = join(agentsRoot, 'specs', input.specName, 'README.md');
    if (!existsSync(specReadme)) {
      throw new HttpError(422, `Spec does not exist: ${input.specName}`, 'missing_spec');
    }
    dir = ensureContainedPath(agentsRoot, join(agentsRoot, 'specs', input.specName, 'artifacts', slug));
  } else {
    dir = ensureContainedPath(agentsRoot, join(agentsRoot, 'artifacts', slug));
  }
  if (existsSync(dir)) {
    throw new HttpError(409, `Artifact already exists: ${slug}`, 'artifact_exists');
  }

  const now = isoNow();
  const title = input.title?.trim() || slug;
  mkdirSync(join(dir, '_blobs'), { recursive: true });
  mkdirSync(join(dir, 'history'), { recursive: true });
  mkdirSync(join(dir, '_agent'), { recursive: true });
  writeJsonAtomic(join(dir, '.artifact.json'), {
    type: input.type,
    title,
    createdAt: now,
    updatedAt: now,
    capabilities: input.type === 'page' ? { db: true } : undefined,
    openArtifacts: input.type === 'page' ? { style: 'page' } : undefined,
  });
  writeJsonAtomic(join(dir, 'comments.json'), []);

  const compactNow = now.replace(/\.\d{3}Z$/, 'Z');
  if (input.type === 'page') {
    writeFileAtomic(join(dir, 'index.html'), defaultPageHtml(title));
  } else if (input.type === 'design') {
    mkdirSync(join(dir, 'project'), { recursive: true });
    writeJsonAtomic(join(dir, 'project', 'canvas.json'), {
      v: 3,
      createdOnFiles: { v: 1, at: compactNow },
      title,
      launch: { view: 'canvas' },
      pages: [],
      boards: {},
      order: [],
      notes: {},
      designSystems: [],
    });
  } else if (input.type === 'slides') {
    mkdirSync(join(dir, 'project'), { recursive: true });
    writeJsonAtomic(join(dir, 'project', 'deck.json'), {
      v: 5,
      createdOnFiles: { v: 1, at: compactNow },
      lists: 'css',
      format: { v: 1, shared: ['project/deck.css'] },
      title,
      order: [],
      sections: {},
      faces: {},
      designSystems: [],
      attachments: {},
    });
    writeFileAtomic(join(dir, 'project', 'deck.css'), '');
  } else if (input.type === 'whiteboard') {
    mkdirSync(join(dir, 'db', 'board'), { recursive: true });
    mkdirSync(join(dir, 'db', 'elements'), { recursive: true });
    writeJsonAtomic(join(dir, 'db', 'board', 'meta.json'), { v: 1, title, order: [] });
    writeJsonAtomic(join(dir, 'db', 'board', 'inks.json'), { colors: {} });
  } else if (input.type === 'docs') {
    const sess = docSessionId();
    const tab = docShortId();
    mkdirSync(join(dir, 'doc', 'tabs'), { recursive: true });
    writeJsonAtomic(join(dir, 'doc', 'doc.json'), {
      format: 'open-artifacts-docs',
      version: 1,
      id: randomUUID(),
      name: title,
      created: now,
      updated: now,
      head: 1,
      tabs: { [tab]: { name: 'Tab 1', order: 'V', node: docShortId() } },
      enums: {},
    });
    writeJsonAtomic(join(dir, 'doc', 'tabs', `${tab}.json`), {
      rev: 1,
      blocks: [{ id: `${sess}.0`, type: 'paragraph', inline: [] }],
    });
    writeJsonAtomic(join(dir, 'doc', '.sessions.json'), {
      sessions: { [sess]: { next: 1, kind: 'cli', created: now } },
      cli: sess,
    });
  }

  return resolveArtifact(projectDir, input.scope, slug, input.specName);
}

export function listArtifactFiles(artifactRoot: string): string[] {
  const out: string[] = [];
  const walk = (cur: string, prefix: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(cur);
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      if (name === '_agent' || name === 'history') continue;
      const full = join(cur, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      try {
        const st = statSync(full);
        if (st.isDirectory()) walk(full, rel);
        else if (st.isFile()) out.push(rel);
      } catch {
        continue;
      }
    }
  };
  walk(artifactRoot, '');
  return out;
}

export function readArtifactFile(artifactRoot: string, relPath: string): { path: string; content: string } {
  const target = ensureContainedPath(artifactRoot, join(artifactRoot, relPath));
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new HttpError(404, `Artifact file not found: ${relPath}`, 'file_not_found');
  }
  return { path: target, content: readFileSync(target, 'utf8') };
}

export function writeArtifactFile(artifactRoot: string, relPath: string, content: string): void {
  const target = ensureContainedPath(artifactRoot, join(artifactRoot, relPath));
  writeFileAtomic(target, content);
  const manifestPath = join(artifactRoot, '.artifact.json');
  if (existsSync(manifestPath)) {
    const manifest = readJsonSafe<Record<string, unknown>>(manifestPath, {});
    manifest.updatedAt = isoNow();
    writeJsonAtomic(manifestPath, manifest);
  }
}
