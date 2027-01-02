/**
 * Creates the loopback-only Boss Web HTTP server wiring:
 *   - Origin validation on mutating requests
 *   - `POST /mcp` JSON-RPC endpoint
 *   - `/api/*` REST & SSE endpoints
 *   - Static SPA fallback serving `web/dist/app/`
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { SessionRef } from '@shared/types';
import { DocBridgeManager } from './doc-bridge.ts';
import { SessionInbox } from './inbox.ts';
import { handleMcpRequest } from './mcp-server.ts';
import { handleApiRequest, type ApiDeps } from './routes-api.ts';
import { WorkspaceEventsHub } from './sse.ts';
import { TypeServerSupervisor } from './type-servers.ts';
import { ensureContainedPath, isLoopbackOrigin, mimeTypeOf, readJsonSafe, writeJsonAtomic } from './util.ts';
import { WakeRouter } from './wake-router.ts';
import { WorkspaceRegistry } from './workspaces.ts';
import type { NudgeOptions } from './antigravity/nudge.ts';

export interface BossWebServerOptions {
  bossRoot: string;
  host?: string;
  port?: number;
  version?: string;
  spaDir?: string;
  log?: (line: string) => void;
  nudgeOpts?: NudgeOptions;
}

export interface BossWebApp {
  server: Server;
  host: string;
  port(): number;
  url(): string;
  registry: WorkspaceRegistry;
  events: WorkspaceEventsHub;
  wake: WakeRouter;
  studio: TypeServerSupervisor;
  docBridge: DocBridgeManager;
  start(): Promise<number>;
  close(): Promise<void>;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createBossWebApp(options: BossWebServerOptions): BossWebApp {
  const host = options.host ?? '127.0.0.1';
  let boundPort = options.port ?? 3055;
  const startedAt = new Date().toISOString();
  const log = options.log ?? (() => undefined);
  const spaDir = options.spaDir ?? join(options.bossRoot, 'web', 'dist', 'app');

  const registry = new WorkspaceRegistry(options.bossRoot);
  let docBridgeRef: DocBridgeManager | null = null;
  const events = new WorkspaceEventsHub((_wid, projectDir, rel) => {
    const norm = rel.replace(/\\/g, '/');
    if (norm.endsWith('.md') && (norm.startsWith('specs/') || norm.startsWith('engineering/'))) {
      docBridgeRef?.syncExternalMarkdownIfChanged(join(projectDir, '.agents', norm));
    }
  });
  const inbox = new SessionInbox(options.bossRoot);
  const wake = new WakeRouter(inbox, log, options.nudgeOpts);
  const daemonUrl = () => `http://${host === '::1' ? '[::1]' : host}:${boundPort}`;
  const studio = new TypeServerSupervisor(options.bossRoot, daemonUrl, log);
  const docBridge = new DocBridgeManager(options.bossRoot, studio, events, log);
  docBridgeRef = docBridge;
  const sessionBindingsPath = join(options.bossRoot, '.local', 'boss-web', 'session-bindings.json');
  const sessionBindings = new Map<string, SessionRef & { workspaceIds: string[] }>();
  const savedBindings = readJsonSafe<Record<string, SessionRef & { workspaceIds: string[] }>>(sessionBindingsPath, {});
  for (const [k, v] of Object.entries(savedBindings)) {
    if (v && typeof v.session === 'string' && Array.isArray(v.workspaceIds)) {
      sessionBindings.set(k, v);
    }
  }
  const persistSessionBindings = () => {
    const obj: Record<string, SessionRef & { workspaceIds: string[] }> = {};
    for (const [k, v] of sessionBindings.entries()) obj[k] = v;
    writeJsonAtomic(sessionBindingsPath, obj);
  };
  const assetCache = new Map<string, { raw: Buffer; gzip?: Buffer; mtimeMs: number }>();

  const readCachedAsset = (filePath: string, compressible: boolean) => {
    const mtimeMs = statSync(filePath).mtimeMs;
    const hit = assetCache.get(filePath);
    if (hit && hit.mtimeMs === mtimeMs) return hit;
    const raw = readFileSync(filePath);
    const entry = {
      raw,
      gzip: compressible && raw.length >= 1024 ? gzipSync(raw, { level: 6 }) : undefined,
      mtimeMs,
    };
    assetCache.set(filePath, entry);
    return entry;
  };

  const deps: ApiDeps = {
    bossRoot: options.bossRoot,
    version: options.version ?? '0.1.0',
    startedAt,
    host,
    port: () => boundPort,
    daemonUrl,
    registry,
    events,
    studio,
    docBridge,
    wake,
    sessionBindings,
    persistSessionBindings,
  };

  const server = createServer(async (req, res) => {
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, daemonUrl());
    const method = req.method ?? 'GET';

    // Strict loopback Origin check on mutating requests
    if (MUTATING.has(method)) {
      const origin = req.headers.origin;
      if (origin && !isLoopbackOrigin(origin, boundPort)) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Cross-origin mutation rejected', code: 'forbidden_origin' }));
        return;
      }
    }

    // MCP endpoint
    if (url.pathname === '/mcp' && method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      } catch {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        return;
      }
      const reply = await handleMcpRequest({ registry, events, wake, daemonUrl }, parsed);
      if (reply === null) {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`${JSON.stringify(reply)}\n`);
      return;
    }

    // REST & SSE API
    if (url.pathname.startsWith('/api/')) {
      const handled = await handleApiRequest(deps, req, res, url);
      if (handled) return;
    }

    // Static SPA serving
    if (existsSync(spaDir)) {
      try {
        const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
        const candidate = ensureContainedPath(spaDir, join(spaDir, rel));
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          const isHtml = candidate.endsWith('.html') || candidate.endsWith('.htm');
          const isHashedAsset = url.pathname.startsWith('/assets/');
          const compressible = /\.(?:js|mjs|css|html|svg|json)$/i.test(candidate);
          const cacheControl = isHtml
            ? 'no-store'
            : isHashedAsset
              ? 'public, max-age=31536000, immutable'
              : 'no-cache';
          const entry = readCachedAsset(candidate, compressible);
          const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
          if (entry.gzip && /\bgzip\b/i.test(acceptEncoding)) {
            res.writeHead(200, {
              'content-type': mimeTypeOf(candidate),
              'content-encoding': 'gzip',
              'cache-control': cacheControl,
              vary: 'Accept-Encoding',
            });
            res.end(entry.gzip);
          } else {
            res.writeHead(200, { 'content-type': mimeTypeOf(candidate), 'cache-control': cacheControl });
            res.end(entry.raw);
          }
          return;
        }
      } catch {
        /* fall through to SPA index */
      }
      const indexFile = join(spaDir, 'index.html');
      if (existsSync(indexFile)) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(readFileSync(indexFile));
        return;
      }
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><html><body><h1>Boss Web Daemon Running</h1><p>Frontend bundle not built yet.</p></body></html>');
  });

  return {
    server,
    host,
    port: () => boundPort,
    url: daemonUrl,
    registry,
    events,
    wake,
    studio,
    docBridge,
    start(): Promise<number> {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(boundPort, host, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          if (addr && typeof addr === 'object') boundPort = addr.port;
          log(`boss-web listening on ${daemonUrl()}`);
          resolve(boundPort);
        });
      });
    },
    async close(): Promise<void> {
      studio.shutdown();
      events.shutdown();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
