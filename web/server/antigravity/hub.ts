/**
 * Antigravity hub discovery & agentapi locator.
 * Scans `~/.gemini/antigravity/daemon/hub_<port>.json` ordered newest-first by mtime,
 * filtering to live PIDs via `process.kill(pid, 0)`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface AntigravityHub {
  httpPort: number;
  csrfToken: string;
  pid?: number;
  file: string;
}

export function appHome(): string {
  return process.env.BOSS_ANTIGRAVITY_HOME || process.env.OPEN_ARTIFACTS_APP_HOME || homedir();
}

export function defaultAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const HUB_RE = /^hub_\d+\.json$/;

export function liveAntigravityHubs(
  home: string = appHome(),
  alive: (pid: number) => boolean = defaultAlive,
): AntigravityHub[] {
  const dir = join(home, '.gemini', 'antigravity', 'daemon');
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => HUB_RE.test(name));
  } catch {
    return [];
  }
  const ordered = names
    .map((name) => {
      try {
        return { name, mtimeMs: statSync(join(dir, name)).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((entry): entry is { name: string; mtimeMs: number } => entry !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name));

  const out: AntigravityHub[] = [];
  for (const { name } of ordered) {
    const file = join(dir, name);
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const port = Number(parsed.httpPort);
      const csrfToken = typeof parsed.csrfToken === 'string' ? parsed.csrfToken : '';
      if (!Number.isInteger(port) || port <= 0 || port > 65535 || !csrfToken) continue;
      const pid = parsed.pid ? Number(parsed.pid) : undefined;
      if (pid && !alive(pid)) continue;
      out.push({ httpPort: port, csrfToken, pid, file });
    } catch {
      continue;
    }
  }
  return out;
}

export function findAgentApi(
  home: string = appHome(),
): { command: string; prefixArgs: string[] } | null {
  const envOverride = process.env.BOSS_ANTIGRAVITY_AGENTAPI || process.env.OPEN_ARTIFACTS_ANTIGRAVITY_AGENTAPI;
  if (envOverride && existsSync(envOverride)) {
    return { command: envOverride, prefixArgs: [] };
  }
  const binPath = join(home, '.gemini', 'antigravity', 'bin', 'agentapi');
  if (isFile(binPath)) return { command: binPath, prefixArgs: [] };
  const appLs = '/Applications/Antigravity.app/Contents/Resources/bin/language_server';
  if (isFile(appLs)) return { command: appLs, prefixArgs: ['agentapi'] };
  return null;
}

export function hubEnv(hub: AntigravityHub, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...base,
    ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hub.httpPort}`,
    ANTIGRAVITY_CSRF_TOKEN: hub.csrfToken,
  };
}

export const SAFE_SESSION_ID = /^[^\s\x00-\x1f\x7f-][^\x00-\x1f\x7f]{0,255}$/;
