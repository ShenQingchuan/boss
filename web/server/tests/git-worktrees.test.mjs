import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBossWebApp } from '../app.ts';
import { invalidateWorktreeCache, parseWorktreePorcelain } from '../git-worktrees.ts';
import { deriveWorkspaceId } from '../workspaces.ts';

test('parseWorktreePorcelain parses main, external sibling, detached HEAD, and skips bare/missing', () => {
  const sample = [
    'worktree /repo/main',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree /external/wt-feature',
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/feat/ui-polish',
    '',
    'worktree /external/wt-detached',
    'HEAD 3333333333333333333333333333333333333333',
    'detached',
    '',
    'worktree /external/wt-missing',
    'HEAD 4444444444444444444444444444444444444444',
    'branch refs/heads/stale',
    'prunable gitdir file points to non-existent location',
  ].join('\n');

  const existing = new Set(['/repo/main', '/external/wt-feature', '/external/wt-detached']);
  const items = parseWorktreePorcelain(sample, (p) => existing.has(p));

  assert.equal(items.length, 3);
  assert.equal(items[0].isMain, true);
  assert.equal(items[0].branch, 'main');
  assert.equal(items[0].detached, false);

  assert.equal(items[1].isMain, false);
  assert.equal(items[1].branch, 'feat/ui-polish');
  assert.equal(items[1].dirName, 'wt-feature');

  assert.equal(items[2].isMain, false);
  assert.equal(items[2].detached, true);
  assert.equal(items[2].branch, '3333333');
});

test('external Git worktrees are auto-discovered and browsable without polluting workspaces.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'boss-wt-test-'));
  const bossRoot = join(root, 'boss-root');
  const mainRepo = join(root, 'demo-repo');
  const extWorktree = join(root, 'demo-worktrees', 'feat-branch');
  const unrelatedDir = join(root, 'unrelated-secret');
  mkdirSync(bossRoot, { recursive: true });
  mkdirSync(mainRepo, { recursive: true });
  mkdirSync(join(root, 'demo-worktrees'), { recursive: true });
  mkdirSync(unrelatedDir, { recursive: true });

  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Boss Test',
    GIT_AUTHOR_EMAIL: 'boss@test.local',
    GIT_COMMITTER_NAME: 'Boss Test',
    GIT_COMMITTER_EMAIL: 'boss@test.local',
  };

  execFileSync('git', ['init', '-b', 'main'], { cwd: mainRepo, env: gitEnv, stdio: 'ignore' });
  mkdirSync(join(mainRepo, '.agents', 'specs', 'main-spec'), { recursive: true });
  writeFileSync(
    join(mainRepo, '.agents', 'specs', 'main-spec', 'README.md'),
    '# Main Spec\n\nOn main branch.\n',
    'utf8',
  );
  execFileSync('git', ['add', '.'], { cwd: mainRepo, env: gitEnv, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init main'], { cwd: mainRepo, env: gitEnv, stdio: 'ignore' });
  execFileSync('git', ['worktree', 'add', '-b', 'feat/wt-preview', extWorktree], {
    cwd: mainRepo,
    env: gitEnv,
    stdio: 'ignore',
  });

  // Add a spec that ONLY exists in the external worktree
  mkdirSync(join(extWorktree, '.agents', 'specs', 'wt-only-spec'), { recursive: true });
  writeFileSync(
    join(extWorktree, '.agents', 'specs', 'wt-only-spec', 'README.md'),
    '# Worktree Only Spec\n\nLives outside main repo.\n',
    'utf8',
  );

  invalidateWorktreeCache();
  const app = createBossWebApp({ bossRoot, host: '127.0.0.1', port: 0 });
  const port = await app.start();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Register only the main repo
    const regRes = await fetch(`${base}/api/workspaces/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectDir: mainRepo, name: 'demo-repo' }),
    });
    assert.equal(regRes.status, 200);
    const regData = await regRes.json();
    const mainId = regData.workspace.id;

    // 2. GET /api/workspaces stays clean (1 entry) with worktreeCount === 2
    const listRes = await fetch(`${base}/api/workspaces`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.workspaces.length, 1);
    assert.equal(listData.workspaces[0].worktreeCount, 2);
    assert.equal(listData.workspaces[0].gitBranch, 'main');
    assert.equal(listData.workspaces[0].worktrees.length, 2);

    const wtItem = listData.workspaces[0].worktrees.find((w) => w.branch === 'feat/wt-preview');
    assert.ok(wtItem, 'external worktree should be discovered');
    assert.equal(wtItem.isMain, false);

    // 3. Browse specs inside the external worktree WITHOUT registering it
    const wtSpecsRes = await fetch(`${base}/api/workspaces/${encodeURIComponent(wtItem.id)}/specs`);
    assert.equal(wtSpecsRes.status, 200);
    const wtSpecsData = await wtSpecsRes.json();
    const specNames = wtSpecsData.specs.map((s) => s.name);
    assert.ok(specNames.includes('wt-only-spec'), 'external worktree spec should be readable');
    assert.ok(specNames.includes('main-spec'));

    // 4. GET /api/workspaces/:wtId/worktrees resolves back to parent workspace
    const wtListRes = await fetch(
      `${base}/api/workspaces/${encodeURIComponent(wtItem.id)}/worktrees?fresh=1`,
    );
    assert.equal(wtListRes.status, 200);
    const wtListData = await wtListRes.json();
    assert.equal(wtListData.workspaceId, wtItem.id);
    assert.equal(wtListData.parentWorkspaceId, mainId);
    assert.equal(wtListData.projectName, 'demo-repo');
    assert.equal(wtListData.worktrees.length, 2);

    // 5. Security boundary: unrelated directory cannot be accessed by guessing its derived wid
    const unrelatedId = deriveWorkspaceId(unrelatedDir).id;
    const forbiddenRes = await fetch(`${base}/api/workspaces/${encodeURIComponent(unrelatedId)}/specs`);
    assert.equal(forbiddenRes.status, 404);

    // 6. workspaces.json still only has the 1 registered workspace
    assert.equal(app.registry.list().length, 1);
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
