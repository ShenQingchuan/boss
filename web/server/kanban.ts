/**
 * Data-only Kanban engine for `.agents/kanban/` (board.json, cards/<id>.md, history.md).
 * Enforces strict spec existence, WIP limits, parallel worktree uniqueness, and archiving.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import type {
  EngineeringUnitSummary,
  KanbanBoardConfig,
  KanbanCardFrontmatter,
  KanbanCardView,
  KanbanHistoryEntry,
  KanbanLaneDef,
  KanbanLaneId,
  KanbanMode,
  KanbanPriority,
  KanbanStateResponse,
  KanbanValidationIssue,
} from '@shared/types';
import { KANBAN_LANE_IDS } from '../shared/types.ts';
import {
  HttpError,
  ensureAgentsRoot,
  ensureContainedPath,
  isoDate,
  parseFrontmatter,
  readJsonSafe,
  stringifyFrontmatter,
  writeFileAtomic,
  writeJsonAtomic,
} from './util.ts';
import { readSpecRaw } from './specs.ts';
import { appendHistoryEntry, getKanbanHistory, historyPathOf, parseHistory } from './kanban-history.ts';

export { getKanbanHistory, parseHistory };

export const CARD_ID_RE = /^(feat|fix)-\d{3,}$/;
export const CARD_SPEC_PATH_RE = /^\.agents\/specs\/([a-z0-9][a-z0-9-]*)\/README\.md$/;
const LANE_SET = new Set<string>(KANBAN_LANE_IDS);
const PRIORITY_SET = new Set<string>(['high', 'medium', 'low']);

export const DEFAULT_LANES: KanbanLaneDef[] = [
  { id: 'backlog', label: '待处理', labelEn: 'Backlog' },
  { id: 'todo', label: '待开发', labelEn: 'Todo' },
  { id: 'in_progress', label: '进行中', labelEn: 'In Progress' },
  { id: 'ready_for_review', label: '待验收', labelEn: 'Ready for Review' },
];

export function defaultBoardConfig(projectDir: string, mode: KanbanMode = 'serial', wipLimit?: number): KanbanBoardConfig {
  return {
    version: 1,
    projectName: basename(projectDir) || 'project',
    mode,
    wipLimit: wipLimit ?? (mode === 'parallel' ? 3 : 1),
    lanes: DEFAULT_LANES,
  };
}

function kanbanPaths(projectDir: string) {
  const root = join(projectDir, '.agents', 'kanban');
  return {
    root,
    board: join(root, 'board.json'),
    cardsDir: join(root, 'cards'),
    history: join(root, 'history.md'),
  };
}

function normalizeBoard(raw: Partial<KanbanBoardConfig>, projectDir: string): KanbanBoardConfig {
  const mode: KanbanMode = raw.mode === 'parallel' ? 'parallel' : 'serial';
  const wipLimit =
    typeof raw.wipLimit === 'number' && Number.isInteger(raw.wipLimit) && raw.wipLimit >= 1
      ? raw.wipLimit
      : mode === 'parallel'
        ? 3
        : 1;
  const lanes = Array.isArray(raw.lanes) && raw.lanes.length === 4
    ? DEFAULT_LANES.map((def) => {
        const match = raw.lanes!.find((l) => l && l.id === def.id);
        return match
          ? { id: def.id, label: String(match.label || def.label), labelEn: String(match.labelEn || def.labelEn) }
          : def;
      })
    : DEFAULT_LANES;
  return {
    version: 1,
    projectName: (typeof raw.projectName === 'string' && raw.projectName.trim()) || basename(projectDir) || 'project',
    mode,
    wipLimit,
    lanes,
  };
}

export function initKanban(
  projectDir: string,
  options: { projectName?: string; mode?: KanbanMode; wipLimit?: number } = {},
): KanbanBoardConfig {
  const p = kanbanPaths(projectDir);
  mkdirSync(p.cardsDir, { recursive: true });
  let board: KanbanBoardConfig;
  if (existsSync(p.board)) {
    board = normalizeBoard(readJsonSafe<Partial<KanbanBoardConfig>>(p.board, {}), projectDir);
  } else {
    board = defaultBoardConfig(projectDir, options.mode ?? 'serial', options.wipLimit);
    if (options.projectName?.trim()) board.projectName = options.projectName.trim();
    writeJsonAtomic(p.board, board);
  }
  if (!existsSync(historyPathOf(projectDir))) {
    writeFileAtomic(historyPathOf(projectDir), '# 产品交付历史 (History)\n\n');
  }
  return board;
}

export function updateBoardConfig(
  projectDir: string,
  patch: { projectName?: string; mode?: KanbanMode; wipLimit?: number },
): KanbanBoardConfig {
  const p = kanbanPaths(projectDir);
  initKanban(projectDir);
  const current = normalizeBoard(readJsonSafe<Partial<KanbanBoardConfig>>(p.board, {}), projectDir);
  const nextMode: KanbanMode = patch.mode === 'parallel' ? 'parallel' : patch.mode === 'serial' ? 'serial' : current.mode;
  const next = normalizeBoard(
    {
      ...current,
      projectName: patch.projectName ?? current.projectName,
      mode: nextMode,
      wipLimit: patch.wipLimit ?? current.wipLimit,
    },
    projectDir,
  );
  writeJsonAtomic(p.board, next);
  return next;
}

function validateSpecRef(projectDir: string, spec: string): { ok: true; specName: string } | { ok: false; code: 'invalid_spec_path' | 'missing_spec'; message: string } {
  const m = CARD_SPEC_PATH_RE.exec(spec);
  if (!m?.[1]) {
    return {
      ok: false,
      code: 'invalid_spec_path',
      message: `spec must match .agents/specs/<spec-name>/README.md (got "${spec}")`,
    };
  }
  const specName = m[1];
  const fullPath = join(projectDir, '.agents', 'specs', specName, 'README.md');
  if (!existsSync(fullPath)) {
    return {
      ok: false,
      code: 'missing_spec',
      message: `Referenced spec does not exist: ${spec}`,
    };
  }
  return { ok: true, specName };
}

export function getKanbanState(
  projectDir: string,
  engineeringUnits: EngineeringUnitSummary[] = [],
): KanbanStateResponse {
  const p = kanbanPaths(projectDir);
  const initialized = existsSync(p.board) || existsSync(p.cardsDir);
  const board = existsSync(p.board)
    ? normalizeBoard(readJsonSafe<Partial<KanbanBoardConfig>>(p.board, {}), projectDir)
    : defaultBoardConfig(projectDir);

  const cards: KanbanCardView[] = [];
  const validationErrors: KanbanValidationIssue[] = [];

  if (existsSync(p.cardsDir)) {
    let files: string[] = [];
    try {
      files = readdirSync(p.cardsDir).filter((f) => f.endsWith('.md')).sort();
    } catch {
      files = [];
    }
    const worktreeOwners = new Map<string, string[]>();

    for (const file of files) {
      const stem = file.slice(0, -3);
      const raw = readFileSync(join(p.cardsDir, file), 'utf8');
      const { data, body } = parseFrontmatter(raw);
      const issues: KanbanValidationIssue[] = [];
      const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : stem;
      if (!CARD_ID_RE.test(id) || id !== stem) {
        issues.push({
          cardId: id,
          field: 'id',
          code: 'invalid_id',
          message: `Card id "${id}" must match ^(feat|fix)-\\d{3,}$ and filename "${stem}.md"`,
        });
      }
      const laneRaw = typeof data.lane === 'string' ? data.lane.trim() : 'backlog';
      const lane: KanbanLaneId = LANE_SET.has(laneRaw) ? (laneRaw as KanbanLaneId) : 'backlog';
      if (!LANE_SET.has(laneRaw)) {
        issues.push({
          cardId: id,
          field: 'lane',
          code: 'invalid_lane',
          message: `Invalid lane "${laneRaw}"`,
        });
      }
      const spec = typeof data.spec === 'string' ? data.spec.trim() : '';
      const specCheck = validateSpecRef(projectDir, spec);
      let specMeta: KanbanCardView['specMeta'];
      if (!specCheck.ok) {
        issues.push({ cardId: id, field: 'spec', code: specCheck.code, message: specCheck.message });
      } else {
        const parsedSpec = readSpecRaw(projectDir, specCheck.specName);
        if (parsedSpec) {
          specMeta = {
            name: parsedSpec.name,
            title: parsedSpec.frontmatter.title,
            status: parsedSpec.frontmatter.status,
            summary: parsedSpec.summary,
            acceptance: parsedSpec.acceptance,
          };
        }
      }
      const priorityRaw = typeof data.priority === 'string' ? data.priority.trim() : 'medium';
      const priority: KanbanPriority = PRIORITY_SET.has(priorityRaw) ? (priorityRaw as KanbanPriority) : 'medium';
      const worktree = typeof data.worktree === 'string' && data.worktree.trim() ? data.worktree.trim() : undefined;
      if (board.mode === 'parallel' && lane === 'in_progress') {
        if (!worktree) {
          issues.push({
            cardId: id,
            field: 'worktree',
            code: 'missing_worktree',
            message: 'worktree is required in parallel mode when lane is in_progress',
          });
        } else {
          const list = worktreeOwners.get(worktree) ?? [];
          list.push(id);
          worktreeOwners.set(worktree, list);
        }
      }
      const linkedEngineering = engineeringUnits.filter((u) => u.relatedCards.includes(id.toLowerCase()));
      cards.push({
        id,
        title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : id,
        lane,
        spec,
        priority,
        assigned: typeof data.assigned === 'string' && data.assigned.trim() ? data.assigned.trim() : undefined,
        worktree,
        order: typeof data.order === 'number' ? data.order : undefined,
        created: typeof data.created === 'string' ? data.created : isoDate(),
        updated: typeof data.updated === 'string' ? data.updated : isoDate(),
        body: body.trim(),
        path: `.agents/kanban/cards/${file}`,
        specExists: specCheck.ok,
        specMeta,
        linkedEngineering,
        validationIssues: issues,
      });
    }

    for (const [wt, ids] of worktreeOwners.entries()) {
      if (ids.length > 1) {
        for (const card of cards) {
          if (ids.includes(card.id)) {
            card.validationIssues.push({
              cardId: card.id,
              field: 'worktree',
              code: 'duplicate_worktree',
              message: `Duplicate worktree "${wt}" shared by ${ids.join(', ')}`,
            });
          }
        }
      }
    }
  }

  for (const c of cards) validationErrors.push(...c.validationIssues);
  cards.sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999) || a.id.localeCompare(b.id));

  const historyCount = getKanbanHistory(projectDir).entries.length;
  return { initialized, board, cards, validationErrors, historyCount };
}

function nextCardId(projectDir: string, kind: 'feat' | 'fix'): string {
  const re = new RegExp(`^${kind}-(\\d+)$`, 'i');
  let max = 0;
  const p = kanbanPaths(projectDir);
  if (existsSync(p.cardsDir)) {
    for (const f of readdirSync(p.cardsDir)) {
      const m = re.exec(f.replace(/\.md$/, ''));
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  for (const h of getKanbanHistory(projectDir).entries) {
    const m = re.exec(h.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${kind}-${String(max + 1).padStart(3, '0')}`;
}

function writeCardFile(projectDir: string, fm: KanbanCardFrontmatter, body: string): void {
  const agentsRoot = ensureAgentsRoot(projectDir);
  const cardPath = ensureContainedPath(agentsRoot, join(agentsRoot, 'kanban', 'cards', `${fm.id}.md`));
  writeFileAtomic(cardPath, stringifyFrontmatter(fm as unknown as Record<string, unknown>, body));
}

function assertLaneRules(
  state: KanbanStateResponse,
  lane: KanbanLaneId,
  worktree: string | undefined,
  excludeCardId?: string,
  force = false,
): void {
  if (lane !== 'in_progress') return;
  const active = state.cards.filter((c) => c.lane === 'in_progress' && c.id !== excludeCardId);
  if (!force && active.length >= state.board.wipLimit) {
    throw new HttpError(
      409,
      `WIP limit reached (${active.length}/${state.board.wipLimit}). Move an active card out or pass force: true.`,
      'wip_limit',
    );
  }
  if (state.board.mode === 'parallel') {
    if (!worktree?.trim()) {
      throw new HttpError(422, 'worktree is required in parallel mode when lane is in_progress', 'missing_worktree');
    }
    const conflict = active.find((c) => c.worktree === worktree.trim());
    if (conflict) {
      throw new HttpError(409, `worktree "${worktree}" is already used by ${conflict.id}`, 'duplicate_worktree');
    }
  }
}

export interface CreateCardInput {
  id?: string;
  kind?: 'feat' | 'fix';
  title: string;
  lane?: KanbanLaneId;
  spec: string;
  priority?: KanbanPriority;
  assigned?: string;
  worktree?: string;
  order?: number;
  body?: string;
  force?: boolean;
}

export function createKanbanCard(
  projectDir: string,
  input: CreateCardInput,
  engineeringUnits: EngineeringUnitSummary[] = [],
): KanbanCardView {
  initKanban(projectDir);
  if (!input.title?.trim()) throw new HttpError(422, 'title is required', 'invalid_title');
  const specCheck = validateSpecRef(projectDir, input.spec?.trim() ?? '');
  if (!specCheck.ok) throw new HttpError(422, specCheck.message, specCheck.code);

  const kind = input.kind === 'fix' ? 'fix' : 'feat';
  const id = input.id?.trim() || nextCardId(projectDir, kind);
  if (!CARD_ID_RE.test(id)) throw new HttpError(422, `Invalid card id: ${id}`, 'invalid_id');
  const state = getKanbanState(projectDir);
  if (state.cards.some((c) => c.id === id)) {
    throw new HttpError(409, `Card already exists: ${id}`, 'card_exists');
  }
  const lane: KanbanLaneId = input.lane && LANE_SET.has(input.lane) ? input.lane : 'backlog';
  const worktree = lane === 'in_progress' ? input.worktree?.trim() || undefined : undefined;
  assertLaneRules(state, lane, worktree, undefined, input.force);

  const fm: KanbanCardFrontmatter = {
    id,
    title: input.title.trim(),
    lane,
    spec: input.spec.trim(),
    priority: input.priority && PRIORITY_SET.has(input.priority) ? input.priority : 'medium',
    assigned: input.assigned?.trim() || undefined,
    worktree,
    order: typeof input.order === 'number' ? input.order : (state.cards.filter((c) => c.lane === lane).length + 1) * 100,
    created: isoDate(),
    updated: isoDate(),
  };
  writeCardFile(projectDir, fm, input.body?.trim() ?? '');
  return getKanbanState(projectDir, engineeringUnits).cards.find((c) => c.id === id)!;
}

export function updateKanbanCard(
  projectDir: string,
  cardId: string,
  patch: Partial<CreateCardInput>,
  engineeringUnits: EngineeringUnitSummary[] = [],
): KanbanCardView {
  if (!CARD_ID_RE.test(cardId)) throw new HttpError(400, `Invalid card id: ${cardId}`, 'invalid_id');
  const state = getKanbanState(projectDir);
  const existing = state.cards.find((c) => c.id === cardId);
  if (!existing) throw new HttpError(404, `Card not found: ${cardId}`, 'card_not_found');

  const nextSpec = patch.spec !== undefined ? patch.spec.trim() : existing.spec;
  const specCheck = validateSpecRef(projectDir, nextSpec);
  if (!specCheck.ok) throw new HttpError(422, specCheck.message, specCheck.code);

  const nextLane: KanbanLaneId =
    patch.lane !== undefined ? (LANE_SET.has(patch.lane) ? patch.lane : existing.lane) : existing.lane;
  let nextWorktree = patch.worktree !== undefined ? patch.worktree.trim() || undefined : existing.worktree;
  if (nextLane === 'todo' || nextLane === 'backlog') nextWorktree = undefined;

  if (nextLane === 'in_progress' && (existing.lane !== 'in_progress' || nextWorktree !== existing.worktree)) {
    assertLaneRules(state, nextLane, nextWorktree, cardId, patch.force);
  }

  const fm: KanbanCardFrontmatter = {
    id: existing.id,
    title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
    lane: nextLane,
    spec: nextSpec,
    priority: patch.priority && PRIORITY_SET.has(patch.priority) ? patch.priority : existing.priority,
    assigned: patch.assigned !== undefined ? patch.assigned.trim() || undefined : existing.assigned,
    worktree: nextWorktree,
    order: patch.order !== undefined ? patch.order : existing.order,
    created: existing.created,
    updated: isoDate(),
  };
  const nextBody = patch.body !== undefined ? patch.body : existing.body;
  writeCardFile(projectDir, fm, nextBody);
  return getKanbanState(projectDir, engineeringUnits).cards.find((c) => c.id === cardId)!;
}

export function archiveKanbanCard(
  projectDir: string,
  cardId: string,
  options: { result?: string; changedFiles?: string[] } = {},
): { archivedId: string; entry: KanbanHistoryEntry } {
  if (!CARD_ID_RE.test(cardId)) throw new HttpError(400, `Invalid card id: ${cardId}`, 'invalid_id');
  const state = getKanbanState(projectDir);
  const existing = state.cards.find((c) => c.id === cardId);
  if (!existing) throw new HttpError(404, `Card not found: ${cardId}`, 'card_not_found');

  const entry = appendHistoryEntry(projectDir, existing, options);
  const agentsRoot = ensureAgentsRoot(projectDir);
  const cardPath = ensureContainedPath(agentsRoot, join(agentsRoot, 'kanban', 'cards', `${cardId}.md`));
  rmSync(cardPath, { force: true });

  return { archivedId: cardId, entry };
}

export function deleteKanbanCard(projectDir: string, cardId: string): boolean {
  if (!CARD_ID_RE.test(cardId)) throw new HttpError(400, `Invalid card id: ${cardId}`, 'invalid_id');
  const agentsRoot = ensureAgentsRoot(projectDir);
  const cardPath = ensureContainedPath(agentsRoot, join(agentsRoot, 'kanban', 'cards', `${cardId}.md`));
  if (!existsSync(cardPath)) return false;
  rmSync(cardPath, { force: true });
  return true;
}
