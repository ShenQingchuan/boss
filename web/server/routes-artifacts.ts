/**
 * Per-workspace Artifacts REST sub-router:
 *   - GET/POST /api/workspaces/:wid/artifacts
 *   - GET/POST/PUT/PATCH /api/workspaces/:wid/artifacts/{project/:slug|spec/:specName/:slug}/...
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ArtifactScope, ArtifactType, CommentStatus, WorkspaceRecord } from '@shared/types';
import {
  createArtifact,
  listArtifactFiles,
  listArtifacts,
  readArtifactFile,
  resolveArtifact,
  writeArtifactFile,
} from './artifacts-store.ts';
import {
  createCommentThread,
  patchCommentThread,
  readThreads,
  writeOwnerSession,
} from './comments.ts';
import { startNewConversation } from './antigravity/starter.ts';
import { sessionKeyOf } from './inbox.ts';
import { HttpError, isLoopbackOrigin } from './util.ts';
import {
  buildSessionStatus,
  readBodyJson,
  sendJson,
  viewerUrlFor,
  type ApiDeps,
} from './http-helpers.ts';

function parseArtifactTail(segments: string[]): {
  scope: ArtifactScope;
  specName?: string;
  slug: string;
  rest: string[];
} | null {
  if (segments[0] === 'project' && segments[1]) {
    return { scope: 'project', slug: decodeURIComponent(segments[1]), rest: segments.slice(2) };
  }
  if (segments[0] === 'spec' && segments[1] && segments[2]) {
    return {
      scope: 'spec',
      specName: decodeURIComponent(segments[1]),
      slug: decodeURIComponent(segments[2]),
      rest: segments.slice(3),
    };
  }
  return null;
}

export async function handleWorkspaceArtifactsRoute(
  deps: ApiDeps,
  ws: WorkspaceRecord,
  sub: string,
  method: string,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (sub === '/artifacts' && method === 'GET') {
    const scope = (url.searchParams.get('scope') ?? 'all') as 'all' | ArtifactScope;
    const spec = url.searchParams.get('spec') ?? undefined;
    const type = (url.searchParams.get('type') ?? undefined) as ArtifactType | undefined;
    sendJson(res, 200, { artifacts: listArtifacts(ws.projectDir, { scope, spec, type }) });
    return true;
  }
  if (sub === '/artifacts' && method === 'POST') {
    const body = await readBodyJson(req);
    const artifact = createArtifact(ws.projectDir, {
      scope: body.scope === 'spec' ? 'spec' : 'project',
      specName: typeof body.specName === 'string' ? body.specName : undefined,
      slug: String(body.slug || body.title || ''),
      type: String(body.type || 'page') as ArtifactType,
      title: String(body.title || body.slug || ''),
    });
    deps.events.emit(ws.id, 'artifacts', artifact.relPath, artifact.id);
    sendJson(res, 201, { artifact });
    return true;
  }

  if (!sub.startsWith('/artifacts/')) return false;
  const parts = sub.slice('/artifacts/'.length).split('/').filter(Boolean);
  const parsed = parseArtifactTail(parts);
  if (!parsed) throw new HttpError(400, 'Invalid artifact URL', 'invalid_artifact_url');
  const art = resolveArtifact(ws.projectDir, parsed.scope, parsed.slug, parsed.specName);
  const rest = parsed.rest;

  if (rest.length === 0 && method === 'GET') {
    sendJson(res, 200, {
      artifact: art,
      files: listArtifactFiles(art.root),
      session: await buildSessionStatus(deps, art.root, ws.id),
    });
    return true;
  }
  if (rest[0] === 'open' && (method === 'POST' || method === 'GET')) {
    const viewerUrl = viewerUrlFor(deps, ws, art.scope, art.slug, art.specName);
    const reqOrigin =
      typeof req.headers.origin === 'string'
        ? req.headers.origin
        : typeof req.headers.host === 'string'
          ? `http://${req.headers.host}`
          : undefined;
    const shellOrigin =
      reqOrigin && isLoopbackOrigin(reqOrigin, deps.port()) ? new URL(reqOrigin).origin : deps.daemonUrl();
    const opened = await deps.studio.openArtifact(art, {
      viewerUrl,
      shellOrigin,
      workspaceId: ws.id,
    });
    sendJson(res, 200, {
      artifact: art,
      url: opened.url,
      pageUrl: opened.pageUrl,
      serverKind: opened.serverKind,
      viewerUrl,
      session: await buildSessionStatus(deps, art.root, ws.id),
    });
    return true;
  }
  if (rest[0] === 'files') {
    const relPath = rest.slice(1).map(decodeURIComponent).join('/');
    if (!relPath) throw new HttpError(400, 'File path required', 'invalid_path');
    if (method === 'GET') {
      const file = readArtifactFile(art.root, relPath);
      sendJson(res, 200, { path: relPath, content: file.content });
      return true;
    }
    if (method === 'PUT') {
      const body = await readBodyJson(req);
      writeArtifactFile(art.root, relPath, String(body.content ?? ''));
      deps.events.emit(ws.id, 'artifacts', `${art.relPath}/${relPath}`, art.id);
      sendJson(res, 200, { ok: true, path: relPath });
      return true;
    }
  }
  if (rest[0] === 'comments' && rest.length === 1) {
    if (method === 'GET') {
      sendJson(res, 200, {
        threads: readThreads(art.root),
        session: await buildSessionStatus(deps, art.root, ws.id),
      });
      return true;
    }
    if (method === 'POST') {
      const body = await readBodyJson(req);
      const sendToAgent = body.sendToAgent !== false && body.sendToAgent !== 'false' ? !!body.sendToAgent : false;
      const thread = createCommentThread(art, {
        text: String(body.text ?? ''),
        author: body.author === 'agent' ? 'agent' : 'user',
        anchor: body.anchor as Parameters<typeof createCommentThread>[1]['anchor'],
        sendToAgent,
      });
      const wakeResult = sendToAgent
        ? await deps.wake.wake({
            workspaceId: ws.id,
            artifact: art,
            thread,
            text: thread.messages[0]!.text,
            kind: 'comment',
          })
        : null;
      deps.events.emit(ws.id, 'comments', art.relPath, art.id);
      sendJson(res, 201, { thread, wake: wakeResult });
      return true;
    }
  }
  if (rest[0] === 'comments' && rest[1] && method === 'PATCH') {
    const cid = decodeURIComponent(rest[1]);
    const body = await readBodyJson(req);
    const thread = patchCommentThread(art.root, cid, {
      replyText: typeof body.replyText === 'string' ? body.replyText : undefined,
      replyAuthor: body.replyAuthor === 'agent' ? 'agent' : 'user',
      status: body.status === 'open' || body.status === 'resolved' ? (body.status as CommentStatus) : undefined,
      sendToAgent: !!body.sendToAgent,
    });
    if (body.sendToAgent) {
      const lastText = body.replyText ? String(body.replyText) : thread.messages.at(-1)?.text ?? '';
      await deps.wake.wake({ workspaceId: ws.id, artifact: art, thread, text: lastText, kind: 'comment' });
    }
    deps.events.emit(ws.id, 'comments', art.relPath, art.id);
    sendJson(res, 200, { thread });
    return true;
  }
  if (rest[0] === 'ask' && method === 'POST') {
    const body = await readBodyJson(req);
    const text = String(body.text ?? '').trim();
    if (!text) throw new HttpError(422, 'text is required', 'invalid_ask');
    const wakeResult = await deps.wake.wake({ workspaceId: ws.id, artifact: art, text, kind: 'ask' });
    deps.events.emit(ws.id, 'session', art.relPath, art.id);
    sendJson(res, 200, { ok: true, wake: wakeResult });
    return true;
  }
  if (rest[0] === 'start-session' && method === 'POST') {
    const body = await readBodyJson(req);
    const text = String(body.text ?? `Open and assist with artifact ${art.title} (${art.relPath}).`);
    const started = await startNewConversation({
      text,
      title: typeof body.title === 'string' ? body.title : art.title,
      model: typeof body.model === 'string' ? body.model : undefined,
    });
    if (started.started && started.session) {
      writeOwnerSession(art.root, { harness: 'antigravity', session: started.session, workspace: ws.projectDir });
      deps.wake.inbox.adoptUnowned(sessionKeyOf('antigravity', started.session), {
        artifactId: art.id,
        workspaceId: ws.id,
      });
      deps.events.emit(ws.id, 'session', art.relPath, art.id);
    }
    sendJson(res, started.started ? 200 : 503, started);
    return true;
  }
  return false;
}
