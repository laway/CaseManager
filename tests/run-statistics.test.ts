import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';

function gitCommit(dir: string, message: string): string {
  writeFileSync(join(dir, 'a.txt'), message, 'utf8');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Stats Test', '-c', 'user.email=stats@test.invalid', 'commit', '-q', '-m', message], {
    cwd: dir,
  });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

// A git-backed project with one run per commit: shaA (case passed), shaB
// (case failed), shaC (first step passed, case still pending).
function seedGitProject() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-stats-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const shaA = gitCommit(dir, 'commit a');
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Alpha stats case',
    suite: 'stats',
    steps: [
      { action: 'step one' },
      { action: 'step two' },
    ],
  });
  const runA = manager.createRun({ caseIds: [c.id] });
  manager.recordCaseResult(runA.id, c.id, 'passed');

  const shaB = gitCommit(dir, 'commit b');
  const runB = manager.createRun({ caseIds: [c.id] });
  manager.recordCaseResult(runB.id, c.id, 'failed');

  const shaC = gitCommit(dir, 'commit c');
  const runC = manager.createRun({ caseIds: [c.id] });
  manager.recordStepResult(runC.id, c.id, 's1', 'passed');

  return { dir, manager, caseId: c.id, shaA, shaB, shaC, runA, runB, runC };
}

test('run statistics: since a commit keeps runs at/after it (ancestry), totals + per-case tallies', () => {
  const { manager, caseId, shaB, runC } = seedGitProject();

  // Short SHA as a user would pass it; resolution must find the full one.
  const stats = manager.getRunStatistics({ sinceCommit: shaB.slice(0, 7) });
  assert.equal(stats.sinceCommit, shaB.slice(0, 7));
  assert.equal(stats.resolvedSinceCommit, shaB);
  assert.equal(stats.totalRuns, 3);
  assert.equal(stats.runsInScope, 2);
  assert.deepEqual(stats.excluded, { noBaseCommit: 0, unresolvableBaseCommit: 0, notDescendant: 1 });
  assert.deepEqual(stats.runsByStatus, { pending: 0, 'in-progress': 1, completed: 1 });

  assert.equal(stats.cases.total, 2);
  assert.equal(stats.cases.failed, 1);
  assert.equal(stats.cases.pending, 1);
  assert.equal(stats.cases.terminal, 1);
  assert.equal(stats.cases.passRate, 0);

  // runB failed marks both its steps failed; runC has its first step passed.
  assert.equal(stats.steps.total, 4);
  assert.equal(stats.steps.passed, 1);
  assert.equal(stats.steps.failed, 2);
  assert.equal(stats.steps.pending, 1);
  assert.equal(stats.steps.terminal, 3);
  assert.equal(stats.steps.passRate, 0.3333);

  assert.equal(stats.perCase.length, 1);
  const entry = stats.perCase[0]!;
  assert.equal(entry.caseId, caseId);
  assert.equal(entry.title, 'Alpha stats case');
  assert.equal(entry.suite, 'stats');
  assert.equal(entry.appearances, 2);
  assert.equal(entry.failed, 1);
  assert.equal(entry.pending, 1);
  assert.equal(entry.lastStatus, 'pending', 'last result comes from the newest in-scope run');
  assert.equal(entry.lastRunId, runC.id);
  assert.equal(entry.flaky, false, 'no passed case in scope, so not flaky');
});

test('run statistics: no filter covers all runs; passed+failed makes the case flaky', () => {
  const { manager, shaA } = seedGitProject();

  const all = manager.getRunStatistics();
  assert.equal(all.sinceCommit, null);
  assert.equal(all.resolvedSinceCommit, null);
  assert.equal(all.runsInScope, 3);
  assert.deepEqual(all.excluded, { noBaseCommit: 0, unresolvableBaseCommit: 0, notDescendant: 0 });
  assert.equal(all.cases.passRate, 0.5);
  // Steps: 3 passed (runA x2 + runC s1), 2 failed (runB), 1 pending (runC s2).
  assert.equal(all.steps.passRate, 0.6);
  assert.equal(all.perCase[0]!.flaky, true, 'passed at shaA and failed at shaB');
  assert.equal(all.perCase[0]!.passed, 1);
  assert.equal(all.perCase[0]!.failed, 1);
  assert.equal(all.perCase[0]!.pending, 1);

  const sinceA = manager.getRunStatistics({ sinceCommit: shaA });
  assert.equal(sinceA.runsInScope, 3, 'the since commit itself is in scope');
});

test('run statistics: runs without/unresolvable baseCommit are excluded and counted by reason', () => {
  const { dir, manager, caseId, shaA } = seedGitProject();
  const runsDir = join(dir, '.casemanager', 'runs');
  const patchBaseCommit = (runId: string, baseCommit: string | null) => {
    const file = join(runsDir, `${runId}.json`);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    parsed.baseCommit = baseCommit;
    writeFileSync(file, JSON.stringify(parsed, null, 2));
  };
  const noBase = manager.createRun({ caseIds: [caseId] });
  patchBaseCommit(noBase.id, null);
  const unresolvable = manager.createRun({ caseIds: [caseId] });
  patchBaseCommit(unresolvable.id, 'deadbeefcafe');

  const stats = manager.getRunStatistics({ sinceCommit: shaA });
  assert.equal(stats.totalRuns, 5);
  assert.equal(stats.runsInScope, 3);
  assert.equal(stats.excluded.noBaseCommit, 1);
  assert.equal(stats.excluded.unresolvableBaseCommit, 1);
  assert.equal(stats.excluded.notDescendant, 0);

  // Without a filter both runs count again.
  assert.equal(manager.getRunStatistics().runsInScope, 5);
});

test('run statistics: unresolvable since commit throws; empty project reports zeros with null rates', () => {
  const { manager } = seedGitProject();
  assert.throws(() => manager.getRunStatistics({ sinceCommit: 'no-such-commit-xyz' }), /Cannot resolve commit "no-such-commit-xyz"/);

  const dir = mkdtempSync(join(tmpdir(), 'casemanager-stats-empty-'));
  const { manager: empty } = CaseManager.initProject(dir);
  const stats = empty.getRunStatistics();
  assert.equal(stats.totalRuns, 0);
  assert.equal(stats.runsInScope, 0);
  assert.equal(stats.cases.passRate, null);
  assert.equal(stats.steps.passRate, null);
  assert.deepEqual(stats.perCase, []);
});
