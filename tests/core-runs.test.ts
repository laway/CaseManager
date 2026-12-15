import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager, deriveCaseStatus, formatStepProgress, summarizeRun } from '../src/core/manager.ts';
import type { CaseExecution } from '../src/core/types.ts';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-runs-'));
  const { manager } = CaseManager.initProject(dir);
  const c1 = manager.createCase({
    title: 'Alpha case',
    suite: 'auth',
    steps: [
      { action: 'Step one', expected: 'ok' },
      { action: 'Step two', command: `node -e "console.log('ran alpha')"` },
    ],
  });
  const c2 = manager.createCase({
    title: 'Beta case',
    suite: 'billing',
    steps: [{ action: 'Only step' }],
  });
  return { dir, manager, c1, c2 };
}

function execution(steps: Record<string, string>): CaseExecution {
  const out: CaseExecution = { note: '', executor: '', steps: {} };
  for (const [id, status] of Object.entries(steps)) {
    out.steps[id] = { status: status as CaseExecution['steps'][string]['status'], note: '' };
  }
  return out;
}

test('deriveCaseStatus implements the documented table', () => {
  const steps = [{ id: 's1' }, { id: 's2' }];
  assert.equal(deriveCaseStatus(steps, undefined), 'pending');
  assert.equal(deriveCaseStatus(steps, execution({ s1: 'passed' })), 'pending');
  assert.equal(deriveCaseStatus(steps, execution({ s1: 'passed', s2: 'passed' })), 'passed');
  assert.equal(deriveCaseStatus(steps, execution({ s1: 'passed', s2: 'skipped' })), 'passed');
  assert.equal(deriveCaseStatus(steps, execution({ s1: 'skipped', s2: 'skipped' })), 'skipped');
  assert.equal(deriveCaseStatus(steps, execution({ s1: 'blocked', s2: 'passed' })), 'blocked');
  assert.equal(deriveCaseStatus(steps, execution({ s1: 'failed', s2: 'blocked' })), 'failed');
  assert.equal(deriveCaseStatus(steps, execution({ s2: 'failed' })), 'failed');
});

test('createRun snapshots cases; later case edits and deletes do not rewrite the run', () => {
  const { manager, c1, c2 } = setup();
  const run = manager.createRun({ title: 'Snapshot check', caseIds: [c1.id, c2.id] });
  assert.equal(run.status, 'pending');
  assert.equal(run.cases.length, 2);
  assert.equal(run.cases[0]!.titleSnapshot, 'Alpha case');

  manager.updateCase(c1.id, { title: 'Alpha case RENAMED', steps: [{ action: 'Totally different' }] });
  manager.deleteCase(c2.id);

  const reloaded = manager.getRun(run.id);
  assert.equal(reloaded.cases[0]!.titleSnapshot, 'Alpha case');
  assert.equal(reloaded.cases[0]!.steps.length, 2);
  assert.equal(reloaded.cases[1]!.caseId, c2.id);
});

test('deleteRun removes the run file; getRun then throws not found and cases are unaffected', () => {
  const { dir, manager, c1 } = setup();
  const run = manager.createRun({ caseIds: [c1.id] });
  const runFile = join(dir, '.casemanager', 'runs', `${run.id}.json`);
  assert.ok(existsSync(runFile));

  manager.deleteRun(run.id);

  assert.equal(existsSync(runFile), false);
  assert.throws(() => manager.getRun(run.id), /not found/);
  assert.throws(() => manager.deleteRun(run.id), /not found/);
  assert.deepEqual(manager.listRuns(), []);
  assert.equal(manager.getCase(c1.id).id, c1.id);
});

test('createRun filters by suite/tags and rejects missing or empty selections', () => {
  const { manager, c1 } = setup();
  const bySuite = manager.createRun({ suite: 'auth' });
  assert.deepEqual(bySuite.cases.map((c) => c.caseId), [c1.id]);
  assert.throws(() => manager.createRun({ suite: 'nope' }), /No test cases selected/);
  assert.throws(() => manager.createRun({ caseIds: ['missing-case'] }), /not found/);
});

