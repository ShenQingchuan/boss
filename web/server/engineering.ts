/**
 * Engineering unit scanner & Markdown document reader/writer for `.agents/engineering/<unit>/`.
 * Scans `README.md` plus all nested Markdown docs (e.g. `adr/*.md`, `design.md`).
 * Extracts related specs and linked Kanban card IDs (`- 关联产品卡片：...`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DocFileItem, EngineeringUnitDetail, EngineeringUnitSummary } from '@shared/types';
import {
  HttpError,
  ensureContainedPath,
  fileMtimeDate,
  firstHeading,
  isoDate,
  parseFrontmatter,
  stringifyFrontmatter,
  writeFileAtomic,
} from './util.ts';

export const ENGINEERING_UNIT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const SPEC_REF_RE = /\.agents\/specs\/([a-z0-9][a-z0-9-]*)\/README\.md/gi;
const CARD_ID_RE = /\b((?:feat|fix)-\d{3,})\b/gi;

function extractRelatedSpecs(markdown: string, fm: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const raw = fm.specs ?? fm.relatedSpecs;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) {
        const m = /\.agents\/specs\/([a-z0-9][a-z0-9-]*)\/README\.md/i.exec(item);
        out.add(m?.[1] ?? item.trim());
      }
    }
  }
  for (const m of markdown.matchAll(SPEC_REF_RE)) {
    if (m[1]) out.add(m[1].toLowerCase());
  }
  return [...out].sort();
}

function extractRelatedCards(markdown: string, fm: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const raw = fm.cards ?? fm.relatedCards;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) out.add(item.trim().toLowerCase());
    }
  }
  for (const line of markdown.split(/\r?\n/)) {
    if (/(?:关联产品卡片|关联卡片|related\s*cards?)/i.test(line)) {
      for (const m of line.matchAll(CARD_ID_RE)) {
        if (m[1]) out.add(m[1].toLowerCase());
      }
    }
  }
  return [...out].sort();
}

function extractStatus(markdown: string, fm: Record<string, unknown>): string {
  if (typeof fm.status === 'string' && fm.status.trim()) return fm.status.trim();
  const m = /(?:状态|status)\s*[:：]\s*([^\n|]+)/i.exec(markdown);
  return m?.[1]?.trim().replace(/[`*]/g, '') || 'active';
}

function listUnitMarkdownDocs(unitDir: string): DocFileItem[] {
  const out: DocFileItem[] = [];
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
  walk(unitDir, '');
  out.sort((a, b) => {
    if (a.relPath === 'README.md') return -1;
    if (b.relPath === 'README.md') return 1;
    return a.relPath.localeCompare(b.relPath);
  });
  return out;
}

export function resolveEngineeringDocPath(
  projectDir: string,
  unit: string,
  docRel = 'README.md',
): { absPath: string; relPath: string; docRel: string } {
  if (!ENGINEERING_UNIT_RE.test(unit)) {
    throw new HttpError(400, `Invalid engineering unit name: ${unit}`, 'invalid_unit');
  }
  const clean = (docRel || 'README.md').replace(/^\/+/, '').replace(/\\/g, '/');
  if (!clean.toLowerCase().endsWith('.md')) {
    throw new HttpError(400, `Only Markdown documents are supported: ${clean}`, 'invalid_doc');
  }
  const unitDir = join(projectDir, '.agents', 'engineering', unit);
  const absPath = ensureContainedPath(unitDir, join(unitDir, clean));
  return {
    absPath,
    relPath: `.agents/engineering/${unit}/${clean}`,
    docRel: clean,
  };
}

function buildUnitSummary(projectDir: string, name: string): EngineeringUnitSummary | null {
  const unitDir = join(projectDir, '.agents', 'engineering', name);
  if (!existsSync(unitDir) || !statSync(unitDir).isDirectory()) return null;
  const docs = listUnitMarkdownDocs(unitDir);
  if (docs.length === 0) return null;

  const primaryDoc = docs[0]!;
  const primaryPath = join(unitDir, primaryDoc.relPath);
  const raw = readFileSync(primaryPath, 'utf8');
  const { data, body } = parseFrontmatter(raw);

  // Aggregate spec/card references across all markdown docs in the unit
  const relatedSpecs = new Set<string>(extractRelatedSpecs(raw, data));
  const relatedCards = new Set<string>(extractRelatedCards(raw, data));
  for (const item of docs.slice(1)) {
    try {
      const docRaw = readFileSync(join(unitDir, item.relPath), 'utf8');
      const parsed = parseFrontmatter(docRaw);
      for (const s of extractRelatedSpecs(docRaw, parsed.data)) relatedSpecs.add(s);
      for (const c of extractRelatedCards(docRaw, parsed.data)) relatedCards.add(c);
    } catch {
      continue;
    }
  }

  const title =
    (typeof data.title === 'string' && data.title.trim()) ||
    firstHeading(body) ||
    name;

  const latestUpdated = docs.reduce(
    (acc, d) => (d.updatedAt > acc ? d.updatedAt : acc),
    primaryDoc.updatedAt,
  );

  return {
    unit: name,
    title,
    status: extractStatus(body, data),
    relatedSpecs: [...relatedSpecs].sort(),
    relatedCards: [...relatedCards].sort(),
    path: `.agents/engineering/${name}/${primaryDoc.relPath}`,
    updatedAt: latestUpdated,
    docCount: docs.length,
    docs,
  };
}

export function listEngineeringUnits(projectDir: string): EngineeringUnitSummary[] {
  const engRoot = join(projectDir, '.agents', 'engineering');
  if (!existsSync(engRoot)) return [];
  let entries: string[];
  try {
    entries = readdirSync(engRoot);
  } catch {
    return [];
  }
  const units: EngineeringUnitSummary[] = [];
  for (const name of entries.sort()) {
    if (name.startsWith('.') || !ENGINEERING_UNIT_RE.test(name)) continue;
    try {
      const summary = buildUnitSummary(projectDir, name);
      if (summary) units.push(summary);
    } catch {
      continue;
    }
  }
  return units;
}

export function getEngineeringUnit(
  projectDir: string,
  unit: string,
  docRel?: string,
): EngineeringUnitDetail {
  if (!ENGINEERING_UNIT_RE.test(unit)) {
    throw new HttpError(400, `Invalid engineering unit name: ${unit}`, 'invalid_unit');
  }
  const summary = buildUnitSummary(projectDir, unit);
  if (!summary) {
    throw new HttpError(404, `Engineering unit not found: ${unit}`, 'unit_not_found');
  }
  const targetDocRel = docRel?.trim() || summary.docs[0]!.relPath;
  const resolved = resolveEngineeringDocPath(projectDir, unit, targetDocRel);
  if (!existsSync(resolved.absPath)) {
    throw new HttpError(404, `Engineering document not found: ${resolved.docRel}`, 'doc_not_found');
  }
  const raw = readFileSync(resolved.absPath, 'utf8');
  const { data, body } = parseFrontmatter(raw);
  const activeDocTitle =
    (typeof data.title === 'string' && data.title.trim()) ||
    firstHeading(body) ||
    resolved.docRel.replace(/\.md$/i, '');

  return {
    ...summary,
    activeDoc: resolved.docRel,
    activeDocPath: resolved.relPath,
    activeDocTitle,
    markdown: body,
  };
}

export function updateEngineeringDoc(
  projectDir: string,
  unit: string,
  patch: { doc?: string; markdown: string },
): { detail: EngineeringUnitDetail; absPath: string; relPath: string; docRel: string } {
  const summary = buildUnitSummary(projectDir, unit);
  if (!summary) {
    throw new HttpError(404, `Engineering unit not found: ${unit}`, 'unit_not_found');
  }
  const targetDocRel = patch.doc?.trim() || summary.docs[0]!.relPath;
  const resolved = resolveEngineeringDocPath(projectDir, unit, targetDocRel);
  if (!existsSync(resolved.absPath)) {
    throw new HttpError(404, `Engineering document not found: ${resolved.docRel}`, 'doc_not_found');
  }
  const existingRaw = readFileSync(resolved.absPath, 'utf8');
  const { hasFrontmatter, data } = parseFrontmatter(existingRaw);
  const nextContent = hasFrontmatter
    ? stringifyFrontmatter({ ...data, ...('updated' in data ? { updated: isoDate() } : {}) }, patch.markdown)
    : `${patch.markdown.replace(/\r\n/g, '\n').trimEnd()}\n`;

  writeFileAtomic(resolved.absPath, nextContent);
  return {
    detail: getEngineeringUnit(projectDir, unit, resolved.docRel),
    absPath: resolved.absPath,
    relPath: resolved.relPath,
    docRel: resolved.docRel,
  };
}
