/**
 * Minimal Open-Artifacts Type API bridge (`/api/open-artifacts.type.*`).
 * Connects Studio type-server callbacks (`presence`, `wake`, `touch`, `quiet`, `artifact`)
 * directly to Boss Web's WakeRouter, Antigravity session bindings, and SSE event hub.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readOwnerSession } from './comments.ts';
import { isNudgeReady } from './antigravity/nudge.ts';
import { UNOWNED_KEY, sessionKeyOf } from './inbox.ts';
import { readBodyJson, sendJson, type ApiDeps } from './http-helpers.ts';
import { HttpError } from './util.ts';

const PREFIX = '/api/open-artifacts.type.';

function isLoopbackRemote(addr: string | undefined): boolean {
  if (!addr) return true;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function ownerFor(deps: ApiDeps, artifactRoot: string, workspaceId: string) {
  return (
    readOwnerSession(artifactRoot) ??
    [...deps.sessionBindings.values()].find((b) => b.workspaceIds.includes(workspaceId))
  );
}

export async function handleStudioTypeApiRoute(
  deps: ApiDeps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith(PREFIX)) return false;

  if (!isLoopbackRemote(req.socket.remoteAddress)) {
    throw new HttpError(403, 'Loopback only', 'forbidden_origin');
  }
  if (!deps.studio.isValidTypeToken(req.headers.authorization)) {
    throw new HttpError(401, 'Invalid studio type token', 'unauthorized');
  }

  const route = pathname.slice(PREFIX.length);
  const method = req.method ?? 'GET';

  if (route === 'artifact' && method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    const found = deps.studio.lookupArtifact(id);
    if (!found) throw new HttpError(404, `Unknown studio artifact: ${id}`, 'not_found');
    const owner = ownerFor(deps, found.artifact.root, found.workspaceId);
    sendJson(res, 200, {
      id,
      url: `open-artifacts://artifact/${id}`,
      root: found.artifact.root,
      title: found.artifact.title,
      owner: owner ? { label: owner.session.slice(0, 8), harness: owner.harness } : null,
      agentName: 'Antigravity',
      view_url: found.viewerUrl,
    });
    return true;
  }

  if (route === 'presence' && method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    const found = deps.studio.lookupArtifact(id);
    if (!found) {
      sendJson(res, 200, {
        presence: 'online',
        canSend: true,
        canSendSession: false,
        busy: false,
        agentName: 'Antigravity',
        wakesIdle: false,
        waiting: 0,
      });
      return true;
    }
    const owner = ownerFor(deps, found.artifact.root, found.workspaceId);
    const sessionKey = owner?.session ? sessionKeyOf(owner.harness, owner.session) : UNOWNED_KEY;
    sendJson(res, 200, {
      presence: owner?.session ? 'online' : 'offline',
      canSend: true,
      canSendSession: true,
      busy: false,
      agentName: 'Antigravity',
      wakesIdle: Boolean(owner?.session && isNudgeReady()),
      waiting: deps.wake.inbox.count(sessionKey),
    });
    return true;
  }

  if (route === 'wake' && method === 'POST') {
    const body = await readBodyJson(req);
    const id = typeof body.id === 'string' ? body.id : '';
    const found = deps.studio.lookupArtifact(id);
    if (!found) {
      sendJson(res, 200, { status: 'failed', via: 'failed' });
      return true;
    }
    const { workspaceId, artifact } = found;
    // If this studio doc is a bridged workspace doc, flush latest edits and target the active .md file.
    deps.docBridge.syncBridgeToMarkdown(id);
    const bridgedRelPath = deps.docBridge.resolveActiveRelPath(id);
    const wakeArtifact = bridgedRelPath ? { ...artifact, relPath: bridgedRelPath } : artifact;
    const owner = ownerFor(deps, artifact.root, workspaceId);
    const requests = Array.isArray(body.requests) ? body.requests : [];
    const threads = Array.isArray(body.threads) ? body.threads : [];
    const ids: string[] = [];
    let anyNudged = false;
    let anyQueued = false;

    for (const raw of requests) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const reqId = typeof item.id === 'string' && item.id ? item.id : `req_${Date.now().toString(36)}`;
      ids.push(reqId);
      const userText = typeof item.userText === 'string' ? item.userText : '';
      const rawText = typeof item.text === 'string' ? item.text : userText;
      if (!rawText.trim()) continue;
      const result = await deps.wake.wake({
        workspaceId,
        artifact: wakeArtifact,
        text: rawText,
        kind: 'ask',
        targetSession: owner,
      });
      if (result.nudged) anyNudged = true;
      if (result.queued) anyQueued = true;
    }

    for (const raw of threads) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const text =
        typeof item.text === 'string'
          ? item.text
          : typeof item.body === 'string'
            ? item.body
            : JSON.stringify(item).slice(0, 1500);
      const result = await deps.wake.wake({
        workspaceId,
        artifact: wakeArtifact,
        text,
        kind: 'comment',
        targetSession: owner,
      });
      if (result.nudged) anyNudged = true;
      if (result.queued) anyQueued = true;
    }

    if (threads.length > 0) deps.events.emit(workspaceId, 'comments', artifact.relPath, artifact.id);
    if (requests.length > 0) deps.events.emit(workspaceId, 'session', artifact.relPath, artifact.id);

    sendJson(res, 200, {
      status: anyNudged ? 'delivered' : anyQueued ? 'inbox' : 'failed',
      via: anyNudged ? 'session' : anyQueued ? 'inbox' : 'failed',
      ids,
    });
    return true;
  }

  if (route === 'touch' && method === 'POST') {
    const body = await readBodyJson(req);
    const id = typeof body.id === 'string' ? body.id : '';
    const bridged = deps.docBridge.syncBridgeToMarkdown(id);
    const found = deps.studio.lookupArtifact(id);
    if (found && !bridged) {
      deps.events.emit(found.workspaceId, 'artifacts', found.artifact.relPath, found.artifact.id);
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (route === 'quiet' && method === 'POST') {
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (route === 'context' && method === 'POST') {
    sendJson(res, 200, { ok: true });
    return true;
  }

  throw new HttpError(404, `Unknown studio type API route: ${route}`, 'not_found');
}