test('recordStepResult and recordCaseResult drive derived case and run statuses', () => {
  const { manager, c1, c2 } = setup();
  const run = manager.createRun({ caseIds: [c1.id, c2.id] });

  let updated = manager.recordStepResult(run.id, c1.id, 's1', 'passed', { note: 'fine', executor: 'tester' });
  assert.equal(updated.status, 'in-progress');
  assert.equal(deriveCaseStatus(updated.cases[0]!.steps, updated.executions[c1.id]), 'pending');

  updated = manager.recordStepResult(run.id, c1.id, 's2', 'failed', { note: 'bad output' });
  assert.equal(deriveCaseStatus(updated.cases[0]!.steps, updated.executions[c1.id]), 'failed');
  assert.equal(updated.executions[c1.id]!.executor, 'tester');

  updated = manager.recordCaseResult(run.id, c2.id, 'skipped', { note: 'not applicable' });
  assert.equal(updated.status, 'completed');
  assert.ok(updated.finishedAt);
  const summary = summarizeRun(updated);
  assert.deepEqual(summary.counts, { pending: 0, passed: 0, failed: 1, blocked: 0, skipped: 1 });
  // Step-level progress (AL-24): every recorded step is terminal here.
  assert.equal(summary.totalSteps, 3);
  assert.equal(summary.terminalSteps, 3);

  const onDisk = JSON.parse(readFileSync(join(manager.projectRoot, '.casemanager', 'runs', `${run.id}.json`), 'utf8')) as typeof updated;
  assert.deepEqual(onDisk, updated);
});

test('summarizeRun step counts track partial progress; formatStepProgress renders the bar (AL-24)', () => {
  const { manager, c1, c2 } = setup();
  const run = manager.createRun({ caseIds: [c1.id, c2.id] });

  let summary = summarizeRun(run);
  assert.equal(summary.totalSteps, 3);
  assert.equal(summary.terminalSteps, 0);

  // One of c1's two steps passed: the case still derives pending, but the
  // step fraction already moved - the gap AL-24 exists to close.
  const updated = manager.recordStepResult(run.id, c1.id, 's1', 'passed', { note: 'one down' });
  summary = summarizeRun(updated);
  assert.equal(summary.counts.pending, 2);
  assert.equal(summary.terminalSteps, 1);

  // A skipped step is terminal too.
  const skipped = manager.recordStepResult(run.id, c1.id, 's2', 'skipped');
  assert.equal(summarizeRun(skipped).terminalSteps, 2);

  assert.equal(formatStepProgress(9, 15), '██████---- 60% - 9/15 steps');
  assert.equal(formatStepProgress(0, 3), '---------- 0% - 0/3 steps');
  assert.equal(formatStepProgress(3, 3), '██████████ 100% - 3/3 steps');
  assert.equal(formatStepProgress(1, 3, 4), '█--- 33% - 1/3 steps');
  // No bar cells keeps only the fraction (compact layouts).
  assert.equal(formatStepProgress(9, 15, 0), '60% - 9/15 steps');
});

test('unknown step or case in a run is rejected', () => {
  const { manager, c1 } = setup();
  const run = manager.createRun({ caseIds: [c1.id] });
  assert.throws(() => manager.recordStepResult(run.id, c1.id, 's99', 'passed'), /does not exist/);
  assert.throws(() => manager.recordStepResult(run.id, 'other-case', 's1', 'passed'), /not part of run/);
});

test('finishRun completes a run with pending cases; a later record reopens it', () => {
  const { manager, c1 } = setup();
  const run = manager.createRun({ caseIds: [c1.id] });
  const finished = manager.finishRun(run.id);
  assert.equal(finished.status, 'completed');
  const reopened = manager.recordStepResult(run.id, c1.id, 's1', 'passed');
  assert.equal(reopened.status, 'in-progress');
  assert.equal(reopened.finishedAt, null);
});

