/**
 * Builds Boss Web server (`dist/server.mjs`), CLI bridge (`dist/boss-artifacts.mjs`),
 * and (when `vite.config.ts` exists) the React Workspace SPA (`dist/app/`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });

const studioPackages = resolve(root, '..', 'studio', 'packages');

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: false,
  logLevel: 'info',
  alias: {
    '@openartifactsai/docs-core': join(studioPackages, 'docs-core', 'src', 'index.ts'),
    '@openartifactsai/live-store': join(studioPackages, 'live-store', 'src', 'index.ts'),
    '@openartifactsai/protocol/send': join(studioPackages, 'protocol', 'src', 'send.ts'),
    '@openartifactsai/protocol/video-links': join(studioPackages, 'protocol', 'src', 'video-links.ts'),
  },
  banner: {
    js: "import { createRequire as __bossCreateRequire } from 'node:module'; const require = __bossCreateRequire(import.meta.url);",
  },
};

console.log('[build] Bundling dist/server.mjs ...');
await esbuild.build({
  ...common,
  entryPoints: [join(root, 'server', 'main.ts')],
  outfile: join(distDir, 'server.mjs'),
});

console.log('[build] Bundling dist/boss-artifacts.mjs ...');
await esbuild.build({
  ...common,
  entryPoints: [join(root, 'cli', 'boss-artifacts.ts')],
  outfile: join(distDir, 'boss-artifacts.mjs'),
});

const viteConfig = join(root, 'vite.config.ts');
if (existsSync(viteConfig)) {
  console.log('[build] Building Workspace SPA with Vite ...');
  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const res = spawnSync(process.execPath, [viteBin, 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
} else {
  console.log('[build] Skipping Vite SPA (vite.config.ts not present yet).');
}

console.log('[build] Done.');
