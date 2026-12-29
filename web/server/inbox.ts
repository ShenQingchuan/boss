/**
 * Per-session JSONL Inbox stored under `<bossRoot>/.local/boss-web/inbox/`.
 * Atomic append via temp-file rename keeps concurrent hook reads consistent.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isoNow, shortId, writeFileAtomic } from './util.ts';

export const UNOWNED_KEY = '_unowned';

export interface InboxItem {
  id: string;
  sessionKey: string;
  artifactId?: string;
  workspaceId?: string;
  text: string;
  createdAt: string;
}

export function sessionKeyOf(harness: string, session: string | null | undefined): string {
  if (!session) return UNOWNED_KEY;
  const safe = session.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128);
  return safe ? `${harness}__${safe}` : UNOWNED_KEY;
}

export class SessionInbox {
  readonly dir: string;

  constructor(bossRoot: string) {
    this.dir = join(bossRoot, '.local', 'boss-web', 'inbox');
    mkdirSync(this.dir, { recursive: true });
  }

  private fileOf(sessionKey: string): string {
    const safe = sessionKey.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160) || UNOWNED_KEY;
    return join(this.dir, `${safe}.jsonl`);
  }

  enqueue(sessionKey: string, text: string, meta?: { artifactId?: string; workspaceId?: string }): InboxItem {
    const item: InboxItem = {
      id: shortId('inb'),
      sessionKey,
      artifactId: meta?.artifactId,
      workspaceId: meta?.workspaceId,
      text,
      createdAt: isoNow(),
    };
    const path = this.fileOf(sessionKey);
    const existing = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const line = `${JSON.stringify(item)}\n`;
    writeFileAtomic(path, `${existing}${line}`);
    return item;
  }

  peek(sessionKey: string): InboxItem[] {
    const path = this.fileOf(sessionKey);
    if (!existsSync(path)) return [];
    const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean);
    const out: InboxItem[] = [];
    for (const line of lines) {
      try {
        out.push(JSON.parse(line) as InboxItem);
      } catch {
        continue;
      }
    }
    return out;
  }

  drain(sessionKey: string): InboxItem[] {
    const path = this.fileOf(sessionKey);
    const items = this.peek(sessionKey);
    if (items.length > 0) {
      rmSync(path, { force: true });
    }
    return items;
  }

  count(sessionKey: string): number {
    return this.peek(sessionKey).length;
  }

  /**
   * Moves any items waiting in `_unowned` for a specific workspace or artifact to `targetKey`.
   */
  adoptUnowned(targetKey: string, filter?: { workspaceId?: string; artifactId?: string }): number {
    if (targetKey === UNOWNED_KEY) return 0;
    const unowned = this.peek(UNOWNED_KEY);
    if (!unowned.length) return 0;
    const keep: InboxItem[] = [];
    const move: InboxItem[] = [];
    for (const item of unowned) {
      const matchArtifact = filter?.artifactId ? item.artifactId === filter.artifactId : false;
      const matchWs = filter?.workspaceId ? item.workspaceId === filter.workspaceId : false;
      if (matchArtifact || matchWs || (!filter?.artifactId && !filter?.workspaceId)) {
        move.push(item);
      } else {
        keep.push(item);
      }
    }
    if (!move.length) return 0;
    const unownedPath = this.fileOf(UNOWNED_KEY);
    if (keep.length) writeFileAtomic(unownedPath, `${keep.map((i) => JSON.stringify(i)).join('\n')}\n`);
    else rmSync(unownedPath, { force: true });

    const targetPath = this.fileOf(targetKey);
    const existing = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : '';
    const added = move.map((i) => JSON.stringify({ ...i, sessionKey: targetKey })).join('\n');
    writeFileAtomic(targetPath, `${existing}${added}\n`);
    return move.length;
  }
}
