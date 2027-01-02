/**
 * Shared HTTP response & body parsing helpers for Boss Web API routes.
 */
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SessionRef, SessionStatus, WorkspaceRecord } from '@shared/types';
import { readOwnerSession } from './comments.ts';
import { isNudgeReady } from './antigravity/nudge.ts';
import { getAntigravitySessionInfo } from './antigravity/session-info.ts';
import { UNOWNED_KEY, sessionKeyOf } from './inbox.ts';
import type { DocBridgeManager } from './doc-bridge.ts';
import type { WorkspaceEventsHub } from './sse.ts';
import type { TypeServerSupervisor } from './type-servers.ts';
import type { WakeRouter } from './wake-router.ts';
import type { WorkspaceRegistry } from './workspaces.ts';
import { HttpError, mimeTypeOf } from './util.ts';

export interface ApiDeps {
  bossRoot: string;
  version: string;
  startedAt: string;
  host: string;
  port: () => number;
  daemonUrl: () => string;
  registry: WorkspaceRegistry;
  events: WorkspaceEventsHub;
  studio: TypeServerSupervisor;
  docBridge: DocBridgeManager;
  wake: WakeRouter;
  sessionBindings: Map<string, SessionRef & { workspaceIds: string[] }>;
  persistSessionBindings?: () => void;
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(`${JSON.stringify(payload)}\n`);
}

export async function readBodyJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 8 * 1024 * 1024) throw new HttpError(413, 'Request body too large', 'payload_too_large');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    throw new HttpError(400, 'Invalid JSON body', 'invalid_json');
  }
}

export function sendFile(res: ServerResponse, filePath: string): void {
  res.writeHead(200, {
    'content-type': mimeTypeOf(filePath),
    'cache-control': 'no-store',
  });
  res.end(readFileSync(filePath));
}

export async function buildSessionStatus(
  deps: ApiDeps,
  artifactRoot: string,
  workspaceId: string,
): Promise<SessionStatus> {
  const owner =
    readOwnerSession(artifactRoot) ??
    [...deps.sessionBindings.values()].find((b) => b.workspaceIds.includes(workspaceId));
  const sessionKey = owner?.session ? sessionKeyOf(owner.harness, owner.session) : UNOWNED_KEY;
  const last = deps.wake.getLastReply(sessionKey);
  const info = owner?.session
    ? await getAntigravitySessionInfo(owner.session).catch(() => undefined)
    : undefined;
  return {
    ref: owner ? { harness: owner.harness, session: owner.session, workspace: owner.workspace } : undefined,
    info,
    nudgeReady: isNudgeReady(),
    pendingCount: deps.wake.inbox.count(sessionKey),
    lastReply: last?.text,
    lastReplyAt: last?.at,
  };
}

export function viewerUrlFor(
  deps: ApiDeps,
  ws: WorkspaceRecord,
  scope: 'project' | 'spec',
  slug: string,
  specName?: string,
): string {
  return scope === 'spec' && specName
    ? `${deps.daemonUrl()}/w/${ws.id}/artifacts/spec/${specName}/${slug}`
    : `${deps.daemonUrl()}/w/${ws.id}/artifacts/project/${slug}`;
}
