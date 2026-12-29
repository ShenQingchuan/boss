/**
 * CLI bridge bundled to `web/dist/boss-artifacts.mjs` for Antigravity plugin:
 *   - `mcp --harness antigravity`: stdio JSON-RPC bridge to Boss Web `/mcp` (auto-starts daemon if offline)
 *   - `hook <SessionStart|PreInvocation|Stop> --harness antigravity`: strictly fail-open `{}` hook CLI
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  extractHookReply,
  extractHookSession,
  extractHookWorkspace,
  extractHookWorkspacePaths,
  formatAntigravityHookAnswer,
  mapAntigravityEvent,
} from '../server/antigravity/hooks.ts';

const DEFAULT_PORT = 3055;

function bossRootOf(): string {
  return resolve(process.env.BOSS_ROOT || join(homedir(), '.boss'));
}

function resolveDaemonPort(bossRoot: string): number {
  const envPort = Number(process.env.BOSS_WEB_PORT || '');
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) return envPort;
  const runtimePath = join(bossRoot, '.local', 'web-service-runtime.json');
  try {
    if (existsSync(runtimePath)) {
      const data = JSON.parse(readFileSync(runtimePath, 'utf8')) as { port?: number };
      if (data.port && Number.isInteger(data.port) && data.port > 0 && data.port <= 65535) {
        return data.port;
      }
    }
  } catch {
    /* ignore */
  }
  const cfgPath = join(bossRoot, '.local', 'web-service.json');
  try {
    if (existsSync(cfgPath)) {
      const data = JSON.parse(readFileSync(cfgPath, 'utf8')) as { port?: number };
      if (data.port && Number.isInteger(data.port) && data.port > 0 && data.port <= 65535) {
        return data.port;
      }
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_PORT;
}

function daemonUrlOf(bossRoot: string): string {
  return `http://127.0.0.1:${resolveDaemonPort(bossRoot)}`;
}

async function isHealthy(baseUrl: string, timeoutMs = 800): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDaemon(bossRoot: string): Promise<string | null> {
  const baseUrl = daemonUrlOf(bossRoot);
  if (await isHealthy(baseUrl)) return baseUrl;
  const serverScript = join(bossRoot, 'web', 'dist', 'server.mjs');
  if (!existsSync(serverScript)) return null;
  const port = resolveDaemonPort(bossRoot);
  try {
    const child = spawn(
      process.execPath,
      [serverScript, '--host', '127.0.0.1', '--port', String(port), '--boss-root', bossRoot],
      {
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, BOSS_ROOT: bossRoot, BOSS_WEB_MANAGED_BY: 'detached' },
        windowsHide: true,
      },
    );
    child.unref();
  } catch {
    return null;
  }
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    if (await isHealthy(baseUrl, 500)) return baseUrl;
  }
  return null;
}

async function readStdinAll(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function runHook(event: string): Promise<void> {
  const failOpen = () => {
    process.stdout.write('{}\n');
  };
  try {
    const raw = (await readStdinAll()).trim();
    const input = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const bossRoot = bossRootOf();
    const baseUrl = daemonUrlOf(bossRoot);
    const mappedEvent = mapAntigravityEvent(event);
    const session = extractHookSession(input);
    const workspace = extractHookWorkspace(input);
    const workspacePaths = extractHookWorkspacePaths(input);
    const reply = event === 'Stop' ? extractHookReply(input) : null;

    const res = await fetch(`${baseUrl}/api/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event: mappedEvent,
        harness: 'antigravity',
        session,
        workspace,
        workspacePaths,
        cwd: typeof input.cwd === 'string' ? input.cwd : undefined,
        take: true,
        reply,
      }),
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) {
      failOpen();
      return;
    }
    const data = (await res.json()) as { messages?: string[] };
    const messages = Array.isArray(data.messages) ? data.messages.filter((m) => typeof m === 'string' && m.trim()) : [];
    if (!messages.length) {
      failOpen();
      return;
    }
    const answer = formatAntigravityHookAnswer(event, messages.join('\n\n---\n\n'));
    process.stdout.write(`${JSON.stringify(answer)}\n`);
  } catch {
    failOpen();
  }
}

async function runMcp(): Promise<void> {
  const bossRoot = bossRootOf();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const writeMsg = (obj: unknown) => {
    process.stdout.write(`${JSON.stringify(obj)}\n`);
  };

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let req: { id?: string | number | null; method?: string };
    try {
      req = JSON.parse(trimmed) as { id?: string | number | null; method?: string };
    } catch {
      writeMsg({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    const isNotification = typeof req.method === 'string' && req.method.startsWith('notifications/');
    try {
      let baseUrl: string | null = daemonUrlOf(bossRoot);
      let res: Response | null = null;
      try {
        res = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: trimmed,
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        baseUrl = await ensureDaemon(bossRoot);
        if (!baseUrl) {
          if (!isNotification) {
            writeMsg({
              jsonrpc: '2.0',
              id: req.id ?? null,
              error: { code: -32001, message: 'Boss Web daemon is unavailable' },
            });
          }
          continue;
        }
        res = await fetch(`${baseUrl}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: trimmed,
          signal: AbortSignal.timeout(30_000),
        });
      }
      if (isNotification || res.status === 204) continue;
      const text = (await res.text()).trim();
      if (text) process.stdout.write(`${text}\n`);
    } catch (err) {
      if (!isNotification) {
        writeMsg({
          jsonrpc: '2.0',
          id: req.id ?? null,
          error: { code: -32002, message: err instanceof Error ? err.message : String(err) },
        });
      }
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (cmd === 'mcp') {
    await runMcp();
    return;
  }
  if (cmd === 'hook' && args[1]) {
    await runHook(args[1]);
    return;
  }
  process.stderr.write(
    'Usage:\n  boss-artifacts mcp --harness antigravity\n  boss-artifacts hook <SessionStart|PreInvocation|Stop> --harness antigravity\n',
  );
  process.exit(1);
}

main().catch(() => {
  if (process.argv[2] === 'hook') {
    process.stdout.write('{}\n');
    process.exit(0);
  }
  process.exit(1);
});
