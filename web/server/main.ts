/**
 * Boss Web daemon entrypoint:
 *   boss node ~/.boss/web/dist/server.mjs --host 127.0.0.1 --port 3055 --boss-root ~/.boss
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBossWebApp } from './app.ts';
import { isoNow, writeJsonAtomic } from './util.ts';

function parseArgs(argv: string[]): { host: string; port: number; bossRoot: string } {
  let host = '127.0.0.1';
  let port = Number(process.env.BOSS_WEB_PORT || 3055);
  let bossRoot = process.env.BOSS_ROOT || join(homedir(), '.boss');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--host' && argv[i + 1]) {
      host = argv[++i]!;
    } else if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]!);
    } else if (arg === '--boss-root' && argv[i + 1]) {
      bossRoot = resolve(argv[++i]!);
    }
  }
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error(`Refusing non-loopback host "${host}". Boss Web binds loopback only.`);
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port: ${port}`);
  }
  return { host, port, bossRoot };
}

async function main(): Promise<void> {
  const { host, port, bossRoot } = parseArgs(process.argv.slice(2));
  const managedBy = process.env.BOSS_WEB_MANAGED_BY || 'detached';
  const version = '0.1.0';
  const runtimePath = join(bossRoot, '.local', 'web-service-runtime.json');

  const app = createBossWebApp({
    bossRoot,
    host,
    port,
    version,
    log: (line) => {
      process.stderr.write(`[${isoNow()}] ${line}\n`);
    },
  });

  const actualPort = await app.start();
  writeJsonAtomic(runtimePath, {
    pid: process.pid,
    port: actualPort,
    host,
    startedAt: isoNow(),
    managedBy,
    version,
  });
  process.stdout.write(`${JSON.stringify({ ok: true, url: app.url(), port: actualPort, pid: process.pid })}\n`);

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  process.stderr.write(`boss-web failed to start: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
