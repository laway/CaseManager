import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';
import type { TestRun } from '../src/core/types.ts';

const cli = join(import.meta.dirname, '..', 'dist', 'cli', 'main.js');

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-timing-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Timing case',
    suite: 'timing',
    steps: [{ action: 'first' }, { action: 'second' }],
  });
  return { dir, manager, caseId: c.id };
}

function assertDurationMatches(timing: NonNullable<TestRun['timing']>): void {
  assert.ok(timing.startedAt);
  assert.ok(timing.finishedAt);
  assert.equal(timing.durationMs, Date.parse(timing.finishedAt) - Date.parse(timing.startedAt));
}

test('execution timing: automatic start on first mark and stop on terminal step, case and run', async () => {
  const { manager, caseId } = setup();
  const run = manager.createRun({ caseIds: [caseId] });
  assert.equal(run.timing, undefined);

  let updated = manager.recordStepResult(run.id, caseId, 's1', 'passed');
  const step1 = updated.executions[caseId]!.steps['s1']!;
  assert.ok(step1.timing);
  assertDurationMatches(step1.timing);
  assert.equal(updated.executions[caseId]!.timing!.finishedAt, null);
  assert.equal(updated.timing!.finishedAt, null);
  assert.equal(updated.status, 'in-progress');

  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
  updated = manager.recordStepResult(run.id, caseId, 's2', 'passed');
  const step2 = updated.executions[caseId]!.steps['s2']!;
  assertDurationMatches(step2.timing!);
  assert.equal(step2.timing!.startedAt, step1.timing!.finishedAt, 'manual steps chain from the previous step finish');
  assert.ok(step2.timing!.durationMs! >= 4, 'second manual step records the time since the first step finished');
  assertDurationMatches(updated.executions[caseId]!.timing!);
  assertDurationMatches(updated.timing!);
  assert.equal(updated.status, 'completed');
  assert.ok(updated.executions[caseId]!.timing!.durationMs! >= step1.timing!.durationMs!);

  const firstFinish = step1.timing!.finishedAt;
  const firstDuration = step1.timing!.durationMs;
  updated = manager.recordStepResult(run.id, caseId, 's1', 'failed');
  assert.equal(updated.executions[caseId]!.steps['s1']!.timing!.finishedAt, firstFinish);
  assert.equal(updated.executions[caseId]!.steps['s1']!.timing!.durationMs, firstDuration);
});

test('execution timing: command runs start timers, resets drop or reopen them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-timing-command-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Command timing case',
    suite: 'timing',
    steps: [{ action: 'run it', command: `node -e "console.log('timing-ok')"` }],
  });
  const run = manager.createRun({ caseIds: [c.id] });

  const outcome = await manager.runStepCommand(run.id, c.id, 's1', { confirm: true });
  assert.equal(outcome.requiresConfirmation, false);
  if (outcome.requiresConfirmation !== false) return;
  let updated = outcome.run;
  assert.equal(updated.executions[c.id]!.steps['s1']!.timing!.finishedAt, null);
  assert.equal(updated.executions[c.id]!.timing!.finishedAt, null);
  assert.equal(updated.timing!.finishedAt, null);
  assert.ok(Date.parse(updated.executions[c.id]!.steps['s1']!.timing!.startedAt) <= Date.parse(outcome.commandRun.ranAt));

  updated = manager.recordStepResult(run.id, c.id, 's1', 'passed');
  assert.equal(updated.status, 'completed');
  assert.ok(updated.executions[c.id]!.steps['s1']!.timing!.finishedAt);
  assert.ok(updated.executions[c.id]!.steps['s1']!.timing!.durationMs! >= outcome.commandRun.durationMs, 'step timing includes the command runtime');
  assert.ok(updated.executions[c.id]!.timing!.finishedAt);
  assert.ok(updated.timing!.finishedAt);

  updated = manager.recordStepResult(run.id, c.id, 's1', 'pending');
  assert.equal(updated.executions[c.id]!.steps['s1'], undefined);
  assert.equal(updated.executions[c.id]!.timing!.finishedAt, null);
  assert.equal(updated.timing!.finishedAt, null);
  assert.equal(updated.status, 'in-progress');

  updated = manager.recordStepResult(run.id, c.id, 's1', 'passed');
  assert.equal(updated.status, 'completed');
  updated = manager.recordCaseResult(run.id, c.id, 'pending');
  assert.equal(updated.executions[c.id], undefined);
  assert.equal(updated.timing, undefined);
  assert.equal(updated.status, 'pending');
});

