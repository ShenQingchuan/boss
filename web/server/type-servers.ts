/**
 * TypeServer & FrameHost supervisor per oa-pruning-blueprint.md §3.2.
 * Spawns:
 *   - `studio/dist/server/cli.mjs serve --type <t>` for design | whiteboard | docs | slides
 *   - `studio/dist/frame-host/frame-host.mjs` for page
 * Authenticates `/__open-artifacts/*` with Bearer secret and performs periodic health probes.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactSummary, ArtifactType } from '@shared/types';

const READY_TIMEOUT_MS = 15_000;
const HEALTH_INTERVAL_MS = 30_000;
const HEALTH_MISSES = 3;
const MAX_RESTARTS = 5;

interface ManagedServer {
  key: string;
  kind: 'type-server' | 'frame-host';
  type: ArtifactType;
  child: ChildProcess;
  url: string;
  secret: string;
  typeToken: string;
  misses: number;
  restarts: number;
  stopping: boolean;
}

export interface StudioArtifactEntry {
  workspaceId: string;
  artifact: ArtifactSummary;
  viewerUrl: string;
}

export interface OpenedArtifactPage {
  url: string;
  pageUrl?: string;
  serverKind: 'type-server' | 'frame-host' | 'static-fallback';
}

/**
 * Maps any Boss artifact root path to a deterministic ID matching studio's
 * `/^[A-Za-z0-9_-]{1,64}$/` contract (no colons).
 */
export function studioArtifactId(root: string): string {
  return `art_${createHash('sha256').update(root, 'utf8').digest('hex').slice(0, 16)}`;
}

export class TypeServerSupervisor {
  private readonly servers = new Map<string, ManagedServer>();
  private readonly pending = new Map<string, Promise<ManagedServer>>();
  private readonly artifactMap = new Map<string, StudioArtifactEntry>();
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private readonly nodeBin: string;

  private readonly bossRoot: string;
  private readonly daemonUrl: () => string;
  private readonly log: (line: string) => void;

  constructor(
    bossRoot: string,
    daemonUrl: () => string,
    log: (line: string) => void = () => undefined,
  ) {
    this.bossRoot = bossRoot;
    this.daemonUrl = daemonUrl;
    this.log = log;
    this.nodeBin = process.execPath;
  }

  private cliPath(): string {
    return join(this.bossRoot, 'studio', 'dist', 'server', 'cli.mjs');
  }

  private frameHostPath(): string {
    return join(this.bossRoot, 'studio', 'dist', 'frame-host', 'frame-host.mjs');
  }

  private typeDir(type: ArtifactType): string {
    return join(this.bossRoot, 'studio', 'artifact-types', type);
  }

  isStudioReady(): boolean {
    return existsSync(this.cliPath()) || existsSync(this.frameHostPath());
  }

  startHealthLoop(): void {
    if (this.healthTimer) return;
    this.healthTimer = setInterval(() => {
      void this.checkAllHealth();
    }, HEALTH_INTERVAL_MS);
    this.healthTimer.unref?.();
  }

  private async checkAllHealth(): Promise<void> {
    for (const [key, srv] of this.servers.entries()) {
      if (srv.stopping) continue;
      try {
        const res = await fetch(`${srv.url}/__open-artifacts/health`, {
          headers: { authorization: `Bearer ${srv.secret}` },
          signal: AbortSignal.timeout(4_000),
        });
        if (res.ok) {
          srv.misses = 0;
          continue;
        }
      } catch {
        /* miss */
      }
      srv.misses += 1;
      if (srv.misses >= HEALTH_MISSES) {
        this.log(`studio server ${key} missed ${srv.misses} health probes; restarting`);
        this.stopOne(key);
      }
    }
  }

  private async spawnServer(type: ArtifactType, restarts = 0): Promise<ManagedServer> {
    const isPage = type === 'page';
    const script = isPage ? this.frameHostPath() : this.cliPath();
    const args = isPage ? [] : ['serve', '--type', type];
    const kind: ManagedServer['kind'] = isPage ? 'frame-host' : 'type-server';
    const secret = randomBytes(24).toString('hex');
    const typeToken = randomBytes(16).toString('hex');
    const stateDir = join(this.bossRoot, '.local', 'boss-web', 'studio', type);
    mkdirSync(stateDir, { recursive: true });

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      OPEN_ARTIFACTS_PROTOCOL: '1',
      OPEN_ARTIFACTS_TYPE: type,
      OPEN_ARTIFACTS_TYPE_DIR: this.typeDir(type),
      OPEN_ARTIFACTS_PORT: '0',
      OPEN_ARTIFACTS_SECRET: secret,
      OPEN_ARTIFACTS_DAEMON_URL: this.daemonUrl(),
      OPEN_ARTIFACTS_DAEMON_PID: String(process.pid),
      OPEN_ARTIFACTS_TYPE_TOKEN: typeToken,
      OPEN_ARTIFACTS_STATE_DIR: stateDir,
      OPEN_ARTIFACTS_TYPE_SCOPE: 'builtin',
      OPEN_ARTIFACTS_TYPE_RESTRICTED: '0',
    };

    const child = spawn(this.nodeBin, [script, ...args], {
      cwd: existsSync(this.typeDir(type)) ? this.typeDir(type) : this.bossRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const url = await new Promise<string>((resolve, reject) => {
      let buf = '';
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          try {
            child.kill('SIGTERM');
          } catch {
            /* ignore */
          }
          reject(new Error(`studio server ${type} ready timeout after ${READY_TIMEOUT_MS}ms`));
        }
      }, READY_TIMEOUT_MS);

      const finish = (err?: Error, foundUrl?: string) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(foundUrl!);
      };

