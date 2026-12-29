/**
 * MCP JSON-RPC 2.0 endpoint (`POST /mcp`) exposing:
 *   - `Artifact` (list, create, read, files, write, open)
 *   - `ArtifactData` (get, list, set, update, delete for whiteboard/page JSON data)
 *   - `ArtifactComments` (read, create, reply, resolve, reopen, delete)
 *   - `ShowArtifact` (MCP App inline/aux_pane view with `ui://boss-artifacts/view.html`)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactScope, ArtifactSummary, ArtifactType } from '@shared/types';
import {
  createArtifact,
  listArtifactFiles,
  listArtifacts,
  parseArtifactId,
  readArtifactFile,
  resolveArtifact,
  writeArtifactFile,
} from './artifacts-store.ts';
import {
  createCommentThread,
  deleteCommentThread,
  patchCommentThread,
  readThreads,
} from './comments.ts';
import {
  MCP_APP_RESOURCE_URI,
  buildMcpAppResourceMeta,
  buildShowArtifactToolMeta,
  renderMcpAppHtml,
} from './mcp-app.ts';
import type { WorkspaceRegistry } from './workspaces.ts';
import type { WorkspaceEventsHub } from './sse.ts';
import type { WakeRouter } from './wake-router.ts';
import { ensureContainedPath, readJsonSafe, writeJsonAtomic } from './util.ts';

export interface McpContext {
  registry: WorkspaceRegistry;
  events: WorkspaceEventsHub;
  wake: WakeRouter;
  daemonUrl: () => string;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function resolveTarget(ctx: McpContext, args: Record<string, unknown>): { workspaceId: string; projectDir: string; artifact: ArtifactSummary } {
  const wsId = typeof args.workspaceId === 'string' && args.workspaceId
    ? args.workspaceId
    : ctx.registry.list()[0]?.id;
  if (!wsId) throw new Error('No workspace registered in Boss Web');
  const ws = ctx.registry.require(wsId);
  const rawId = typeof args.artifactId === 'string' ? args.artifactId : '';
  const parsed = parseArtifactId(rawId);
  if (parsed) {
    return {
      workspaceId: ws.id,
      projectDir: ws.projectDir,
      artifact: resolveArtifact(ws.projectDir, parsed.scope, parsed.slug, parsed.specName),
    };
  }
  const all = listArtifacts(ws.projectDir);
  const bySlug = all.find((a) => a.slug === rawId || a.id === rawId);
  if (!bySlug) throw new Error(`Artifact not found: ${rawId}`);
  return { workspaceId: ws.id, projectDir: ws.projectDir, artifact: bySlug };
}

function toolResult(data: unknown, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function listTools() {
  return [
    {
      name: 'Artifact',
      description: 'Manage dual-layer Boss Artifacts (project `.agents/artifacts/` and spec `.agents/specs/<spec>/artifacts/`) across page, design, whiteboard, docs, slides.',
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['list', 'create', 'read', 'open', 'write'] },
          workspaceId: { type: 'string' },
          artifactId: { type: 'string' },
          scope: { type: 'string', enum: ['project', 'spec', 'all'] },
          specName: { type: 'string' },
          slug: { type: 'string' },
          type: { type: 'string', enum: ['page', 'design', 'whiteboard', 'docs', 'slides'] },
          title: { type: 'string' },
          path: { type: 'string' },
          content: { type: 'string' },
        },
      },
    },
    {
      name: 'ArtifactData',
      description: 'Read or mutate structured JSON collections inside an artifact `db/` directory (whiteboard/page live data).',
      inputSchema: {
        type: 'object',
        required: ['action', 'artifactId'],
        properties: {
          action: { type: 'string', enum: ['get', 'list', 'set', 'update', 'delete'] },
          workspaceId: { type: 'string' },
          artifactId: { type: 'string' },
          collection: { type: 'string' },
          docId: { type: 'string' },
          data: { type: 'object' },
        },
      },
    },
    {
      name: 'ArtifactComments',
      description: 'Read, create, reply to, resolve, reopen, or delete review comment threads on an artifact.',
      inputSchema: {
        type: 'object',
        required: ['action', 'artifactId'],
        properties: {
          action: { type: 'string', enum: ['read', 'create', 'reply', 'resolve', 'reopen', 'delete'] },
          workspaceId: { type: 'string' },
          artifactId: { type: 'string' },
          commentId: { type: 'string' },
          text: { type: 'string' },
        },
      },
    },
    {
      name: 'ShowArtifact',
      description: 'Show a Boss Artifact viewer inside Antigravity aux_pane/global UI.',
      inputSchema: {
        type: 'object',
        required: ['artifactId'],
        properties: {
          workspaceId: { type: 'string' },
          artifactId: { type: 'string' },
        },
      },
      _meta: buildShowArtifactToolMeta(),
    },
  ];
}

function viewerUrlFor(daemonUrl: string, workspaceId: string, a: ArtifactSummary): string {
  return a.scope === 'spec' && a.specName
    ? `${daemonUrl}/w/${workspaceId}/artifacts/spec/${a.specName}/${a.slug}`
    : `${daemonUrl}/w/${workspaceId}/artifacts/project/${a.slug}`;
}

async function handleToolCall(ctx: McpContext, name: string, args: Record<string, unknown>) {
  const daemonUrl = ctx.daemonUrl();
  if (name === 'Artifact') {
    const action = String(args.action ?? '');
    if (action === 'list') {
      const wsId = typeof args.workspaceId === 'string' ? args.workspaceId : ctx.registry.list()[0]?.id;
      if (!wsId) return toolResult({ artifacts: [] });
      const ws = ctx.registry.require(wsId);
      const artifacts = listArtifacts(ws.projectDir, {
        scope: (args.scope as 'all' | ArtifactScope) ?? 'all',
        spec: typeof args.specName === 'string' ? args.specName : undefined,
        type: typeof args.type === 'string' ? (args.type as ArtifactType) : undefined,
      });
      return toolResult({ workspaceId: ws.id, artifacts });
    }
    if (action === 'create') {
      const wsId = typeof args.workspaceId === 'string' ? args.workspaceId : ctx.registry.list()[0]?.id;
      if (!wsId) throw new Error('No workspace registered');
      const ws = ctx.registry.require(wsId);
      const created = createArtifact(ws.projectDir, {
        scope: args.scope === 'spec' ? 'spec' : 'project',
        specName: typeof args.specName === 'string' ? args.specName : undefined,
        slug: String(args.slug || args.title || 'artifact'),
        type: (args.type as ArtifactType) || 'page',
        title: String(args.title || args.slug || 'Artifact'),
      });
      ctx.events.emit(ws.id, 'artifacts', created.relPath, created.id);
      return toolResult({ artifact: created, viewerUrl: viewerUrlFor(daemonUrl, ws.id, created) });
    }
    const { workspaceId, artifact } = resolveTarget(ctx, args);
    if (action === 'read') {
      if (typeof args.path === 'string' && args.path) {
        return toolResult(readArtifactFile(artifact.root, args.path));
      }
      return toolResult({ artifact, files: listArtifactFiles(artifact.root) });
    }
    if (action === 'write') {
      const relPath = String(args.path ?? '');
      if (!relPath) throw new Error('path is required for Artifact write');
      writeArtifactFile(artifact.root, relPath, String(args.content ?? ''));
      ctx.events.emit(workspaceId, 'artifacts', `${artifact.relPath}/${relPath}`, artifact.id);
      return toolResult({ ok: true, path: relPath });
    }
    if (action === 'open') {
      const viewerUrl = viewerUrlFor(daemonUrl, workspaceId, artifact);
      return toolResult({ artifact, viewerUrl }, { viewerUrl, artifactId: artifact.id });
    }
    throw new Error(`Unsupported Artifact action: ${action}`);
  }

  if (name === 'ArtifactData') {
    const action = String(args.action ?? '');
    const { workspaceId, artifact } = resolveTarget(ctx, args);
    const dbRoot = join(artifact.root, 'db');
    const col = String(args.collection ?? 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
    const colDir = ensureContainedPath(artifact.root, join(dbRoot, col));
    if (action === 'list') {
      if (!existsSync(colDir)) return toolResult({ docs: [] });
      const docs = readdirSync(colDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => ({ id: f.slice(0, -5), data: readJsonSafe(join(colDir, f), {}) }));
      return toolResult({ collection: col, docs });
    }
    const docId = String(args.docId ?? 'meta').replace(/[^a-zA-Z0-9._-]/g, '_');
    const docFile = ensureContainedPath(artifact.root, join(colDir, `${docId}.json`));
    if (action === 'get') {
      return toolResult({ collection: col, docId, data: existsSync(docFile) ? readJsonSafe(docFile, null) : null });
    }
    if (action === 'set') {
      mkdirSync(colDir, { recursive: true });
      writeJsonAtomic(docFile, args.data ?? {});
      ctx.events.emit(workspaceId, 'artifacts', `${artifact.relPath}/db/${col}/${docId}.json`, artifact.id);
      return toolResult({ ok: true, collection: col, docId });
    }
    if (action === 'update') {
      mkdirSync(colDir, { recursive: true });
      const prev = readJsonSafe<Record<string, unknown>>(docFile, {});
      const next = { ...prev, ...(args.data as Record<string, unknown> ?? {}) };
      writeJsonAtomic(docFile, next);
      ctx.events.emit(workspaceId, 'artifacts', `${artifact.relPath}/db/${col}/${docId}.json`, artifact.id);
      return toolResult({ ok: true, data: next });
    }
    if (action === 'delete') {
      rmSync(docFile, { force: true });
      ctx.events.emit(workspaceId, 'artifacts', `${artifact.relPath}/db/${col}/${docId}.json`, artifact.id);
      return toolResult({ ok: true });
    }
    throw new Error(`Unsupported ArtifactData action: ${action}`);
  }

  if (name === 'ArtifactComments') {
    const action = String(args.action ?? '');
    const { workspaceId, artifact } = resolveTarget(ctx, args);
    if (action === 'read') return toolResult({ threads: readThreads(artifact.root) });
    if (action === 'create') {
      const thread = createCommentThread(artifact, { text: String(args.text ?? ''), author: 'agent' });
      ctx.events.emit(workspaceId, 'comments', artifact.relPath, artifact.id);
      return toolResult({ thread });
    }
    const commentId = String(args.commentId ?? '');
    if (!commentId) throw new Error('commentId is required');
    if (action === 'reply') {
      const thread = patchCommentThread(artifact.root, commentId, { replyText: String(args.text ?? ''), replyAuthor: 'agent' });
      ctx.events.emit(workspaceId, 'comments', artifact.relPath, artifact.id);
      return toolResult({ thread });
    }
    if (action === 'resolve' || action === 'reopen') {
      const thread = patchCommentThread(artifact.root, commentId, { status: action === 'resolve' ? 'resolved' : 'open' });
      ctx.events.emit(workspaceId, 'comments', artifact.relPath, artifact.id);
      return toolResult({ thread });
    }
    if (action === 'delete') {
      const deleted = deleteCommentThread(artifact.root, commentId);
      ctx.events.emit(workspaceId, 'comments', artifact.relPath, artifact.id);
      return toolResult({ ok: deleted });
    }
    throw new Error(`Unsupported ArtifactComments action: ${action}`);
  }

  if (name === 'ShowArtifact') {
    const { workspaceId, artifact } = resolveTarget(ctx, args);
    const viewerUrl = viewerUrlFor(daemonUrl, workspaceId, artifact);
    return {
      content: [{ type: 'text', text: `Artifact ready: ${viewerUrl}` }],
      structuredContent: { artifactId: artifact.id, title: artifact.title, type: artifact.type, viewerUrl },
      _meta: buildShowArtifactToolMeta(),
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

export async function handleMcpRequest(ctx: McpContext, req: JsonRpcRequest): Promise<Record<string, unknown> | null> {
  const id = req.id ?? null;
  const method = req.method ?? '';
  if (method.startsWith('notifications/')) return null;

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'boss-artifacts', version: '0.1.0' },
        },
      };
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: listTools() } };
    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: MCP_APP_RESOURCE_URI,
              name: 'Boss Artifacts Viewer',
              mimeType: 'text/html;profile=mcp-app',
              _meta: buildMcpAppResourceMeta(ctx.daemonUrl()),
            },
          ],
        },
      };
    }
    if (method === 'resources/read') {
      const uri = String(req.params?.uri ?? '');
      if (uri !== MCP_APP_RESOURCE_URI) throw new Error(`Unknown resource: ${uri}`);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: MCP_APP_RESOURCE_URI,
              mimeType: 'text/html;profile=mcp-app',
              text: renderMcpAppHtml(ctx.daemonUrl()),
              _meta: buildMcpAppResourceMeta(ctx.daemonUrl()),
            },
          ],
        },
      };
    }
    if (method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const result = await handleToolCall(ctx, name, args);
      return { jsonrpc: '2.0', id, result };
    }
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    };
  }
}
