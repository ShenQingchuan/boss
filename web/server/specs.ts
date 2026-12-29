/**
 * Specs scanner & YAML frontmatter parser/writer for `.agents/specs/<spec-name>/README.md`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ArtifactSummary,
  DocFileItem,
  EngineeringUnitSummary,
  KanbanCardView,
  SpecAcceptanceItem,
  SpecDetail,
  SpecFrontmatter,
  SpecListItem,
  SpecStatus,
} from '@shared/types';
import { SPEC_STATUSES } from '../shared/types.ts';
import {
  HttpError,
  ensureAgentsRoot,
  ensureContainedPath,
  fileMtimeDate,
  firstHeading,
  isoDate,
  parseFrontmatter,
  stringifyFrontmatter,
  writeFileAtomic,
} from './util.ts';

export const SPEC_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

const STATUS_SET = new Set<string>(SPEC_STATUSES);

function normalizeStatus(raw: unknown): SpecStatus {
  if (typeof raw === 'string' && STATUS_SET.has(raw.trim().toLowerCase())) {
    return raw.trim().toLowerCase() as SpecStatus;
  }
  return 'unknown';
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
}

export function extractSummary(fm: SpecFrontmatter, body: string): string {
  if (fm.summary && fm.summary.trim()) return fm.summary.trim();
  const sectionMatch = /^##\s+(?:背景与目标|背景|概述|目标|Overview|Background|Summary)\s*$/im.exec(body);
  const searchArea = sectionMatch ? body.slice(sectionMatch.index + sectionMatch[0].length) : body;
  for (const rawLine of searchArea.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('>') || line.startsWith('```') || line.startsWith('---')) {
      if (line.startsWith('##')) break;
      continue;
    }
    if (/^[-*]\s/.test(line)) {
      return line.replace(/^[-*]\s+/, '').trim();
    }
    return line;
  }
  return '';
}

export function extractAcceptance(body: string): SpecAcceptanceItem[] {
  const items: SpecAcceptanceItem[] = [];
  const lines = body.split(/\r?\n/);
  let inSection = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^##+\s+/.test(line)) {
      inSection = /(?:验收标准|验收|acceptance|criteria|checklist)/i.test(line);
      continue;
    }
    const checkbox = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (checkbox) {
      items.push({ checked: checkbox[1]!.toLowerCase() === 'x', text: checkbox[2]!.trim() });
      continue;
    }
    if (inSection && /^[-*]\s+(.+)$/.test(line)) {
      const text = line.replace(/^[-*]\s+/, '').trim();
      if (text) items.push({ checked: false, text });
    }
  }
  return items;
}

function listSubdirFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (cur: string, prefix: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(cur);
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      if (name.startsWith('.')) continue;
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
  walk(dir, '');
  return out;
}

function listSpecMarkdownDocs(specDir: string): DocFileItem[] {
  const out: DocFileItem[] = [];
  const skipTop = new Set(['artifacts', 'assets', 'examples']);
  const walk = (cur: string, prefix: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(cur);
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      if (name.startsWith('.')) continue;
      if (!prefix && skipTop.has(name)) continue;
      const full = join(cur, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      try {
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full, rel);
        } else if (st.isFile() && name.toLowerCase().endsWith('.md')) {
          const raw = readFileSync(full, 'utf8');
          const { data, body } = parseFrontmatter(raw);
          const title =
            (typeof data.title === 'string' && data.title.trim()) ||
            firstHeading(body) ||
            rel.replace(/\.md$/i, '');
          out.push({
            relPath: rel,
            title,
            updatedAt: fileMtimeDate(full),
          });
        }
      } catch {
        continue;
      }
    }
  };
  walk(specDir, '');
  out.sort((a, b) => {
    if (a.relPath === 'README.md') return -1;
    if (b.relPath === 'README.md') return 1;
    return a.relPath.localeCompare(b.relPath);
  });
  return out;
}

export function resolveSpecDocPath(
  projectDir: string,
  specName: string,
  docRel = 'README.md',
): { absPath: string; relPath: string; docRel: string } {
  if (!SPEC_NAME_RE.test(specName)) {
    throw new HttpError(400, `Invalid spec name: ${specName}`, 'invalid_spec_name');
  }
  const clean = (docRel || 'README.md').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!clean.toLowerCase().endsWith('.md')) {
    throw new HttpError(400, `Only Markdown documents are supported: ${clean}`, 'invalid_doc');
  }
  const topSeg = clean.split('/')[0] ?? '';
  if (topSeg === 'artifacts' || topSeg === 'assets' || topSeg === 'examples') {
    throw new HttpError(403, `Forbidden spec document path: ${clean}`, 'forbidden_path');
  }
  const specDir = join(projectDir, '.agents', 'specs', specName);
  const absPath = ensureContainedPath(specDir, join(specDir, clean));
  return { absPath, relPath: `.agents/specs/${specName}/${clean}`, docRel: clean };
}

export interface ParsedSpec {
  name: string;
  path: string;
  readmePath: string;
  frontmatter: SpecFrontmatter;
  hasFrontmatter: boolean;
  markdown: string;
  summary: string;
  acceptance: SpecAcceptanceItem[];
  docs: DocFileItem[];
  assets: string[];
  examples: string[];
}

export function readSpecRaw(projectDir: string, specName: string): ParsedSpec | null {
  if (!SPEC_NAME_RE.test(specName)) return null;
  const specDir = join(projectDir, '.agents', 'specs', specName);
  const readmePath = join(specDir, 'README.md');
  if (!existsSync(readmePath)) return null;
  const raw = readFileSync(readmePath, 'utf8');
  const { hasFrontmatter, data, body } = parseFrontmatter(raw);
  const frontmatter: SpecFrontmatter = {
    title:
      (typeof data.title === 'string' && data.title.trim()) ||
      firstHeading(body) ||
      specName,
    status: normalizeStatus(data.status),
    owner: typeof data.owner === 'string' && data.owner.trim() ? data.owner.trim() : undefined,
    tags: normalizeStringList(data.tags).map((t) => t.toLowerCase()),
    created: typeof data.created === 'string' && data.created.trim() ? data.created.trim() : undefined,
    updated:
      (typeof data.updated === 'string' && data.updated.trim()) ||
      fileMtimeDate(readmePath),
    summary: typeof data.summary === 'string' && data.summary.trim() ? data.summary.trim() : undefined,
    tracking: normalizeStringList(data.tracking),
  };
  return {
    name: specName,
    path: `.agents/specs/${specName}/README.md`,
    readmePath,
    frontmatter,
    hasFrontmatter,
    markdown: body,
    summary: extractSummary(frontmatter, body),
    acceptance: extractAcceptance(body),
    docs: listSpecMarkdownDocs(specDir),
    assets: listSubdirFiles(join(specDir, 'assets')),
    examples: listSubdirFiles(join(specDir, 'examples')),
  };
}

export function listParsedSpecs(projectDir: string): ParsedSpec[] {
  const specsRoot = join(projectDir, '.agents', 'specs');
  if (!existsSync(specsRoot)) return [];
  let entries: string[];
  try {
    entries = readdirSync(specsRoot);
  } catch {
    return [];
  }
  const specs: ParsedSpec[] = [];
  for (const name of entries.sort()) {
    const parsed = readSpecRaw(projectDir, name);
    if (parsed) specs.push(parsed);
  }
  return specs;
}

export function listSpecs(
  projectDir: string,
  artifacts: ArtifactSummary[],
  kanbanCards: KanbanCardView[],
  engineeringUnits: EngineeringUnitSummary[],
): SpecListItem[] {
  return listParsedSpecs(projectDir).map((s) => {
    const specArts = artifacts.filter((a) => a.scope === 'spec' && a.specName === s.name);
    return {
      name: s.name,
      path: s.path,
      frontmatter: s.frontmatter,
      hasFrontmatter: s.hasFrontmatter,
      specArtifacts: specArts.length,
      kanbanCards: kanbanCards.filter((c) => c.spec === s.path).length,
      engineeringUnits: engineeringUnits.filter((u) => u.relatedSpecs.includes(s.name)).length,
      docs: s.docs,
      artifacts: specArts.map((a) => ({ slug: a.slug, title: a.title, type: a.type })),
    };
  });
}

export function getSpecDetail(
  projectDir: string,
  specName: string,
  artifacts: ArtifactSummary[],
  kanbanCards: KanbanCardView[],
  engineeringUnits: EngineeringUnitSummary[],
  docRel = 'README.md',
): SpecDetail {
  if (!SPEC_NAME_RE.test(specName)) {
    throw new HttpError(400, `Invalid spec name: ${specName}`, 'invalid_spec_name');
  }
  const parsed = readSpecRaw(projectDir, specName);
  if (!parsed) {
    throw new HttpError(404, `Spec not found: ${specName}`, 'spec_not_found');
  }
  const resolved = resolveSpecDocPath(projectDir, specName, docRel);
  if (!existsSync(resolved.absPath)) {
    throw new HttpError(404, `Spec document not found: ${resolved.docRel}`, 'doc_not_found');
  }
  let activeMarkdown = parsed.markdown;
  let activeTitle = parsed.frontmatter.title;
  if (resolved.docRel !== 'README.md') {
    const rawDoc = readFileSync(resolved.absPath, 'utf8');
    const parsedDoc = parseFrontmatter(rawDoc);
    activeMarkdown = parsedDoc.body;
    activeTitle =
      (typeof parsedDoc.data.title === 'string' && parsedDoc.data.title.trim()) ||
      firstHeading(parsedDoc.body) ||
      resolved.docRel.replace(/\.md$/i, '');
  }
  const specArtifacts = artifacts.filter((a) => a.scope === 'spec' && a.specName === specName);
  const linkedCards = kanbanCards.filter((c) => c.spec === parsed.path);
  const linkedEng = engineeringUnits.filter((u) => u.relatedSpecs.includes(specName));
  return {
    name: parsed.name,
    path: parsed.path,
    activeDoc: resolved.docRel,
    activeDocPath: resolved.relPath,
    activeDocTitle: activeTitle,
    docs: parsed.docs,
    frontmatter: parsed.frontmatter,
    hasFrontmatter: parsed.hasFrontmatter,
    specArtifacts: specArtifacts.length,
    markdown: activeMarkdown,
    summary: parsed.summary,
    acceptance: parsed.acceptance,
    artifacts: specArtifacts,
    kanbanCards: linkedCards,
    engineeringUnits: linkedEng,
    assets: parsed.assets,
    examples: parsed.examples,
  };
}

export function updateSpec(
  projectDir: string,
  specName: string,
  patch: { frontmatter?: Partial<SpecFrontmatter>; markdown?: string; doc?: string },
): { parsed: ParsedSpec; absPath: string; relPath: string; docRel: string } {
  const resolved = resolveSpecDocPath(projectDir, specName, patch.doc || 'README.md');
  ensureAgentsRoot(projectDir);

  if (resolved.docRel !== 'README.md') {
    if (!existsSync(resolved.absPath) && patch.markdown === undefined) {
      throw new HttpError(404, `Spec document not found: ${resolved.docRel}`, 'doc_not_found');
    }
    const existingRaw = existsSync(resolved.absPath) ? readFileSync(resolved.absPath, 'utf8') : '';
    const { hasFrontmatter, data } = parseFrontmatter(existingRaw);
    const nextBody = patch.markdown ?? '';
    const out = hasFrontmatter
      ? stringifyFrontmatter({ ...data, updated: isoDate() }, nextBody)
      : `${nextBody.replace(/\r\n/g, '\n').trimEnd()}\n`;
    writeFileAtomic(resolved.absPath, out);
    return {
      parsed: readSpecRaw(projectDir, specName)!,
      absPath: resolved.absPath,
      relPath: resolved.relPath,
      docRel: resolved.docRel,
    };
  }

  const readmePath = resolved.absPath;
  const existing = readSpecRaw(projectDir, specName);
  if (!existing && !patch.markdown && !patch.frontmatter?.title) {
    throw new HttpError(404, `Spec not found: ${specName}`, 'spec_not_found');
  }
  const baseFm: SpecFrontmatter = existing?.frontmatter ?? {
    title: patch.frontmatter?.title?.trim() || specName,
    status: 'unknown',
    tags: [],
    created: isoDate(),
    updated: isoDate(),
    tracking: [],
  };
  const resolvedStatus = normalizeStatus(patch.frontmatter?.status ?? baseFm.status);
  const nextFm: Record<string, unknown> = {
    title: patch.frontmatter?.title?.trim() || baseFm.title,
    ...(resolvedStatus !== 'unknown' ? { status: resolvedStatus } : {}),
    owner: patch.frontmatter?.owner !== undefined ? patch.frontmatter.owner?.trim() || undefined : baseFm.owner,
    tags: patch.frontmatter?.tags !== undefined
      ? normalizeStringList(patch.frontmatter.tags).map((t) => t.toLowerCase())
      : baseFm.tags,
    created: patch.frontmatter?.created ?? baseFm.created ?? isoDate(),
    updated: patch.frontmatter?.updated?.trim() || isoDate(),
    summary:
      patch.frontmatter?.summary !== undefined
        ? patch.frontmatter.summary?.trim() || undefined
        : baseFm.summary,
    tracking:
      patch.frontmatter?.tracking !== undefined
        ? normalizeStringList(patch.frontmatter.tracking)
        : baseFm.tracking,
  };
  const nextBody = patch.markdown !== undefined ? patch.markdown : existing?.markdown ?? '';
  writeFileAtomic(readmePath, stringifyFrontmatter(nextFm, nextBody));
  return {
    parsed: readSpecRaw(projectDir, specName)!,
    absPath: readmePath,
    relPath: resolved.relPath,
    docRel: 'README.md',
  };
}

export function resolveSpecStaticFile(projectDir: string, specName: string, relPath: string): string {
  if (!SPEC_NAME_RE.test(specName)) {
    throw new HttpError(400, `Invalid spec name: ${specName}`, 'invalid_spec_name');
  }
  const clean = relPath.replace(/^\/+/, '');
  const subdir = clean.startsWith('assets/') ? 'assets' : clean.startsWith('examples/') ? 'examples' : null;
  if (!subdir) {
    throw new HttpError(403, 'Only assets/ and examples/ files are served', 'forbidden_path');
  }
  const allowedRoot = join(projectDir, '.agents', 'specs', specName, subdir);
  const tail = clean.slice(subdir.length + 1);
  const resolved = ensureContainedPath(allowedRoot, join(allowedRoot, tail));
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    throw new HttpError(404, `File not found: ${clean}`, 'file_not_found');
  }
  return resolved;
}
