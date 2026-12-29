/**
 * Engineering unit scanner for `.agents/engineering/<unit>/README.md`.
 * Extracts related specs and linked Kanban card IDs (`- 关联产品卡片：...`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { EngineeringUnitDetail, EngineeringUnitSummary } from '@shared/types';
import { HttpError, firstHeading, parseFrontmatter } from './util.ts';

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
    if (name.startsWith('.')) continue;
    const unitDir = join(engRoot, name);
    const readmePath = join(unitDir, 'README.md');
    try {
      if (!statSync(unitDir).isDirectory() || !existsSync(readmePath)) continue;
      const raw = readFileSync(readmePath, 'utf8');
      const { data, body } = parseFrontmatter(raw);
      const title =
        (typeof data.title === 'string' && data.title.trim()) ||
        firstHeading(body) ||
        name;
      units.push({
        unit: name,
        title,
        status: extractStatus(body, data),
        relatedSpecs: extractRelatedSpecs(raw, data),
        relatedCards: extractRelatedCards(raw, data),
        path: `.agents/engineering/${name}/README.md`,
      });
    } catch {
      continue;
    }
  }
  return units;
}

export function getEngineeringUnit(projectDir: string, unit: string): EngineeringUnitDetail {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(unit)) {
    throw new HttpError(400, `Invalid engineering unit name: ${unit}`, 'invalid_unit');
  }
  const readmePath = join(projectDir, '.agents', 'engineering', unit, 'README.md');
  if (!existsSync(readmePath)) {
    throw new HttpError(404, `Engineering unit not found: ${unit}`, 'unit_not_found');
  }
  const raw = readFileSync(readmePath, 'utf8');
  const { data, body } = parseFrontmatter(raw);
  const title =
    (typeof data.title === 'string' && data.title.trim()) ||
    firstHeading(body) ||
    unit;
  return {
    unit,
    title,
    status: extractStatus(body, data),
    relatedSpecs: extractRelatedSpecs(raw, data),
    relatedCards: extractRelatedCards(raw, data),
    path: `.agents/engineering/${unit}/README.md`,
    markdown: body,
  };
}