test('execution timing: manual steps chain from the previous step finish', async () => {
  const { manager, caseId } = setup();
  const run = manager.createRun({ caseIds: [caseId] });
  let updated = manager.recordStepResult(run.id, caseId, 's1', 'passed');
  const step1 = updated.executions[caseId]!.steps['s1']!.timing!;
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 15));
  updated = manager.recordStepResult(run.id, caseId, 's2', 'passed');
  const step2 = updated.executions[caseId]!.steps['s2']!.timing!;
  assert.equal(step2.startedAt, step1.finishedAt);
  assert.ok(step2.durationMs! >= 10);
  assertDurationMatches(step2);
  assert.ok(updated.executions[caseId]!.timing!.durationMs! >= step2.durationMs!);
});

test('execution timing: explicit start/stop overrides and errors', () => {
  const { manager, caseId } = setup();
  const run = manager.createRun({ caseIds: [caseId] });

  assert.throws(() => manager.stopRunTiming(run.id), /has not been started/);
  assert.throws(() => manager.stopCaseTiming(run.id, caseId), /has not been started/);
  assert.throws(() => manager.stopStepTiming(run.id, caseId, 's1'), /has not been started/);

  let updated = manager.startStepTiming(run.id, caseId, 's1');
  assert.equal(updated.status, 'in-progress');
  assert.ok(updated.executions[caseId]!.steps['s1']!.timing);
  assert.equal(updated.executions[caseId]!.steps['s1']!.timing!.finishedAt, null);
  assert.ok(updated.executions[caseId]!.timing);
  assert.ok(updated.timing);

  updated = manager.stopStepTiming(run.id, caseId, 's1');
  const stopped = updated.executions[caseId]!.steps['s1']!.timing!;
  assert.ok(stopped.finishedAt);
  assertDurationMatches(stopped);
  const again = manager.stopStepTiming(run.id, caseId, 's1');
  assert.equal(again.executions[caseId]!.steps['s1']!.timing!.finishedAt, stopped.finishedAt, 'stop is idempotent');

  updated = manager.stopCaseTiming(run.id, caseId);
  assert.ok(updated.executions[caseId]!.timing!.finishedAt);
  updated = manager.stopRunTiming(run.id);
  assert.ok(updated.timing!.finishedAt);
  assertDurationMatches(updated.timing!);

  const restarted = manager.startStepTiming(run.id, caseId, 's1');
  assert.equal(restarted.executions[caseId]!.steps['s1']!.timing!.finishedAt, null);
  assert.equal(restarted.executions[caseId]!.steps['s1']!.timing!.durationMs, null);
});

test('run statistics: timing aggregates over stopped timings and per-case last duration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-timing-stats-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Stats timed case',
    suite: 'timing',
    steps: [{ action: 'first' }, { action: 'second' }],
  });
  const runA = manager.createRun({ caseIds: [c.id] });
  const runB = manager.createRun({ caseIds: [c.id] });
  const patch = (runId: string, createdAt: string, runMs: number, caseMs: number, stepMs: number) => {
    const file = join(dir, '.casemanager', 'runs', `${runId}.json`);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as TestRun;
    parsed.createdAt = createdAt;
    parsed.status = 'completed';
    parsed.timing = { startedAt: '2026-01-01T00:00:00.000Z', finishedAt: new Date(Date.parse('2026-01-01T00:00:00.000Z') + runMs).toISOString(), durationMs: runMs };
    parsed.executions[c.id] = {
      note: '',
      executor: '',
      timing: { startedAt: '2026-01-01T00:00:00.000Z', finishedAt: new Date(Date.parse('2026-01-01T00:00:00.000Z') + caseMs).toISOString(), durationMs: caseMs },
      steps: {
        s1: {
          status: 'passed',
          note: '',
          timing: { startedAt: '2026-01-01T00:00:00.000Z', finishedAt: new Date(Date.parse('2026-01-01T00:00:00.000Z') + stepMs).toISOString(), durationMs: stepMs },
        },
        s2: { status: 'passed', note: '' },
      },
    };
    writeFileSync(file, JSON.stringify(parsed, null, 2));
  };
  patch(runA.id, '2026-01-01T00:00:00.000Z', 1000, 800, 300);
  patch(runB.id, '2026-01-02T00:00:00.000Z', 2000, 1600, 600);

  const stats = manager.getRunStatistics();
  assert.deepEqual(stats.timing.runs, { samples: 2, totalMs: 3000, averageMs: 1500, minMs: 1000, maxMs: 2000 });
  assert.deepEqual(stats.timing.cases, { samples: 2, totalMs: 2400, averageMs: 1200, minMs: 800, maxMs: 1600 });
  assert.deepEqual(stats.timing.steps, { samples: 2, totalMs: 900, averageMs: 450, minMs: 300, maxMs: 600 });
  const entry = stats.perCase.find((p) => p.caseId === c.id)!;
  assert.equal(entry.timing.samples, 2);
  assert.equal(entry.timing.averageMs, 1200);
  assert.equal(entry.timing.minMs, 800);
  assert.equal(entry.timing.maxMs, 1600);
  assert.equal(entry.timing.lastDurationMs, 1600);
});

