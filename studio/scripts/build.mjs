#!/usr/bin/env node
/**
 * Builds the pruned Boss Studio runtime into `dist/`:
 *
 *   dist/server/cli.mjs                 type-server CLI & HTTP/WS server (design, whiteboard, docs, slides)
 *   dist/server/support.js              board runtime loaded by artboards
 *   dist/server/pdf-reader.mjs          PDF.js for doc PDF imports
 *   dist/server/pdf-cmaps/              PDF.js character maps
 *   dist/server/editors/<type>/         4 Vite editors (design, whiteboard, docs, slides)
 *   dist/frame-host/frame-host.mjs      frame-host server for `page` artifacts
 *   dist/frame-host/client/*            browser runtime/shell/comments scripts & comments.css
 *
 * Usage: boss node scripts/build.mjs [--only support|cli|editors|frame]
 */

import { build as esbuild } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist/server');
const FRAME_OUT = join(ROOT, 'dist/frame-host');
const VITE_BIN = join(ROOT, 'node_modules/vite/bin/vite.js');

const EDITORS = {
  design: 'packages/design-editor',
  whiteboard: 'packages/whiteboard-editor',
  docs: 'packages/docs-editor',
  slides: 'packages/slides-editor',
};

const FRAME_CLIENT_SCRIPTS = [
  'runtime',
  'page',
  'review',
  'translate',
  'shell',
  'imports',
  'sample',
  'mcp',
  'mcp-shell',
  'media-shell',
];

const only = (() => {
  const index = process.argv.indexOf('--only');
  return index > 0 ? process.argv[index + 1] : null;
})();
const wants = (part) => !only || only === part;

/** Runs one Vite build in its own process so memory does not pile up in one heap. */
function runVite(config, env) {
  execFileSync(process.execPath, [VITE_BIN, 'build', '--config', config, '--logLevel', 'warn'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: env ? { ...process.env, ...env } : process.env,
  });
}

/** The board runtime: one classic script, React included. */
async function buildSupport() {
  await esbuild({
    entryPoints: [join(ROOT, 'packages/dc/src/runtime/index.ts')],
    outfile: join(OUT, 'support.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning',
  });
}

/** The pruned type-server CLI and HTTP/WS server, bundled into one ESM file for Node >= 22. */
async function buildCli() {
  const outfile = join(OUT, 'cli.mjs');
  await esbuild({
    entryPoints: [join(ROOT, 'packages/type-server/src/cli.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    legalComments: 'none',
    logLevel: 'warning',
  });
  await chmod(outfile, 0o755);
}

/** PDF.js bundled on its own for importing PDFs into a doc. */
async function buildPdfReader() {
  await rm(join(OUT, 'pdf-cmaps'), { recursive: true, force: true });
  await esbuild({
    entryPoints: [join(ROOT, 'packages/type-server/src/docs/pdf-reader.ts')],
    outfile: join(OUT, 'pdf-reader.mjs'),
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    external: ['@napi-rs/canvas'],
    legalComments: 'none',
    logLevel: 'warning',
    banner: { js: '// PDF.js (Apache-2.0), bundled for importing PDFs into a doc.' },
  });
  const pdfjs = dirname(createRequire(join(ROOT, 'packages/type-server/package.json')).resolve('pdfjs-dist/package.json'));
  await cp(join(pdfjs, 'cmaps'), join(OUT, 'pdf-cmaps'), { recursive: true });
}

/** The 4 retained Vite editors: design, whiteboard, docs, slides. */
async function buildEditors() {
  const editorsOut = join(OUT, 'editors');
  if (existsSync(editorsOut)) {
    const known = new Set(Object.keys(EDITORS));
    for (const name of await readdir(editorsOut)) {
      if (!known.has(name)) await rm(join(editorsOut, name), { recursive: true, force: true });
    }
  }
  for (const [type, folder] of Object.entries(EDITORS)) {
    const config = join(ROOT, folder, 'vite.config.ts');
    if (!existsSync(join(ROOT, folder, 'index.html'))) {
      throw new Error(`editor ${type}: ${folder} has no index.html`);
    }
    runVite(config);
    const built = join(editorsOut, type, 'index.html');
    if (!existsSync(built)) throw new Error(`editor ${type}: Vite build did not produce ${built}`);
  }
}

/** frame-host for `page` artifacts + client scripts + comment views. */
async function buildFrame() {
  const src = join(ROOT, 'packages/server-sdk');
  const clientOut = join(FRAME_OUT, 'client');
  await rm(FRAME_OUT, { recursive: true, force: true });
  await mkdir(clientOut, { recursive: true });
  const binOut = join(FRAME_OUT, 'frame-host.mjs');
  await esbuild({
    entryPoints: [join(src, 'bin/frame-host.ts')],
    outfile: binOut,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    legalComments: 'none',
    logLevel: 'warning',
  });
  await chmod(binOut, 0o755);
  for (const name of FRAME_CLIENT_SCRIPTS) {
    await esbuild({
      entryPoints: [join(src, `src/frame/client/${name}.ts`)],
      outfile: join(clientOut, `${name}.js`),
      bundle: true,
      format: name === 'imports' ? 'esm' : 'iife',
      platform: 'browser',
      target: 'es2022',
      charset: 'utf8',
      legalComments: 'none',
      logLevel: 'warning',
    });
  }
  for (const file of ['shell.html', 'shell.css']) {
    await cp(join(src, 'src/frame/client', file), join(clientOut, file));
  }
  runVite(join(src, 'vite.frame.config.ts'), { OPEN_ARTIFACTS_FRAME_CLIENT_OUT: clientOut });
  // Ensure comments.css is also present at client/comments.css (Vite outputs it there via cssFileName).
  if (!existsSync(join(clientOut, 'comments.css'))) {
    throw new Error(`frame-host: Vite build did not produce ${join(clientOut, 'comments.css')}`);
  }
}

function verifyDist() {
  const required = [
    join(OUT, 'support.js'),
    join(OUT, 'cli.mjs'),
    join(OUT, 'pdf-reader.mjs'),
    join(OUT, 'pdf-cmaps'),
    ...Object.keys(EDITORS).map((type) => join(OUT, 'editors', type, 'index.html')),
    join(FRAME_OUT, 'frame-host.mjs'),
    join(FRAME_OUT, 'client/comments.js'),
    join(FRAME_OUT, 'client/comments.css'),
    join(FRAME_OUT, 'client/shell.html'),
  ];
  const missing = required.filter((p) => !existsSync(p));
  if (missing.length > 0) throw new Error(`dist/ is incomplete (missing: ${missing.join(', ')})`);
}

await mkdir(OUT, { recursive: true });
const started = Date.now();
if (wants('support')) await buildSupport();
if (wants('cli')) {
  await buildCli();
  await buildPdfReader();
}
if (wants('editors')) await buildEditors();
if (wants('frame')) await buildFrame();
if (!only) verifyDist();
console.log(`built ${only ?? 'everything'} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