test('runStepCommand without confirm returns a preview and spawns nothing', async () => {
  const { dir, manager } = setup();
  const marker = join(dir, 'marker.txt');
  const c = manager.createCase({
    title: 'Marker case',
    steps: [{ action: 'Write marker', command: `node -e "require('fs').writeFileSync('marker.txt','x')"` }],
  });
  const run = manager.createRun({ caseIds: [c.id] });

  const preview = await manager.runStepCommand(run.id, c.id, 's1', { confirm: false });
  assert.equal(preview.requiresConfirmation, true);
  assert.ok(!existsSync(marker), 'marker file must not be created without confirmation');

  const done = await manager.runStepCommand(run.id, c.id, 's1', { confirm: true, executor: 'tester' });
  assert.equal(done.requiresConfirmation, false);
  if (!done.requiresConfirmation) {
    assert.equal(done.commandRun.exitCode, 0);
    assert.equal(done.commandRun.confirmed, true);
  }
  assert.ok(existsSync(marker), 'marker file must exist after a confirmed run');

  const reloaded = manager.getRun(run.id);
  assert.ok(reloaded.executions[c.id]!.steps['s1']!.commandRun);
  // Running a command does not auto-mark the step.
  assert.equal(reloaded.executions[c.id]!.steps['s1']!.status, 'pending');
});

test('runStepCommand rejects steps without a command', async () => {
  const { manager, c2 } = setup();
  const run = manager.createRun({ caseIds: [c2.id] });
  await assert.rejects(() => manager.runStepCommand(run.id, c2.id, 's1', { confirm: true }), /has no command/);
});

test('getSummary aggregates cases, suites and the last run', () => {
  const { manager, c1, c2 } = setup();
  const run = manager.createRun({ caseIds: [c1.id, c2.id] });
  manager.recordCaseResult(run.id, c1.id, 'passed');
  const summary = manager.getSummary();
  assert.ok(summary.totalCases >= 3);
  assert.equal(summary.suites['auth'], 1);
  assert.equal(summary.totalRuns, 1);
  assert.equal(summary.lastRun!.runId, run.id);
  assert.equal(summary.lastRun!.counts.passed, 1);
  assert.equal(summary.lastRun!.status, 'in-progress');
});

test('duplicateRun copies the stored snapshots as a fresh pending run with no executions', () => {
  const { manager, c1, c2 } = setup();
  const run = manager.createRun({ title: 'Original', caseIds: [c1.id, c2.id] });
  manager.recordStepResult(run.id, c1.id, 's1', 'passed');

  // The source snapshot must survive later case edits and deletes.
  manager.updateCase(c1.id, { title: 'Alpha case RENAMED', steps: [{ action: 'Totally different' }] });
  manager.deleteCase(c2.id);

  const copy = manager.duplicateRun(run.id);
  assert.notEqual(copy.id, run.id);
  assert.equal(copy.title, 'Original (copy)');
  assert.equal(copy.status, 'pending');
  assert.equal(copy.finishedAt, null);
  assert.deepEqual(copy.executions, {});
  assert.deepEqual(copy.cases, manager.getRun(run.id).cases);
  assert.equal(copy.cases[0]!.titleSnapshot, 'Alpha case');
  assert.equal(copy.cases[1]!.caseId, c2.id);

  const named = manager.duplicateRun(run.id, { title: 'Custom copy title' });
  assert.equal(named.title, 'Custom copy title');

  assert.throws(() => manager.duplicateRun('missing-run'), /not found/);
});

