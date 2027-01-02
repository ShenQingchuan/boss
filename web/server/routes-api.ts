/**
 * HTTP API route dispatcher implementing boss-integration-contract.md §2.4
 * plus Antigravity session/hook/ask endpoints.
 */
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  DaemonHookRequest,
  HealthResponse,
  KanbanMode,
  SpecFrontmatter,
  WorkspaceSummary,
} from '@shared/types';
import {
  listArtifacts,
  parseArtifactId,
  readArtifactFile,
  resolveArtifact,
} from './artifacts-store.ts';
import { findThreadById, patchCommentThread } from './comments.ts';
import {
  getEngineeringUnit,
  listEngineeringUnits,
  resolveEngineeringDocPath,
  updateEngineeringDoc,
} from './engineering.ts';
import { browseLocalDirectory } from './fs-browse.ts';
import {
  archiveKanbanCard,
  createKanbanCard,
  deleteKanbanCard,
  getKanbanHistory,
  getKanbanState,
  initKanban,
  updateBoardConfig,
  updateKanbanCard,
} from './kanban.ts';
import { getSpecDetail, listSpecs, resolveSpecDocPath, resolveSpecStaticFile, updateSpec } from './specs.ts';
import { isNudgeReady } from './antigravity/nudge.ts';
import { listAvailableModels } from './antigravity/starter.ts';
import { listGitWorktrees } from './git-worktrees.ts';
import { sessionKeyOf } from './inbox.ts';
import { HttpError, isLoopbackOrigin } from './util.ts';
import { readBodyJson, sendFile, sendJson, type ApiDeps } from './http-helpers.ts';
import { handleWorkspaceArtifactsRoute } from './routes-artifacts.ts';
import { handleStudioTypeApiRoute } from './routes-studio-type.ts';
import type { WorkspaceRegistry } from './workspaces.ts';

export type { ApiDeps };

function workspaceSummary(
  rec: ReturnType<WorkspaceRegistry['list']>[number],
): WorkspaceSummary {
  if (!existsSync(rec.projectDir)) {
    return {
      ...rec,
      exists: false,
      specCount: 0,
      artifactCount: 0,
      kanbanCardCount: 0,
      kanbanInitialized: false,
    };
  }
  const eng = listEngineeringUnits(rec.projectDir);
  const kanban = getKanbanState(rec.projectDir, eng);
  const artifacts = listArtifacts(rec.projectDir);
  const specs = listSpecs(rec.projectDir, artifacts, kanban.cards, eng);
  const worktrees = listGitWorktrees(rec.projectDir);
  const currentWt = worktrees.find((wt) => wt.id === rec.id);
  return {
    ...rec,
    exists: true,
    specCount: specs.length,
    artifactCount: artifacts.length,
    kanbanCardCount: kanban.cards.length,
    kanbanInitialized: kanban.initialized,
    ...(currentWt ? { gitBranch: currentWt.branch } : {}),
    ...(worktrees.length > 0 ? { worktreeCount: worktrees.length, worktrees } : {}),
  };
}

