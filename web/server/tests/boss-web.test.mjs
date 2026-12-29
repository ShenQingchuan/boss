import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBossWebApp } from '../app.ts';
import { deriveWorkspaceId } from '../workspaces.ts';
import { resolveSpecStaticFile } from '../specs.ts';
import { studioArtifactId } from '../type-servers.ts';
import {
  extractHookReply,
  extractHookSession,
  extractHookWorkspace,
  extractHookWorkspacePaths,
  formatAntigravityHookAnswer,
} from '../antigravity/hooks.ts';

function makeTempProject() {
  const base = mkdtempSync(join(tmpdir(), 'boss-web-test-'));
  const bossRoot = join(base, 'boss');
  const projectDir = join(base, 'My Demo Project');
  mkdirSync(join(bossRoot, '.local'), { recursive: true });
  mkdirSync(join(projectDir, '.agents', 'specs', 'permission-export', 'assets'), { recursive: true });
  mkdirSync(join(projectDir, '.agents', 'engineering', 'export-svc'), { recursive: true });

  writeFileSync(
    join(projectDir, '.agents', 'specs', 'permission-export', 'README.md'),
    [
      '---',
      'title: 用户权限导出功能',
      'status: approved',
      'owner: "@alice"',
      'tags: [Permissions, Export]',
      'updated: 2026-12-29',
      '---',
      '',
      '# 用户权限导出功能',
      '',
      '## 背景与目标',
      '支持管理员按角色导出权限明细。',
      '',
      '## 验收标准',
      '- [x] 支持 CSV 导出',
      '- [ ] 支持角色筛选',
      '',
    ].join('\n'),
  );
  writeFileSync(join(projectDir, '.agents', 'specs', 'permission-export', 'assets', 'note.txt'), 'hello asset');
  writeFileSync(
    join(projectDir, '.agents', 'engineering', 'export-svc', 'README.md'),
    [
      '# Export Service',
      '- 状态: 进行中',
      '- 关联产品规格: `.agents/specs/permission-export/README.md`',
      '- 关联产品卡片: `feat-001`',
      '',
    ].join('\n'),
  );

  return { base, bossRoot, projectDir, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test('deterministic workspaceId matches Python slug-hash8 SHA-256 algorithm', () => {
  const tmp = makeTempProject();
  try {
    const canonical = realpathSync(tmp.projectDir);
    const expectedHash = createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 8);
    const { id } = deriveWorkspaceId(tmp.projectDir);
    assert.equal(id, `my-demo-project-${expectedHash}`);
  } finally {
    tmp.cleanup();
  }
});

test('full HTTP/API/Kanban/Specs/Artifacts/MCP/Hook lifecycle', async () => {
  const tmp = makeTempProject();
  const app = createBossWebApp({ bossRoot: tmp.bossRoot, port: 0, host: '127.0.0.1' });
  const port = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const json = async (path, init) => {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    });
    return { status: res.status, body: await res.json() };
  };

  try {
    // Health
    const health = await json('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.service, 'boss-web');

    // Origin guard rejects foreign origins
    const badOrigin = await json('/api/workspaces/register', {
      method: 'POST',
      headers: { origin: 'https://evil.example.com' },
      body: JSON.stringify({ projectDir: tmp.projectDir }),
    });
    assert.equal(badOrigin.status, 403);

    // Register workspace
    const reg = await json('/api/workspaces/register', {
      method: 'POST',
      body: JSON.stringify({ projectDir: tmp.projectDir }),
    });
    assert.equal(reg.status, 200);
    const wid = reg.body.workspace.id;
    assert.ok(existsSync(join(tmp.bossRoot, '.local', 'workspaces.json')));

    // Specs read + update + static asset + traversal block
    const specsRes = await json(`/api/workspaces/${wid}/specs`);
    assert.equal(specsRes.body.specs.length, 1);
    assert.equal(specsRes.body.specs[0].frontmatter.status, 'approved');
    assert.deepEqual(specsRes.body.specs[0].frontmatter.tags, ['permissions', 'export']);
    assert.equal(specsRes.body.specs[0].engineeringUnits, 1);

    const specDetail = await json(`/api/workspaces/${wid}/specs/permission-export`);
    assert.equal(specDetail.body.spec.acceptance.length, 2);
    assert.equal(specDetail.body.spec.assets.includes('note.txt'), true);

    const assetRes = await fetch(`${baseUrl}/api/workspaces/${wid}/specs/permission-export/files/assets/note.txt`);
    assert.equal(assetRes.status, 200);
    assert.equal(await assetRes.text(), 'hello asset');

    const traversal = await fetch(`${baseUrl}/api/workspaces/${wid}/specs/permission-export/files/assets%2f..%2fREADME.md`);
    assert.equal(traversal.status, 403);
    assert.throws(() => resolveSpecStaticFile(tmp.projectDir, 'permission-export', 'assets/../README.md'));
    assert.throws(() => resolveSpecStaticFile(tmp.projectDir, 'permission-export', 'README.md'));

    // Kanban: init, strict spec check, WIP limit, parallel worktree check, archive
    const kInit = await json(`/api/workspaces/${wid}/kanban/init`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'serial', wipLimit: 1 }),
    });
    assert.equal(kInit.status, 200);
    assert.ok(existsSync(join(tmp.projectDir, '.agents', 'kanban', 'board.json')));

    const missingSpec = await json(`/api/workspaces/${wid}/kanban/cards`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Bad Card', spec: '.agents/specs/does-not-exist/README.md' }),
    });
    assert.equal(missingSpec.status, 422);

    const c1 = await json(`/api/workspaces/${wid}/kanban/cards`, {
      method: 'POST',
      body: JSON.stringify({
        title: '增加用户权限导出功能',
        lane: 'in_progress',
        spec: '.agents/specs/permission-export/README.md',
        priority: 'high',
      }),
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.body.card.id, 'feat-001');
    assert.equal(c1.body.card.linkedEngineering.length, 1);

    const c2 = await json(`/api/workspaces/${wid}/kanban/cards`, {
      method: 'POST',
      body: JSON.stringify({
        title: '修复导出中文乱码',
        kind: 'fix',
        lane: 'in_progress',
        spec: '.agents/specs/permission-export/README.md',
      }),
    });
    assert.equal(c2.status, 409);

    const c2Todo = await json(`/api/workspaces/${wid}/kanban/cards`, {
      method: 'POST',
      body: JSON.stringify({
        title: '修复导出中文乱码',
        kind: 'fix',
        lane: 'todo',
        spec: '.agents/specs/permission-export/README.md',
      }),
    });
    assert.equal(c2Todo.status, 201);
    assert.equal(c2Todo.body.card.id, 'fix-001');

    // Parallel mode worktree uniqueness
    await json(`/api/workspaces/${wid}/kanban/board`, {
      method: 'PUT',
      body: JSON.stringify({ mode: 'parallel', wipLimit: 3 }),
    });
    const noWt = await json(`/api/workspaces/${wid}/kanban/cards/fix-001`, {
      method: 'PATCH',
      body: JSON.stringify({ lane: 'in_progress' }),
    });
    assert.equal(noWt.status, 422);

    const okWt = await json(`/api/workspaces/${wid}/kanban/cards/fix-001`, {
      method: 'PATCH',
      body: JSON.stringify({ lane: 'in_progress', worktree: 'fix/csv-encoding' }),
    });
    assert.equal(okWt.status, 200);
    assert.equal(okWt.body.card.worktree, 'fix/csv-encoding');

    // Leaving in_progress clears worktree
    const backTodo = await json(`/api/workspaces/${wid}/kanban/cards/fix-001`, {
      method: 'PATCH',
      body: JSON.stringify({ lane: 'todo' }),
    });
    assert.equal(backTodo.status, 200);
    assert.equal(backTodo.body.card.worktree, undefined);

    // Archive feat-001
    const arch = await json(`/api/workspaces/${wid}/kanban/cards/feat-001/archive`, {
      method: 'POST',
      body: JSON.stringify({ result: '验收通过', changedFiles: ['src/export.ts'] }),
    });
    assert.equal(arch.status, 200);
    assert.equal(existsSync(join(tmp.projectDir, '.agents', 'kanban', 'cards', 'feat-001.md')), false);
    const hist = await json(`/api/workspaces/${wid}/kanban/history`);
    assert.equal(hist.body.entries.length, 1);
    assert.equal(hist.body.entries[0].id, 'feat-001');

    // Dual-layer Artifacts (all 5 types)
    const types = [
      { scope: 'project', slug: 'proto-home', type: 'page', title: 'Home Proto' },
      { scope: 'spec', specName: 'permission-export', slug: 'export-ui', type: 'design', title: 'Export UI' },
      { scope: 'spec', specName: 'permission-export', slug: 'export-flow', type: 'whiteboard', title: 'Export Flow' },
      { scope: 'project', slug: 'guide-doc', type: 'docs', title: 'Guide Doc' },
      { scope: 'project', slug: 'launch-deck', type: 'slides', title: 'Launch Deck' },
    ];
    for (const item of types) {
      const r = await json(`/api/workspaces/${wid}/artifacts`, { method: 'POST', body: JSON.stringify(item) });
      assert.equal(r.status, 201, `failed creating ${item.type}`);
      assert.equal(r.body.artifact.type, item.type);
    }
    const allArts = await json(`/api/workspaces/${wid}/artifacts`);
    assert.equal(allArts.body.artifacts.length, 5);
    const specArts = await json(`/api/workspaces/${wid}/artifacts?scope=spec&spec=permission-export`);
    assert.equal(specArts.body.artifacts.length, 2);

    // Verify canonical studio scaffolds
    const docsManifest = JSON.parse(readFileSync(join(tmp.projectDir, '.agents', 'artifacts', 'guide-doc', 'doc', 'doc.json'), 'utf8'));
    assert.equal(docsManifest.format, 'open-artifacts-docs');
    const tabId = Object.keys(docsManifest.tabs)[0];
    assert.ok(tabId && existsSync(join(tmp.projectDir, '.agents', 'artifacts', 'guide-doc', 'doc', 'tabs', `${tabId}.json`)));
    assert.ok(existsSync(join(tmp.projectDir, '.agents', 'artifacts', 'guide-doc', 'doc', '.sessions.json')));
    const designCanvas = JSON.parse(readFileSync(join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'artifacts', 'export-ui', 'project', 'canvas.json'), 'utf8'));
    assert.equal(designCanvas.v, 3);
    const slidesDeck = JSON.parse(readFileSync(join(tmp.projectDir, '.agents', 'artifacts', 'launch-deck', 'project', 'deck.json'), 'utf8'));
    assert.equal(slidesDeck.v, 5);
    assert.ok(existsSync(join(tmp.projectDir, '.agents', 'artifacts', 'launch-deck', 'project', 'deck.css')));
    const wbMeta = JSON.parse(readFileSync(join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'artifacts', 'export-flow', 'db', 'board', 'meta.json'), 'utf8'));
    assert.equal(wbMeta.v, 1);
    assert.ok(existsSync(join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'artifacts', 'export-flow', 'db', 'board', 'inks.json')));
    assert.match(studioArtifactId(join(tmp.projectDir, '.agents', 'artifacts', 'proto-home')), /^[A-Za-z0-9_-]{1,64}$/);

    // Comment -> Inbox -> Hook drain
    const cmt = await json(`/api/workspaces/${wid}/artifacts/spec/permission-export/export-ui/comments`, {
      method: 'POST',
      body: JSON.stringify({ text: '把导出按钮改成主色', sendToAgent: true }),
    });
    assert.equal(cmt.status, 201);
    const commentId = cmt.body.thread.id;

    // Bind session via hook -> adopts unowned message and drains it
    const hookRes = await json('/api/hook', {
      method: 'POST',
      body: JSON.stringify({
        event: 'UserPromptSubmit',
        harness: 'antigravity',
        session: 'conv-123',
        workspacePaths: [tmp.projectDir],
        take: true,
      }),
    });
    assert.equal(hookRes.status, 200);
    assert.equal(hookRes.body.messages.length, 1);
    assert.match(hookRes.body.messages[0], /把导出按钮改成主色/);

    // Reply via agent endpoint
    const reply = await json(`/api/agent/comments/${commentId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ text: '已改为主题蓝色', resolve: true }),
    });
    assert.equal(reply.status, 200);
    assert.equal(reply.body.thread.status, 'resolved');

    // MCP JSON-RPC tools & ShowArtifact resource
    const toolsRes = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const toolNames = toolsRes.body.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, ['Artifact', 'ArtifactData', 'ArtifactComments', 'ShowArtifact']);

    const showTool = toolsRes.body.result.tools.find((t) => t.name === 'ShowArtifact');
    assert.equal(showTool._meta.ui.resourceUri, 'ui://boss-artifacts/view.html');
    assert.equal(showTool.inputSchema.required, undefined);
    const auxEntry = showTool._meta['com.google.antigravity/ui'].entrypoints.find((e) => e.type === 'aux_pane');
    const globalEntry = showTool._meta['com.google.antigravity/ui'].entrypoints.find((e) => e.type === 'global');
    assert.equal(auxEntry?.title, 'Boss');
    assert.equal(globalEntry?.title, 'Boss');

    // Empty-arg ShowArtifact (sidebar / aux_pane launch) returns valid workspace URL without error
    const showEmpty = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: { name: 'ShowArtifact', arguments: {} },
      }),
    });
    assert.equal(showEmpty.status, 200);
    assert.equal(showEmpty.body.error, undefined);
    assert.notEqual(showEmpty.body.result.isError, true);
    assert.equal(showEmpty.body.result.structuredContent.url, `${baseUrl}/w/${wid}/artifacts`);
    assert.equal(showEmpty.body.result.structuredContent.daemonUrl, baseUrl);
    assert.equal(showEmpty.body.result.structuredContent.workspaceId, wid);

    // ShowArtifact with projectDir returns workspace /w/<wid>/artifacts URL
    const showByProject = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'ShowArtifact', arguments: { projectDir: tmp.projectDir } },
      }),
    });
    assert.equal(showByProject.status, 200);
    assert.equal(showByProject.body.error, undefined);
    assert.equal(showByProject.body.result.structuredContent.url, `${baseUrl}/w/${wid}/artifacts`);

    // ShowArtifact with explicit view and explicit artifact id
    const showKanban = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 22,
        method: 'tools/call',
        params: { name: 'ShowArtifact', arguments: { projectDir: tmp.projectDir, view: 'kanban' } },
      }),
    });
    assert.equal(showKanban.body.result.structuredContent.url, `${baseUrl}/w/${wid}/kanban`);

    const showExplicit = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 23,
        method: 'tools/call',
        params: { name: 'ShowArtifact', arguments: { id: 'spec:permission-export:export-ui' } },
      }),
    });
    assert.equal(showExplicit.body.result.structuredContent.url, `${baseUrl}/w/${wid}/artifacts/spec/permission-export/export-ui`);
    assert.equal(showExplicit.body.result.structuredContent.artifactId, 'spec:permission-export:export-ui');

    const resRead = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'ui://boss-artifacts/view.html' } }),
    });
    const appContent = resRead.body.result.contents[0];
    assert.equal(appContent.mimeType, 'text/html;profile=mcp-app');
    assert.match(appContent.text, /<title>Boss<\/title>/);
    assert.match(appContent.text, /ui\/initialize/);
    assert.match(appContent.text, /ui\/notifications\/initialized/);
    assert.match(appContent.text, /ui\/notifications\/tool-result/);
    assert.ok(appContent.text.includes(`src="${baseUrl}/"`));
    const frameDomains = appContent._meta.ui.csp.frameDomains;
    assert.ok(frameDomains.includes('http://127.0.0.1:3055'));
    assert.ok(frameDomains.includes('http://localhost:3055'));
    assert.ok(frameDomains.includes(baseUrl));

    const dataSet = await json('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'ArtifactData',
          arguments: {
            action: 'set',
            workspaceId: wid,
            artifactId: 'spec:permission-export:export-flow',
            collection: 'elements',
            docId: 'node1',
            data: { type: 'rect', label: 'Start' },
          },
        },
      }),
    });
    assert.ok(dataSet.body.result.content[0].text.includes('"ok": true'));
    const savedDoc = JSON.parse(
      readFileSync(
        join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'artifacts', 'export-flow', 'db', 'elements', 'node1.json'),
        'utf8',
      ),
    );
    assert.equal(savedDoc.label, 'Start');
  } finally {
    await app.close();
    tmp.cleanup();
  }
});

test('antigravity hook dialect & transcript.jsonl reply extraction', () => {
  const tmp = makeTempProject();
  try {
    assert.deepEqual(formatAntigravityHookAnswer('SessionStart', 'hello'), {
      injectSteps: [{ systemMessage: { systemMessage: 'hello' } }],
    });
    assert.deepEqual(formatAntigravityHookAnswer('PreInvocation', 'hi'), {
      injectSteps: [{ systemMessage: { systemMessage: 'hi' } }],
    });
    assert.deepEqual(formatAntigravityHookAnswer('Stop', 'keep going'), {
      decision: 'continue',
      reason: 'keep going',
    });

    assert.equal(extractHookSession({ conversationId: 'abc-123' }), 'abc-123');
    assert.equal(extractHookWorkspace({ workspacePaths: ['/tmp/proj'] }), '/tmp/proj');
    assert.deepEqual(extractHookWorkspacePaths({ workspace_paths: ['/tmp/snake'] }), ['/tmp/snake']);

    const transcript = join(tmp.base, 'transcript.jsonl');
    writeFileSync(
      transcript,
      [
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'old turn reply' }),
        JSON.stringify({ source: 'USER', type: 'USER_INPUT', content: 'fix it' }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'calling tool', tool_calls: [{ name: 'x' }] }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'All done!' }),
      ].join('\n'),
    );
    assert.equal(extractHookReply({ transcriptPath: transcript }), 'All done!');
    assert.equal(extractHookReply({ terminationReason: 'USER_CANCELED', transcriptPath: transcript }), null);
  } finally {
    tmp.cleanup();
  }
});

test('GET /api/fs/browse lists directories, detects project badges, filters hidden/query, and validates path', async () => {
  const tmp = makeTempProject();
  const root = join(tmp.base, 'fs-root');
  mkdirSync(join(root, 'alpha-plain'), { recursive: true });
  mkdirSync(join(root, 'zebra-agents', '.agents', 'specs'), { recursive: true });
  mkdirSync(join(root, 'zebra-agents', '.agents', 'kanban'), { recursive: true });
  mkdirSync(join(root, 'mid-git', '.git'), { recursive: true });
  mkdirSync(join(root, '.hidden-dir'), { recursive: true });
  writeFileSync(join(root, 'README.md'), 'not a directory');

  const app = createBossWebApp({ bossRoot: tmp.bossRoot, port: 0, host: '127.0.0.1' });
  const port = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${baseUrl}/api/fs/browse?path=${encodeURIComponent(root)}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.path, realpathSync(root));
    assert.equal(body.parent, realpathSync(tmp.base));
    assert.ok(body.breadcrumbs.length >= 2);
    assert.equal(body.breadcrumbs[body.breadcrumbs.length - 1].path, realpathSync(root));
    assert.ok(body.favorites.some((f) => f.id === 'home'));
    // Directories only, dot-dirs hidden by default, sorted .agents -> .git -> plain
    assert.deepEqual(
      body.entries.map((e) => e.name),
      ['zebra-agents', 'mid-git', 'alpha-plain'],
    );
    assert.equal(body.entries[0].hasAgents, true);
    assert.equal(body.entries[0].hasSpecs, true);
    assert.equal(body.entries[0].hasKanban, true);
    assert.equal(body.entries[0].hasGit, false);
    assert.equal(body.entries[1].hasGit, true);
    assert.equal(body.entries[1].hasAgents, false);
    assert.ok(body.entries[0].updatedAt);

    // showHidden=1 includes dot-dirs; query filters case-insensitively
    const hiddenRes = await fetch(`${baseUrl}/api/fs/browse?path=${encodeURIComponent(root)}&showHidden=1`);
    assert.equal(hiddenRes.status, 200);
    const hiddenBody = await hiddenRes.json();
    assert.ok(hiddenBody.entries.some((e) => e.name === '.hidden-dir'));

    const qRes = await fetch(`${baseUrl}/api/fs/browse?path=${encodeURIComponent(root)}&query=ZEBRA`);
    assert.equal(qRes.status, 200);
    const qBody = await qRes.json();
    assert.deepEqual(qBody.entries.map((e) => e.name), ['zebra-agents']);

    // Default path (~) works
    const homeRes = await fetch(`${baseUrl}/api/fs/browse`);
    assert.equal(homeRes.status, 200);
    const homeBody = await homeRes.json();
    assert.equal(homeBody.path, realpathSync(homedir()));

    // Foreign Origin is rejected on /api/fs/browse
    const badOriginRes = await fetch(`${baseUrl}/api/fs/browse?path=${encodeURIComponent(root)}`, {
      headers: { origin: 'https://evil.example.com' },
    });
    assert.equal(badOriginRes.status, 403);

    // Invalid path & file path return 400 with Chinese error message
    const badRes = await fetch(`${baseUrl}/api/fs/browse?path=${encodeURIComponent(join(root, 'nope'))}`);
    assert.equal(badRes.status, 400);
    assert.deepEqual((await badRes.json()).error, '目录不存在或无法访问');

    const fileRes = await fetch(`${baseUrl}/api/fs/browse?path=${encodeURIComponent(join(root, 'README.md'))}`);
    assert.equal(fileRes.status, 400);
    assert.deepEqual((await fileRes.json()).error, '目录不存在或无法访问');

    const relRes = await fetch(`${baseUrl}/api/fs/browse?path=relative/path`);
    assert.equal(relRes.status, 400);
    assert.deepEqual((await relRes.json()).error, '目录不存在或无法访问');
  } finally {
    await app.close();
    tmp.cleanup();
  }
});

test('ShowArtifact with empty {} falls back to daemon root when no workspace is registered', async () => {
  const tmp = makeTempProject();
  const app = createBossWebApp({ bossRoot: tmp.bossRoot, port: 0, host: '127.0.0.1' });
  const port = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'ShowArtifact', arguments: {} },
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.error, undefined);
    assert.notEqual(body.result.isError, true);
    assert.equal(body.result.structuredContent.url, `${baseUrl}/`);
    assert.equal(body.result.structuredContent.title, 'Boss');
    assert.equal(body.result.structuredContent.workspaceId, null);

    // Explicit non-empty missing id still reports an informative error
    const missing = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'ShowArtifact', arguments: { id: 'missing-art' } },
      }),
    });
    const missingBody = await missing.json();
    assert.ok(missingBody.error);
    assert.match(missingBody.error.message, /missing-art/);
  } finally {
    await app.close();
    tmp.cleanup();
  }
});

test('boss-artifacts hook CLI fails open with {} when daemon is offline', () => {
  const cli = resolve('dist/boss-artifacts.mjs');
  if (!existsSync(cli)) return;
  const stdout = execFileSync(process.execPath, [cli, 'hook', 'PreInvocation', '--harness', 'antigravity'], {
    env: { ...process.env, BOSS_WEB_PORT: '59999', BOSS_ROOT: tmpdir() },
    input: '{}',
    encoding: 'utf8',
    timeout: 5_000,
  });
  assert.equal(stdout.trim(), '{}');
});

test('engineering multi-doc API + Markdown Shadow DocBridge two-way sync preserves frontmatter', async () => {
  const tmp = makeTempProject();
  // Add a nested ADR doc under engineering unit and a secondary doc under spec
  mkdirSync(join(tmp.projectDir, '.agents', 'engineering', 'export-svc', 'adr'), { recursive: true });
  writeFileSync(
    join(tmp.projectDir, '.agents', 'engineering', 'export-svc', 'adr', '001-streaming.md'),
    '# ADR-001 流式导出\n\n采用分块流式写入避免 OOM。\n',
    'utf8',
  );
  writeFileSync(
    join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'notes.md'),
    '# 补充说明\n\n边缘场景记录。\n',
    'utf8',
  );

  const app = createBossWebApp({ bossRoot: tmp.bossRoot, port: 0, host: '127.0.0.1' });
  const port = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const reg = await fetch(`${baseUrl}/api/workspaces/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectDir: tmp.projectDir }),
    });
    const { workspace } = await reg.json();
    const wid = workspace.id;

    // 1. Engineering list includes docCount & nested docs
    const engList = await (await fetch(`${baseUrl}/api/workspaces/${wid}/engineering`)).json();
    assert.equal(engList.units.length, 1);
    assert.equal(engList.units[0].docCount, 2);
    assert.deepEqual(
      engList.units[0].docs.map((d) => d.relPath),
      ['README.md', 'adr/001-streaming.md'],
    );

    // 2. GET & PUT nested engineering doc
    const adrDetail = await (
      await fetch(`${baseUrl}/api/workspaces/${wid}/engineering/export-svc?doc=adr/001-streaming.md`)
    ).json();
    assert.equal(adrDetail.activeDoc, 'adr/001-streaming.md');
    assert.match(adrDetail.markdown, /分块流式写入/);

    const adrPut = await fetch(`${baseUrl}/api/workspaces/${wid}/engineering/export-svc`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        doc: 'adr/001-streaming.md',
        markdown: '# ADR-001 流式导出\n\n已升级为背压控制。',
      }),
    });
    assert.equal(adrPut.status, 200);
    assert.match(
      readFileSync(join(tmp.projectDir, '.agents', 'engineering', 'export-svc', 'adr', '001-streaming.md'), 'utf8'),
      /背压控制/,
    );

    // 3. Spec detail exposes multi-doc list & specs without frontmatter default to `unknown` (not `draft`)
    mkdirSync(join(tmp.projectDir, '.agents', 'specs', 'plain-spec'), { recursive: true });
    writeFileSync(
      join(tmp.projectDir, '.agents', 'specs', 'plain-spec', 'README.md'),
      '# Plain Spec Without Frontmatter\n\nNo status field here.\n',
      'utf8',
    );
    const plainRes = await (await fetch(`${baseUrl}/api/workspaces/${wid}/specs/plain-spec`)).json();
    assert.equal(plainRes.spec.hasFrontmatter, false);
    assert.equal(plainRes.spec.frontmatter.status, 'unknown');

    const specRes = await (
      await fetch(`${baseUrl}/api/workspaces/${wid}/specs/permission-export?doc=notes.md`)
    ).json();
    assert.equal(specRes.spec.activeDoc, 'notes.md');
    assert.equal(specRes.spec.docs.length, 2);
    assert.match(specRes.spec.markdown, /边缘场景记录/);

    // 4. Workspace-single Shadow DocBridge: opening Spec A and brand-new Spec B share the SAME studioId with distinct tabIds
    const openRes = await fetch(`${baseUrl}/api/workspaces/${wid}/specs/permission-export/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ doc: 'README.md', lang: 'zh-Hans' }),
    });
    assert.equal(openRes.status, 200);
    const opened = await openRes.json();
    assert.ok(opened.studioId);
    assert.ok(opened.tabId);
    assert.equal(opened.relPath, '.agents/specs/permission-export/README.md');
    assert.equal(existsSync(join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'doc')), false);

    const openResB = await fetch(`${baseUrl}/api/workspaces/${wid}/specs/plain-spec/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ doc: 'README.md', lang: 'zh-Hans' }),
    });
    assert.equal(openResB.status, 200);
    const openedB = await openResB.json();
    assert.equal(openedB.studioId, opened.studioId);
    assert.notEqual(openedB.tabId, opened.tabId);

    // Simulate an edit inside Spec A's tab and flush back to Markdown preserving frontmatter
    const wsBridge = app.docBridge.lookupByStudioId(opened.studioId);
    assert.ok(wsBridge);
    const tabEntryA = wsBridge.tabsById.get(opened.tabId);
    assert.ok(tabEntryA);
    const tabPath = join(wsBridge.bridgeDir, 'doc', 'tabs', `${opened.tabId}.json`);
    const tabJson = JSON.parse(readFileSync(tabPath, 'utf8'));
    tabJson.rev += 1;
    tabJson.blocks.push({
      id: 'testedit.99',
      type: 'paragraph',
      inline: [{ id: 'testedit.100', text: '桥接写回验证段落' }],
    });
    writeFileSync(tabPath, JSON.stringify(tabJson, null, 2), 'utf8');

    const flushed = app.docBridge.syncBridgeToMarkdown(opened.studioId);
    assert.equal(flushed, true);
    const readmeAfter = readFileSync(
      join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'README.md'),
      'utf8',
    );
    assert.match(readmeAfter, /^---\n[\s\S]*status: approved[\s\S]*---/);
    assert.match(readmeAfter, /桥接写回验证段落/);

    // Simulate an external Agent edit on disk -> syncExternalMarkdownIfChanged updates shadow tab rev
    writeFileSync(
      join(tmp.projectDir, '.agents', 'specs', 'permission-export', 'README.md'),
      `${readmeAfter}\n外部 Agent 追加内容\n`,
      'utf8',
    );
    const pulled = app.docBridge.syncExternalMarkdownIfChanged(tabEntryA.absPath);
    assert.equal(pulled, true);
    const updatedTab = JSON.parse(readFileSync(tabPath, 'utf8'));
    assert.equal(updatedTab.rev, tabJson.rev + 1);
  } finally {
    await app.close();
    tmp.cleanup();
  }
});