test('CLI: timing start/stop commands and timing in run show/stats', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-timing-cli-'));
  const runCli = (args: string[]) => spawnSync(process.execPath, [cli, '--project', dir, ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(runCli(['init']).status, 0);
  const createdCase = runCli(['case', 'create', '--title', 'CLI timing case', '--suite', 'timing', '--step', 'one', '--json']);
  assert.equal(createdCase.status, 0, createdCase.stderr);
  const caseId = (JSON.parse(createdCase.stdout) as { id: string }).id;
  const createdRun = runCli(['run', 'create', '--case', caseId, '--json']);
  assert.equal(createdRun.status, 0, createdRun.stderr);
  const runId = (JSON.parse(createdRun.stdout) as { id: string }).id;

  const bad = runCli(['timing', 'start', runId, '--step', 's1']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /--step requires --case/);

  const startStep = runCli(['timing', 'start', runId, '--case', caseId, '--step', 's1', '--json']);
  assert.equal(startStep.status, 0, startStep.stderr);
  const started = JSON.parse(startStep.stdout) as TestRun;
  assert.ok(started.executions[caseId]!.steps['s1']!.timing);
  assert.equal(started.executions[caseId]!.steps['s1']!.timing!.finishedAt, null);

  const stopStep = runCli(['timing', 'stop', runId, '--case', caseId, '--step', 's1', '--json']);
  assert.equal(stopStep.status, 0, stopStep.stderr);
  const stopped = JSON.parse(stopStep.stdout) as TestRun;
  assert.ok(stopped.executions[caseId]!.steps['s1']!.timing!.finishedAt);
  assert.equal(stopped.executions[caseId]!.timing!.finishedAt, null);
  assert.equal(stopped.timing!.finishedAt, null);

  const stopCase = runCli(['timing', 'stop', runId, '--case', caseId, '--json']);
  assert.equal(stopCase.status, 0, stopCase.stderr);
  assert.ok((JSON.parse(stopCase.stdout) as TestRun).executions[caseId]!.timing!.finishedAt);
  const stopRun = runCli(['timing', 'stop', runId]);
  assert.equal(stopRun.status, 0, stopRun.stderr);
  assert.match(stopRun.stdout, /Stopped timing for run/);

  const startedRun = runCli(['timing', 'start', runId, '--json']);
  assert.equal(startedRun.status, 0, startedRun.stderr);
  assert.equal((JSON.parse(startedRun.stdout) as TestRun).timing!.finishedAt, null);

  const shown = runCli(['run', 'show', runId]);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /Time:/);
  assert.match(shown.stdout, /time /);
  assert.match(shown.stdout, /s1: /);
  const stats = runCli(['run', 'stats']);
  assert.equal(stats.status, 0, stats.stderr);
  assert.match(stats.stdout, /Timing runs:/);
  assert.match(stats.stdout, /Timing cases:/);
  assert.match(stats.stdout, /Timing steps:/);
});
