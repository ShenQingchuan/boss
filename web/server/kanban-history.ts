/**
 * Kanban `history.md` parser and append helper.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KanbanHistoryEntry, KanbanHistoryResponse } from '@shared/types';
import { isoDate, writeFileAtomic } from './util.ts';

export function historyPathOf(projectDir: string): string {
  return join(projectDir, '.agents', 'kanban', 'history.md');
}

export function parseHistory(markdown: string): KanbanHistoryEntry[] {
  const entries: KanbanHistoryEntry[] = [];
  const blocks = markdown.split(/\n(?=###\s+\[)/);
  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    const head = /^###\s+\[([^\]]+)\]\s+(.+)$/m.exec(block);
    if (!head) continue;
    const field = (label: string): string => {
      const re = new RegExp(`^-\\s+\\*\\*${label}\\*\\*:\\s*(.+)$`, 'm');
      return re.exec(block)?.[1]?.trim() ?? '';
    };
    const changedRaw = field('改动文件');
    const changedFiles = changedRaw
      ? changedRaw
          .split(',')
          .map((s) => s.trim().replace(/^`|`$/g, ''))
          .filter(Boolean)
      : [];
    entries.push({
      id: head[1]!.toLowerCase(),
      title: head[2]!.trim(),
      completedAt: field('完成时间'),
      spec: field('产品规格').replace(/^`|`$/g, ''),
      result: field('确认结果'),
      changedFiles,
      raw: block,
    });
  }
  return entries.reverse();
}

export function getKanbanHistory(projectDir: string): KanbanHistoryResponse {
  const filePath = historyPathOf(projectDir);
  if (!existsSync(filePath)) return { markdown: '', entries: [] };
  const markdown = readFileSync(filePath, 'utf8');
  return { markdown, entries: parseHistory(markdown) };
}

export function appendHistoryEntry(
  projectDir: string,
  card: { id: string; title: string; spec: string },
  options: { result?: string; changedFiles?: string[] } = {},
): KanbanHistoryEntry {
  const filePath = historyPathOf(projectDir);
  const completedAt = isoDate();
  const result = options.result?.trim() || '用户确认通过，功能正常';
  const changed = (options.changedFiles ?? []).map((f) => f.trim()).filter(Boolean);
  const changedLine = changed.length ? changed.map((f) => `\`${f}\``).join(', ') : '无';
  const block = [
    `### [${card.id.toUpperCase()}] ${card.title}`,
    `- **完成时间**: ${completedAt}`,
    `- **产品规格**: \`${card.spec}\``,
    `- **确认结果**: ${result}`,
    `- **改动文件**: ${changedLine}`,
    '',
  ].join('\n');

  const prev = existsSync(filePath) ? readFileSync(filePath, 'utf8') : '# 产品交付历史 (History)\n\n';
  const sep = prev.endsWith('\n\n') ? '' : prev.endsWith('\n') ? '\n' : '\n\n';
  writeFileAtomic(filePath, `${prev}${sep}${block}`);

  return {
    id: card.id,
    title: card.title,
    completedAt,
    spec: card.spec,
    result,
    changedFiles: changed,
    raw: block.trim(),
  };
}
