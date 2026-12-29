/**
 * Per-workspace Server-Sent Events hub + debounced filesystem watcher on `<projectDir>/.agents/`.
 */
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { ServerResponse } from 'node:http';
import type { WorkspaceEvent, WorkspaceEventType } from '@shared/types';

const DEBOUNCE_MS = 180;

export type FsChangeListener = (workspaceId: string, projectDir: string, relPath: string) => void;

export class WorkspaceEventsHub {
  private readonly clients = new Map<string, Set<ServerResponse>>();
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly onFsChange?: FsChangeListener;

  constructor(onFsChange?: FsChangeListener) {
    this.onFsChange = onFsChange;
  }

  subscribe(workspaceId: string, projectDir: string, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    let set = this.clients.get(workspaceId);
    if (!set) {
      set = new Set();
      this.clients.set(workspaceId, set);
    }
    set.add(res);
    this.ensureWatcher(workspaceId, projectDir);
    this.sendTo(res, { type: 'connected', ts: new Date().toISOString() });

    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        this.unsubscribe(workspaceId, res);
      }
    }, 25_000);
    ping.unref?.();

    res.on('close', () => {
      clearInterval(ping);
      this.unsubscribe(workspaceId, res);
    });
  }

  private unsubscribe(workspaceId: string, res: ServerResponse): void {
    const set = this.clients.get(workspaceId);
    if (!set) return;
    set.delete(res);
    if (set.size === 0) {
      this.clients.delete(workspaceId);
      const w = this.watchers.get(workspaceId);
      if (w) {
        w.close();
        this.watchers.delete(workspaceId);
      }
    }
  }

  private sendTo(res: ServerResponse, event: WorkspaceEvent): void {
    try {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      /* client disconnected */
    }
  }

  emit(workspaceId: string, type: WorkspaceEventType, path?: string, id?: string): void {
    const set = this.clients.get(workspaceId);
    if (!set || set.size === 0) return;
    const event: WorkspaceEvent = { type, path, id, ts: new Date().toISOString() };
    for (const res of set) this.sendTo(res, event);
  }

  private classifyPath(rel: string): WorkspaceEventType | null {
    const norm = rel.replace(/\\/g, '/');
    if (norm.includes('comments.json')) return 'comments';
    if (norm.startsWith('kanban/')) return 'kanban';
    if (norm.startsWith('engineering/')) return 'engineering';
    if (norm.includes('/artifacts/') || norm.startsWith('artifacts/')) return 'artifacts';
    if (norm.startsWith('specs/')) return 'specs';
    return null;
  }

  private ensureWatcher(workspaceId: string, projectDir: string): void {
    if (this.watchers.has(workspaceId)) return;
    const agentsDir = join(projectDir, '.agents');
    if (!existsSync(agentsDir)) return;
    try {
      const watcher = watch(agentsDir, { recursive: true }, (_ev, filename) => {
        if (!filename) return;
        const rel = String(filename);
        const type = this.classifyPath(rel);
        if (!type) return;
        const key = `${workspaceId}:${type}`;
        const prev = this.debounceTimers.get(key);
        if (prev) clearTimeout(prev);
        this.debounceTimers.set(
          key,
          setTimeout(() => {
            this.debounceTimers.delete(key);
            this.onFsChange?.(workspaceId, projectDir, rel);
            this.emit(workspaceId, type, rel);
          }, DEBOUNCE_MS),
        );
      });
      watcher.on('error', () => {
        watcher.close();
        this.watchers.delete(workspaceId);
      });
      this.watchers.set(workspaceId, watcher);
    } catch {
      /* recursive watch unsupported on some filesystems */
    }
  }

  shutdown(): void {
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
    for (const set of this.clients.values()) {
      for (const res of set) {
        try {
          res.end();
        } catch {
          /* ignore */
        }
      }
    }
    this.clients.clear();
  }
}