test('pending resets a step or a whole case back to unmarked', () => {
  const { manager, c1 } = setup();
  const run = manager.createRun({ title: 'Reset check', caseIds: [c1.id] });

  manager.recordCaseResult(run.id, c1.id, 'failed', { note: 'case note', executor: 'tester' });

  // Step reset: only that step goes; case note/executor stay, other step stays failed.
  let updated = manager.recordStepResult(run.id, c1.id, 's1', 'pending');
  assert.equal(updated.executions[c1.id]?.steps['s1'], undefined);
  assert.equal(updated.executions[c1.id]?.steps['s2']?.status, 'failed');
  assert.equal(updated.executions[c1.id]?.note, 'case note');
  // s2 is still failed, and failed dominates derivation - so the case (and the
  // single-case run) stay failed/completed until s2 is reset too.
  assert.equal(updated.status, 'completed');

  // Case reset: the whole execution record goes, and the run reopens to pending.
  updated = manager.recordCaseResult(run.id, c1.id, 'pending');
  assert.equal(updated.executions[c1.id], undefined);
  assert.equal(updated.status, 'pending');
  assert.equal(updated.finishedAt, null);
  assert.equal(summarizeRun(updated).counts.pending, 1);

  assert.throws(() => manager.recordStepResult(run.id, c1.id, 's99', 'pending'), /does not exist/);
});

test('run lock: a held lock fails the mark with a retryable error after the timeout', () => {
  const { dir, c1 } = setup();
  const manager = new CaseManager(dir, { timeoutMs: 200, staleMs: 60000 });
  const run = manager.createRun({ caseIds: [c1.id] });
  const lockPath = join(dir, '.casemanager', 'runs', `${run.id}.json.lock`);
  writeFileSync(lockPath, 'held\n');
  try {
    assert.throws(() => manager.recordStepResult(run.id, c1.id, 's1', 'passed'), /locked by another/);
  } finally {
    rmSync(lockPath, { force: true });
  }
  assert.equal(manager.getRun(run.id).executions[c1.id], undefined);
});

test('run lock: a stale lock (crashed holder) is taken over', () => {
  const { dir, c1 } = setup();
  const manager = new CaseManager(dir, { timeoutMs: 3000, staleMs: 100 });
  const run = manager.createRun({ caseIds: [c1.id] });
  const lockPath = join(dir, '.casemanager', 'runs', `${run.id}.json.lock`);
  writeFileSync(lockPath, 'stale\n');
  const past = new Date(Date.now() - 60000);
  utimesSync(lockPath, past, past);

  const updated = manager.recordStepResult(run.id, c1.id, 's1', 'passed');
  assert.equal(updated.executions[c1.id]?.steps['s1']?.status, 'passed');
  assert.ok(!existsSync(lockPath), 'lock is released after the operation');
});

test('run lock: a concurrent holder blocks the mark, which then succeeds without losing updates', async () => {
  const { dir, c1 } = setup();
  const manager = new CaseManager(dir, { timeoutMs: 5000, staleMs: 60000 });
  const run = manager.createRun({ caseIds: [c1.id] });
  const lockPath = join(dir, '.casemanager', 'runs', `${run.id}.json.lock`);
  const readyPath = join(dir, 'lock-ready.txt');
  const script =
    "const fs=require('fs');fs.writeFileSync(process.argv[1],'held');fs.writeFileSync(process.argv[2],'ready');" +
    "setTimeout(()=>{try{fs.unlinkSync(process.argv[1])}catch{}},600);";
  const child = spawn(process.execPath, ['-e', script, lockPath, readyPath], { stdio: 'ignore' });
  try {
    const deadline = Date.now() + 5000;
    while (!existsSync(readyPath)) {
      if (Date.now() > deadline) throw new Error('lock-holder child never became ready');
      await new Promise((r) => setTimeout(r, 25));
    }
    const started = Date.now();
    const updated = manager.recordStepResult(run.id, c1.id, 's1', 'passed');
    assert.ok(Date.now() - started >= 300, 'mark waited for the held lock instead of failing or overwriting');
    assert.equal(updated.executions[c1.id]?.steps['s1']?.status, 'passed');
    assert.ok(!existsSync(lockPath));
  } finally {
    child.kill();
  }
});