export async function handleApiRequest(
  deps: ApiDeps,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const method = req.method ?? 'GET';
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return false;

  try {
    if (await handleStudioTypeApiRoute(deps, req, res, url)) {
      return true;
    }

    if (method === 'GET' && pathname === '/api/health') {
      const payload: HealthResponse = {
        ok: true,
        service: 'boss-web',
        version: deps.version,
        pid: process.pid,
        port: deps.port(),
        host: deps.host,
        startedAt: deps.startedAt,
        workspaceCount: deps.registry.list().length,
        studioReady: deps.studio.isStudioReady(),
      };
      sendJson(res, 200, payload);
      return true;
    }

    if (method === 'GET' && pathname === '/api/antigravity/models') {
      const models = await listAvailableModels();
      sendJson(res, 200, { models, nudgeReady: isNudgeReady() });
      return true;
    }

    if (method === 'GET' && pathname === '/api/fs/browse') {
      const origin = req.headers.origin;
      if (origin && !isLoopbackOrigin(origin, deps.port())) {
        throw new HttpError(403, 'Cross-origin browse rejected', 'forbidden_origin');
      }
      const result = browseLocalDirectory({
        path: url.searchParams.get('path'),
        showHidden: url.searchParams.get('showHidden') === '1',
        query: url.searchParams.get('query'),
      });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'GET' && pathname.startsWith('/api/artifacts/raw/')) {
      const tail = pathname.slice('/api/artifacts/raw/'.length).split('/');
      const rawId = decodeURIComponent(tail[0] ?? '');
      const fileRel = tail.slice(1).map(decodeURIComponent).join('/') || 'index.html';
      const parsed = parseArtifactId(rawId);
      if (!parsed) throw new HttpError(400, 'Invalid artifact id', 'invalid_id');
      for (const ws of deps.registry.listAllAccessible()) {
        try {
          const art = resolveArtifact(ws.projectDir, parsed.scope, parsed.slug, parsed.specName);
          const { path } = readArtifactFile(art.root, fileRel);
          sendFile(res, path);
          return true;
        } catch {
          continue;
        }
      }
      throw new HttpError(404, 'Artifact file not found', 'file_not_found');
    }

    if (method === 'GET' && pathname === '/api/workspaces') {
      sendJson(res, 200, { workspaces: deps.registry.list().map(workspaceSummary) });
      return true;
    }
    if (method === 'POST' && pathname === '/api/workspaces/register') {
      const body = await readBodyJson(req);
      const ws = deps.registry.register(
        String(body.projectDir ?? ''),
        typeof body.name === 'string' ? body.name : undefined,
      );
      sendJson(res, 200, { workspace: workspaceSummary(ws) });
      return true;
    }

    if (method === 'POST' && pathname === '/api/agent/sessions/bind') {
      const body = await readBodyJson(req);
      const session = String(body.conversationId ?? body.session ?? '').trim();
      const paths = [
        ...(Array.isArray(body.workspacePaths) ? body.workspacePaths.filter((p): p is string => typeof p === 'string') : []),
        ...(typeof body.cwd === 'string' && body.cwd ? [body.cwd] : []),
      ];
      const workspaceIds: string[] = [];
      for (const p of paths) {
        for (const ws of deps.registry.findMatchingPaths(p)) {
          if (!workspaceIds.includes(ws.id)) workspaceIds.push(ws.id);
        }
      }
      if (session) {
        deps.sessionBindings.set(session, {
          harness: 'antigravity',
          session,
          workspace: paths[0],
          workspaceIds,
        });
        deps.persistSessionBindings?.();
        const key = sessionKeyOf('antigravity', session);
        for (const wid of workspaceIds) {
          deps.wake.inbox.adoptUnowned(key, { workspaceId: wid });
          deps.events.emit(wid, 'session');
        }
      }
      sendJson(res, 200, { ok: true, workspaceIds });
      return true;
    }

    if (method === 'GET' && pathname === '/api/agent/comments/pending') {
      const session = url.searchParams.get('conversationId') || url.searchParams.get('session') || '';
      const drain = url.searchParams.get('drain') === '1';
      const key = sessionKeyOf('antigravity', session);
      const items = drain ? deps.wake.inbox.drain(key) : deps.wake.inbox.peek(key);
      sendJson(res, 200, { items, messages: items.map((i) => i.text) });
      return true;
    }

    const replyMatch = /^\/api\/agent\/comments\/([^/]+)\/reply$/.exec(pathname);
    if (method === 'POST' && replyMatch) {
      const cid = decodeURIComponent(replyMatch[1]!);
      const body = await readBodyJson(req);
      for (const ws of deps.registry.listAllAccessible()) {
        const found = findThreadById(listArtifacts(ws.projectDir), cid);
        if (found) {
          const thread = patchCommentThread(found.artifact.root, cid, {
            replyText: String(body.text ?? ''),
            replyAuthor: 'agent',
            status: body.resolve ? 'resolved' : undefined,
          });
          deps.events.emit(ws.id, 'comments', found.artifact.relPath, found.artifact.id);
          sendJson(res, 200, { thread });
          return true;
        }
      }
      throw new HttpError(404, `Comment thread not found: ${cid}`, 'comment_not_found');
    }

    if (method === 'POST' && pathname === '/api/hook') {
      const body = (await readBodyJson(req)) as unknown as DaemonHookRequest;
      const session = body.session?.trim() || null;
      const key = sessionKeyOf('antigravity', session);
      const workspaceIds: string[] = [];
      const candidates = [
        ...(body.workspacePaths ?? []),
        ...(body.workspace ? [body.workspace] : []),
        ...(body.cwd ? [body.cwd] : []),
      ];
      for (const p of candidates) {
        for (const ws of deps.registry.findMatchingPaths(p)) {
          if (!workspaceIds.includes(ws.id)) workspaceIds.push(ws.id);
        }
      }
      const workspaceId = workspaceIds[0];
      if (session) {
        deps.sessionBindings.set(session, {
          harness: 'antigravity',
          session,
          workspace: candidates[0],
          workspaceIds,
        });
        deps.persistSessionBindings?.();
        for (const wid of workspaceIds) {
          deps.wake.inbox.adoptUnowned(key, { workspaceId: wid });
          deps.events.emit(wid, 'session');
        }
      }
      if (body.event === 'Stop' && body.reply) {
        deps.wake.recordReply(key, body.reply);
        for (const wid of workspaceIds) deps.events.emit(wid, 'session');
      }
      const items = body.take === false ? deps.wake.inbox.peek(key) : deps.wake.inbox.drain(key);
      sendJson(res, 200, { ok: true, messages: items.map((i) => i.text), workspaceId });
      return true;
    }

    const wsMatch = /^\/api\/workspaces\/([^/]+)(\/.*)?$/.exec(pathname);
    if (!wsMatch) throw new HttpError(404, `Unknown API endpoint: ${pathname}`, 'not_found');
    const wid = decodeURIComponent(wsMatch[1]!);
    const sub = wsMatch[2] || '';

    if (method === 'DELETE' && !sub) {
      const ok = deps.registry.unregister(wid);
      sendJson(res, ok ? 200 : 404, { ok });
      return true;
    }
    const ws = deps.registry.require(wid);

    if (method === 'GET' && sub === '/worktrees') {
      const resolved = deps.registry.resolveWithParent(wid);
      const fresh = url.searchParams.get('fresh') === '1';
      const worktrees = listGitWorktrees(ws.projectDir, { fresh });
      sendJson(res, 200, {
        workspaceId: ws.id,
        parentWorkspaceId: resolved?.parent.id ?? ws.id,
        projectName: resolved?.parent.name ?? ws.name,
        worktrees,
      });
      return true;
    }

    if (method === 'GET' && sub === '/events') {
      deps.events.subscribe(ws.id, ws.projectDir, res);
      return true;
    }

    if (sub === '/specs' && method === 'GET') {
      const eng = listEngineeringUnits(ws.projectDir);
      const kanban = getKanbanState(ws.projectDir, eng);
      const artifacts = listArtifacts(ws.projectDir);
      sendJson(res, 200, { specs: listSpecs(ws.projectDir, artifacts, kanban.cards, eng) });
      return true;
    }
    const specFileMatch = /^\/specs\/([^/]+)\/files\/(.+)$/.exec(sub);
    if (specFileMatch && method === 'GET') {
      const filePath = resolveSpecStaticFile(
        ws.projectDir,
        decodeURIComponent(specFileMatch[1]!),
        decodeURIComponent(specFileMatch[2]!),
      );
      sendFile(res, filePath);
      return true;
    }
    const specOpenMatch = /^\/specs\/([^/]+)\/open$/.exec(sub);
    if (specOpenMatch && method === 'POST') {
      const specName = decodeURIComponent(specOpenMatch[1]!);
      const body = await readBodyJson(req);
      const docRel = typeof body.doc === 'string' && body.doc.trim() ? body.doc.trim() : 'README.md';
      const eng = listEngineeringUnits(ws.projectDir);
      const kanban = getKanbanState(ws.projectDir, eng);
      const artifacts = listArtifacts(ws.projectDir);
      const detail = getSpecDetail(ws.projectDir, specName, artifacts, kanban.cards, eng, docRel);
      const resolved = resolveSpecDocPath(ws.projectDir, specName, detail.activeDoc);
      const lang = typeof body.lang === 'string' ? body.lang : 'zh-CN';
      const opened = await deps.docBridge.openMarkdownDoc({
        ws,
        kind: 'spec',
        entityName: specName,
        relPath: resolved.relPath,
        absPath: resolved.absPath,
        title: detail.activeDocTitle,
        viewerUrl: `${deps.daemonUrl()}/w/${encodeURIComponent(ws.id)}/specs/${encodeURIComponent(specName)}`,
        shellOrigin: deps.daemonUrl(),
        lang,
      });
      sendJson(res, 200, { ...opened, title: detail.activeDocTitle });
      return true;
    }
    const specMatch = /^\/specs\/([^/]+)$/.exec(sub);
    if (specMatch) {
      const specName = decodeURIComponent(specMatch[1]!);
      if (method === 'GET') {
        const docRel = url.searchParams.get('doc') || 'README.md';
        const eng = listEngineeringUnits(ws.projectDir);
        const kanban = getKanbanState(ws.projectDir, eng);
        const artifacts = listArtifacts(ws.projectDir);
        sendJson(res, 200, { spec: getSpecDetail(ws.projectDir, specName, artifacts, kanban.cards, eng, docRel) });
        return true;
      }
      if (method === 'PUT') {
        const body = await readBodyJson(req);
        const docRel = typeof body.doc === 'string' && body.doc.trim() ? body.doc.trim() : 'README.md';
        const updated = updateSpec(ws.projectDir, specName, {
          doc: docRel,
          frontmatter: body.frontmatter as Partial<SpecFrontmatter> | undefined,
          markdown: typeof body.markdown === 'string' ? body.markdown : undefined,
        });
        deps.docBridge.syncExternalMarkdownIfChanged(updated.absPath);
        deps.events.emit(ws.id, 'specs', updated.relPath, specName);
        const eng = listEngineeringUnits(ws.projectDir);
        const kanban = getKanbanState(ws.projectDir, eng);
        const artifacts = listArtifacts(ws.projectDir);
        sendJson(res, 200, { spec: getSpecDetail(ws.projectDir, specName, artifacts, kanban.cards, eng, updated.docRel) });
        return true;
      }
    }

    if (sub === '/engineering' && method === 'GET') {
      sendJson(res, 200, { units: listEngineeringUnits(ws.projectDir) });
      return true;
    }
    const engOpenMatch = /^\/engineering\/([^/]+)\/open$/.exec(sub);
    if (engOpenMatch && method === 'POST') {
      const unit = decodeURIComponent(engOpenMatch[1]!);
      const body = await readBodyJson(req);
      const docRel = typeof body.doc === 'string' && body.doc.trim() ? body.doc.trim() : undefined;
      const detail = getEngineeringUnit(ws.projectDir, unit, docRel);
      const resolved = resolveEngineeringDocPath(ws.projectDir, unit, detail.activeDoc);
      const lang = typeof body.lang === 'string' ? body.lang : 'zh-CN';
      const opened = await deps.docBridge.openMarkdownDoc({
        ws,
        kind: 'engineering',
        entityName: unit,
        relPath: resolved.relPath,
        absPath: resolved.absPath,
        title: detail.activeDocTitle,
        viewerUrl: `${deps.daemonUrl()}/w/${encodeURIComponent(ws.id)}/engineering/${encodeURIComponent(unit)}`,
        shellOrigin: deps.daemonUrl(),
        lang,
      });
      sendJson(res, 200, { ...opened, title: detail.activeDocTitle });
      return true;
    }
    const engMatch = /^\/engineering\/([^/]+)$/.exec(sub);
    if (engMatch) {
      const unit = decodeURIComponent(engMatch[1]!);
      if (method === 'GET') {
        const docRel = url.searchParams.get('doc') || undefined;
        sendJson(res, 200, getEngineeringUnit(ws.projectDir, unit, docRel));
        return true;
      }
      if (method === 'PUT') {
        const body = await readBodyJson(req);
        if (typeof body.markdown !== 'string') {
          throw new HttpError(400, 'markdown string is required', 'invalid_body');
        }
        const docRel = typeof body.doc === 'string' && body.doc.trim() ? body.doc.trim() : undefined;
        const updated = updateEngineeringDoc(ws.projectDir, unit, { doc: docRel, markdown: body.markdown });
        deps.docBridge.syncExternalMarkdownIfChanged(updated.absPath);
        deps.events.emit(ws.id, 'engineering', updated.relPath, unit);
        sendJson(res, 200, updated.detail);
        return true;
      }
    }

    if (sub === '/kanban' && method === 'GET') {
      sendJson(res, 200, getKanbanState(ws.projectDir, listEngineeringUnits(ws.projectDir)));
      return true;
    }
    if (sub === '/kanban/init' && method === 'POST') {
      const body = await readBodyJson(req);
      const board = initKanban(ws.projectDir, {
        projectName: typeof body.projectName === 'string' ? body.projectName : undefined,
        mode: body.mode === 'parallel' ? 'parallel' : 'serial',
        wipLimit: typeof body.wipLimit === 'number' ? body.wipLimit : undefined,
      });
      deps.events.emit(ws.id, 'kanban', '.agents/kanban/board.json');
      sendJson(res, 200, { board, state: getKanbanState(ws.projectDir, listEngineeringUnits(ws.projectDir)) });
      return true;
    }
    if (sub === '/kanban/board' && method === 'PUT') {
      const body = await readBodyJson(req);
      const board = updateBoardConfig(ws.projectDir, {
        projectName: typeof body.projectName === 'string' ? body.projectName : undefined,
        mode: body.mode === 'parallel' || body.mode === 'serial' ? (body.mode as KanbanMode) : undefined,
        wipLimit: typeof body.wipLimit === 'number' ? body.wipLimit : undefined,
      });
      deps.events.emit(ws.id, 'kanban', '.agents/kanban/board.json');
      sendJson(res, 200, { board });
      return true;
    }
    if (sub === '/kanban/history' && method === 'GET') {
      sendJson(res, 200, getKanbanHistory(ws.projectDir));
      return true;
    }
    if (sub === '/kanban/cards' && method === 'POST') {
      const body = await readBodyJson(req);
      const card = createKanbanCard(
        ws.projectDir,
        body as unknown as Parameters<typeof createKanbanCard>[1],
        listEngineeringUnits(ws.projectDir),
      );
      deps.events.emit(ws.id, 'kanban', card.path, card.id);
      sendJson(res, 201, { card });
      return true;
    }
    const archiveMatch = /^\/kanban\/cards\/([^/]+)\/archive$/.exec(sub);
    if (archiveMatch && method === 'POST') {
      const body = await readBodyJson(req);
      const result = archiveKanbanCard(ws.projectDir, decodeURIComponent(archiveMatch[1]!), {
        result: typeof body.result === 'string' ? body.result : undefined,
        changedFiles: Array.isArray(body.changedFiles) ? body.changedFiles.filter((f): f is string => typeof f === 'string') : undefined,
      });
      deps.events.emit(ws.id, 'kanban', '.agents/kanban/history.md', result.archivedId);
      sendJson(res, 200, result);
      return true;
    }
    const cardMatch = /^\/kanban\/cards\/([^/]+)$/.exec(sub);
    if (cardMatch) {
      const cardId = decodeURIComponent(cardMatch[1]!);
      if (method === 'PATCH') {
        const body = await readBodyJson(req);
        const card = updateKanbanCard(
          ws.projectDir,
          cardId,
          body as Parameters<typeof updateKanbanCard>[2],
          listEngineeringUnits(ws.projectDir),
        );
        deps.events.emit(ws.id, 'kanban', card.path, card.id);
        sendJson(res, 200, { card });
        return true;
      }
      if (method === 'DELETE') {
        const ok = deleteKanbanCard(ws.projectDir, cardId);
        deps.events.emit(ws.id, 'kanban', `.agents/kanban/cards/${cardId}.md`, cardId);
        sendJson(res, ok ? 200 : 404, { ok });
        return true;
      }
    }

    if (await handleWorkspaceArtifactsRoute(deps, ws, sub, method, req, res, url)) {
      return true;
    }

    throw new HttpError(404, `Unknown workspace endpoint: ${pathname}`, 'not_found');
  } catch (err) {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: err.message, code: err.code, details: err.details });
      return true;
    }
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err), code: 'internal_error' });
    return true;
  }
}