      child.stdout?.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const parsed = JSON.parse(trimmed) as { openArtifacts?: string; url?: string };
            if (parsed.openArtifacts === 'ready' && typeof parsed.url === 'string') {
              finish(undefined, parsed.url.replace(/\/+$/, ''));
              return;
            }
          } catch {
            continue;
          }
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        const msg = chunk.toString('utf8').trim();
        if (msg) this.log(`[studio:${type}] ${msg.slice(0, 300)}`);
      });

      child.once('exit', (code) => {
        this.servers.delete(type);
        finish(new Error(`studio server ${type} exited early (code=${code})`));
      });

      child.once('error', (err) => finish(err));
    });

    const managed: ManagedServer = {
      key: type,
      kind,
      type,
      child,
      url,
      secret,
      typeToken,
      misses: 0,
      restarts,
      stopping: false,
    };
    this.servers.set(type, managed);
    this.startHealthLoop();
    this.log(`studio server ${type} ready at ${url}`);
    return managed;
  }

  private async ensureServer(type: ArtifactType): Promise<ManagedServer | null> {
    const script = type === 'page' ? this.frameHostPath() : this.cliPath();
    if (!existsSync(script)) return null;
    const existing = this.servers.get(type);
    if (existing && !existing.stopping) return existing;
    const inflight = this.pending.get(type);
    if (inflight) return inflight;
    const restarts = existing?.restarts ?? 0;
    if (restarts >= MAX_RESTARTS) return null;
    const promise = this.spawnServer(type, restarts).finally(() => {
      this.pending.delete(type);
    });
    this.pending.set(type, promise);
    try {
      return await promise;
    } catch (err) {
      this.log(`failed to start studio server ${type}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  lookupArtifact(studioId: string): StudioArtifactEntry | undefined {
    return this.artifactMap.get(studioId);
  }

  isValidTypeToken(authHeader: string | undefined): boolean {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
    const provided = Buffer.from(authHeader.slice(7).trim(), 'utf8');
    if (provided.length === 0) return false;
    for (const srv of this.servers.values()) {
      const expected = Buffer.from(srv.typeToken, 'utf8');
      if (provided.length === expected.length && timingSafeEqual(provided, expected)) {
        return true;
      }
    }
    return false;
  }

  async openArtifact(
    artifact: ArtifactSummary,
    options: { viewerUrl: string; shellOrigin: string; lang?: string; workspaceId?: string },
  ): Promise<OpenedArtifactPage> {
    if (artifact.type === 'page') {
      const manifestPath = join(artifact.root, '.artifact.json');
      try {
        if (existsSync(manifestPath)) {
          const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
          if (!Object.prototype.hasOwnProperty.call(manifest, 'capabilities')) {
            manifest.capabilities = { db: true };
            writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
          }
        }
      } catch {
        /* ignore malformed manifest */
      }
    }
    const sid = studioArtifactId(artifact.root);
    if (options.workspaceId) {
      this.artifactMap.set(sid, {
        workspaceId: options.workspaceId,
        artifact,
        viewerUrl: options.viewerUrl,
      });
    }
    const srv = await this.ensureServer(artifact.type);
    if (!srv) {
      const base = this.daemonUrl();
      return {
        url: `${base}/api/artifacts/raw/${encodeURIComponent(artifact.id)}/index.html`,
        serverKind: 'static-fallback',
      };
    }
    try {
      const res = await fetch(`${srv.url}/__open-artifacts/open`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${srv.secret}`,
        },
        body: JSON.stringify({
          id: studioArtifactId(artifact.root),
          root: artifact.root,
          title: artifact.title,
          lang: options.lang ?? 'zh-CN',
          shell: options.shellOrigin,
          viewer: options.viewerUrl,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { url: string; page_url?: string };
      return {
        url: data.url,
        pageUrl: data.page_url,
        serverKind: srv.kind,
      };
    } catch (err) {
      this.log(`open failed on studio ${artifact.type}: ${err instanceof Error ? err.message : String(err)}`);
      return {
        url: `${options.shellOrigin}/api/artifacts/raw/${encodeURIComponent(artifact.id)}/index.html`,
        serverKind: 'static-fallback',
      };
    }
  }

  async callAction(type: ArtifactType, name: string, body: Record<string, unknown>): Promise<unknown> {
    const srv = await this.ensureServer(type);
    if (!srv) return { ok: false, error: 'studio_unavailable' };
    const safeBody =
      typeof body.id === 'string' && !/^[A-Za-z0-9_-]{1,64}$/.test(body.id)
        ? { ...body, id: studioArtifactId(typeof body.root === 'string' ? body.root : body.id) }
        : body;
    const res = await fetch(`${srv.url}/__open-artifacts/actions/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${srv.secret}`,
      },
      body: JSON.stringify(safeBody),
      signal: AbortSignal.timeout(10_000),
    });
    return await res.json();
  }

  private stopOne(key: string): void {
    const srv = this.servers.get(key);
    if (!srv) return;
    srv.stopping = true;
    this.servers.delete(key);
    try {
      srv.child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }

  shutdown(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    for (const key of [...this.servers.keys()]) {
      this.stopOne(key);
    }
  }
}