test('preconditions: run snapshots case items, edits do not rewrite it, duplicate copies items unchecked (AL-14)', () => {
  const { manager } = setup();
  const c = manager.createCase({
    title: 'Guarded case',
    preconditions: ['Server is up', { id: 'acct', text: 'Test account exists' }],
    steps: [{ action: 'Do it', command: `node -e "console.log('guarded ran')"` }],
  });
  const run = manager.createRun({ title: 'Guarded run', caseIds: [c.id], preconditions: ['Build 42 deployed', 'Env is staging'] });
  assert.deepEqual(run.preconditions, [
    { id: 'p1', text: 'Build 42 deployed' },
    { id: 'p2', text: 'Env is staging' },
  ]);
  assert.deepEqual(run.cases[0]!.preconditions, [
    { id: 'p1', text: 'Server is up' },
    { id: 'acct', text: 'Test account exists' },
  ]);

  manager.setCasePreconditionChecked(run.id, c.id, 'p1', true, { executor: 'tester' });
  manager.setRunPreconditionChecked(run.id, 'p1', true, { executor: 'tester' });
  // Editing the case definition must not rewrite the snapshot.
  manager.updateCase(c.id, { title: 'Guarded case', preconditions: 'Completely different now', steps: [{ action: 'Do other' }] });
  const reloaded = manager.getRun(run.id);
  assert.equal(reloaded.cases[0]!.preconditions![0]!.text, 'Server is up');

  const copy = manager.duplicateRun(run.id);
  assert.deepEqual(copy.cases[0]!.preconditions, reloaded.cases[0]!.preconditions);
  assert.deepEqual(copy.preconditions, reloaded.preconditions);
  assert.deepEqual(copy.executions, {});
  assert.equal(copy.preconditionChecks, undefined);
});

test('preconditions: checking persists who/when per run and case, unchecking clears, unknown ids throw (AL-14)', () => {
  const { manager } = setup();
  const c = manager.createCase({
    title: 'Checked case',
    preconditions: ['Server is up'],
    steps: [{ action: 'Do it' }],
  });
  const run = manager.createRun({ caseIds: [c.id], preconditions: ['Build deployed'] });

  const checkedCase = manager.setCasePreconditionChecked(run.id, c.id, 'p1', true, { executor: 'alice' });
  const caseCheck = checkedCase.executions[c.id]!.preconditions!.p1!;
  assert.equal(caseCheck.checkedBy, 'alice');
  assert.ok(caseCheck.checkedAt);
  // Checking preconditions alone does not mark steps or flip the run status.
  assert.deepEqual(checkedCase.executions[c.id]!.steps, {});
  assert.equal(checkedCase.status, 'pending');

  const checkedRun = manager.setRunPreconditionChecked(run.id, 'p1', true, { executor: 'bob' });
  assert.equal(checkedRun.preconditionChecks!.p1!.checkedBy, 'bob');
  assert.equal(manager.getRun(run.id).preconditionChecks!.p1!.checkedBy, 'bob');
  assert.equal(manager.getRun(run.id).executions[c.id]!.preconditions!.p1!.checkedBy, 'alice');

  const unchecked = manager.setRunPreconditionChecked(run.id, 'p1', false);
  assert.equal(unchecked.preconditionChecks!.p1, undefined);
  const uncheckedCase = manager.setCasePreconditionChecked(run.id, c.id, 'p1', false);
  assert.equal(uncheckedCase.executions[c.id]!.preconditions!.p1, undefined);

  assert.throws(() => manager.setCasePreconditionChecked(run.id, c.id, 'nope', true), /does not exist/);
  assert.throws(() => manager.setRunPreconditionChecked(run.id, 'nope', true), /does not exist/);
  assert.throws(() => manager.setCasePreconditionChecked(run.id, 'other-case', 'p1', true), /not part of run/);
  assert.throws(
    () => manager.createRun({ caseIds: [c.id], preconditions: [{ id: 'p1', text: 'a' }, { id: 'p1', text: 'b' }] }),
    /Duplicate precondition id/,
  );
});

test('preconditions: step commands are gated until checked, manual marking is not, case reset clears checks (AL-14)', async () => {
  const { manager } = setup();
  const c = manager.createCase({
    title: 'Command gate case',
    preconditions: ['Server is up'],
    steps: [
      { action: 'Manual step' },
      { action: 'Command step', command: `node -e "console.log('gate ran')"` },
    ],
  });
  const run = manager.createRun({ caseIds: [c.id], preconditions: ['Build deployed'] });

  // Manual marking works with unchecked preconditions (commands-only gate).
  const marked = manager.recordStepResult(run.id, c.id, 's1', 'passed');
  assert.equal(marked.executions[c.id]!.steps.s1!.status, 'passed');

  // Neither preview nor confirmed execution runs while anything is unchecked.
  await assert.rejects(() => manager.runStepCommand(run.id, c.id, 's2', { confirm: false }), /unchecked precondition/);
  await assert.rejects(() => manager.runStepCommand(run.id, c.id, 's2', { confirm: true }), /Server is up/);
  assert.equal(manager.getRun(run.id).executions[c.id]!.steps.s2, undefined);

  // Case checked but run-level still unchecked: still gated, naming the run item.
  manager.setCasePreconditionChecked(run.id, c.id, 'p1', true);
  await assert.rejects(() => manager.runStepCommand(run.id, c.id, 's2', { confirm: true }), /Build deployed/);

  manager.setRunPreconditionChecked(run.id, 'p1', true);
  const done = await manager.runStepCommand(run.id, c.id, 's2', { confirm: true });
  assert.equal(done.requiresConfirmation, false);

  // A whole-case reset clears the case checks (and steps), so commands gate again.
  manager.recordCaseResult(run.id, c.id, 'pending');
  // Run-level check survives a case reset; the case item is what blocks now.
  await assert.rejects(() => manager.runStepCommand(run.id, c.id, 's2', { confirm: true }), /Server is up/);
});

test('preconditions: an old run file without precondition fields still loads and runs commands (AL-14)', async () => {
  const { dir, manager } = setup();
  const c = manager.createCase({
    title: 'Old run case',
    preconditions: ['Server is up'],
    steps: [{ action: 'Echo', command: `node -e "console.log('old ran')"` }],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  const path = join(dir, '.casemanager', 'runs', `${run.id}.json`);
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  delete raw.preconditions;
  delete raw.preconditionChecks;
  for (const snap of raw.cases as Record<string, unknown>[]) delete snap.preconditions;
  writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8');

  const reloaded = manager.getRun(run.id);
  assert.equal(reloaded.cases[0]!.preconditions, undefined);
  const done = await manager.runStepCommand(run.id, c.id, 's1', { confirm: true });
  assert.equal(done.requiresConfirmation, false);
});

test('waitForRunCompletion resolves when the last mark lands during the wait, and times out cleanly', async () => {
  const { manager, c1, c2 } = setup();
  const run = manager.createRun({ caseIds: [c1.id, c2.id] });

  const waiting = manager.waitForRunCompletion(run.id, { pollMs: 20, timeoutMs: 5000 });
  await new Promise((r) => setTimeout(r, 80));
  manager.recordCaseResult(run.id, c1.id, 'passed');
  await new Promise((r) => setTimeout(r, 60));
  manager.recordCaseResult(run.id, c2.id, 'failed');

  const done = await waiting;
  assert.equal(done.run.status, 'completed');
  assert.equal(done.summary.counts.passed, 1);
  assert.equal(done.summary.counts.failed, 1);

  // Already-completed runs resolve immediately.
  const again = await manager.waitForRunCompletion(run.id, { timeoutMs: 10 });
  assert.equal(again.run.id, run.id);

  // A pending run times out with ETIMEDOUT.
  const pendingRun = manager.createRun({ caseIds: [c1.id] });
  await assert.rejects(
    manager.waitForRunCompletion(pendingRun.id, { pollMs: 10, timeoutMs: 120 }),
    (err: unknown) => (err as NodeJS.ErrnoException).code === 'ETIMEDOUT',
  );
});
