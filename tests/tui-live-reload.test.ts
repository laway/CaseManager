import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { render } from 'ink';
import { App, formatChangeLine, toastTextForChanges } from '../src/tui/app.tsx';
import { CaseManager, diffCases, diffRun, diffRunsList, type RunSummary } from '../src/core/manager.ts';
import type { TestCase, TestRun } from '../src/core/types.ts';

// The TUI's passive update check must not reach the network during tests.
process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

function seedProject() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-live-reload-test-'));
  const { manager, sampleCase } = CaseManager.initProject(dir);
  return { dir, manager, sampleCase };
}

async function startApp(manager: CaseManager) {
  const stdout = new PassThrough() as PassThrough & { columns: number; rows: number; isTTY: boolean };
  stdout.columns = 110;
  stdout.rows = 35;
  stdout.isTTY = true;
  let captured = '';
  stdout.on('data', (chunk: Buffer) => {
    captured += chunk.toString();
  });
  const stdin = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (mode: boolean) => unknown; setEncoding: (enc: string) => unknown };
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;

  const instance = render(React.createElement(App, { manager }), {
    stdout: stdout as never,
    stdin: stdin as never,
    patchConsole: false,
    exitOnCtrlC: false,
  });

  const mark = () => captured.length;
  async function waitFrom(from: number, needle: string, description: string): Promise<void> {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (stripAnsi(captured.slice(from)).includes(needle)) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(
      `Timed out waiting for: ${description}. Last frame:\n${stripAnsi(captured).split('\n').slice(-15).join('\n')}`,
    );
  }
  async function sendAndWait(input: string, needle: string, description: string): Promise<void> {
    const at = mark();
    stdin.write(input);
    await waitFrom(at, needle, description);
  }
  async function stop(): Promise<void> {
    stdin.write('q');
    const exited = await Promise.race([
      instance.waitUntilExit().then(() => true),
      new Promise<false>((r) => {
        const timer = setTimeout(() => r(false), 3000);
        timer.unref();
      }),
    ]);
    if (!exited) instance.unmount();
  }
  const slice = (from: number): string => stripAnsi(captured.slice(from));
  return { instance, mark, slice, waitFrom, sendAndWait, stop };
}

function summary(runId: string, title: string): RunSummary {
  return {
    runId,
    title,
    status: 'pending',
    totalCases: 1,
    counts: { pending: 1, passed: 0, failed: 0, blocked: 0, skipped: 0 },
    totalSteps: 1,
    terminalSteps: 0,
  };
}

test('AL-31 diffRun: step status, note and command evidence, case status, reset, no-change', () => {
  const { manager } = seedProject();
  const c = manager.createCase({
    title: 'Diff case',
    steps: [{ action: 'Step one' }, { action: 'Step two', command: `node -e "1"` }],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  const before: TestRun = structuredClone(run);

  const after: TestRun = structuredClone(run);
  after.executions[c.id] = {
    note: 'case note text',
    executor: 'alex',
    steps: {
      s2: {
        status: 'passed',
        note: 'looked fine',
        commandRun: {
          command: `node -e "1"`,
          exitCode: 0,
          durationMs: 3,
          timedOut: false,
          outputTruncated: false,
          output: '',
          confirmed: true,
          ranAt: '2026-12-14T00:00:00.000Z',
        },
      },
    },
  };
  assert.deepEqual(diffRun(before, after), [
    { kind: 'step-status', caseId: c.id, stepId: 's2', from: 'pending', to: 'passed', executor: 'alex' },
    { kind: 'step-note', caseId: c.id, stepId: 's2', executor: 'alex' },
    { kind: 'command-run', caseId: c.id, stepId: 's2', exitCode: 0, executor: 'alex' },
    { kind: 'case-note', caseId: c.id, executor: 'alex' },
  ]);

  // Both steps terminal: the derived case status flips too, listed last.
  const passedWhole: TestRun = structuredClone(after);
  passedWhole.executions[c.id]!.steps['s1'] = { status: 'failed', note: '' };
  const wholeChanges = diffRun(before, passedWhole);
  assert.deepEqual(wholeChanges[wholeChanges.length - 1], {
    kind: 'case-status',
    caseId: c.id,
    from: 'pending',
    to: 'failed',
    executor: 'alex',
  });

  // A reset clears the execution: statuses fall back to pending and no
  // executor is recorded any more.
  const resetChanges = diffRun(passedWhole, before);
  assert.ok(resetChanges.length > 0 && resetChanges.every((ch) => ch.kind === 'step-status' || ch.kind === 'case-status'));
  assert.ok(resetChanges.every((ch) => ch.executor === undefined), 'cleared executions carry no executor to attribute');

  assert.deepEqual(diffRun(before, structuredClone(before)), []);
  assert.deepEqual(diffRun(null, after), []);
  assert.deepEqual(diffRun(before, null), []);
  assert.deepEqual(diffRun(before, { ...structuredClone(after), id: 'another-run' }), []);
});

test('AL-31 diffRunsList/diffCases and toast wording', () => {
  assert.deepEqual(diffRunsList([summary('r1', 'One')], [summary('r2', 'Two'), summary('r1', 'One')]), [
    { kind: 'run-added', runId: 'r2', title: 'Two' },
  ]);
  assert.deepEqual(diffRunsList([summary('r1', 'One'), summary('r2', 'Two')], [summary('r1', 'One')]), [
    { kind: 'run-deleted', runId: 'r2', title: 'Two' },
  ]);

  const { manager } = seedProject();
  const a = manager.createCase({ title: 'Edited case', steps: [{ action: 'x' }] });
  const b = manager.createCase({ title: 'Going away', steps: [{ action: 'y' }] });
  const editedA: TestCase = { ...structuredClone(a), title: 'Edited case v2' };
  const added: TestCase = { ...structuredClone(b), id: 'brand-new-case', title: 'Brand new' };
  assert.deepEqual(diffCases([a, b], [editedA, added]), [
    { kind: 'case-edited', caseId: a.id },
    { kind: 'case-added', caseId: 'brand-new-case' },
    { kind: 'case-deleted', caseId: b.id },
  ]);

  assert.equal(
    formatChangeLine({ kind: 'step-status', caseId: 'login-works', stepId: 's2', from: 'pending', to: 'passed', executor: 'alex' }),
    '[PASS] login-works s2 marked by alex - just now',
  );
  assert.equal(
    formatChangeLine({ kind: 'step-status', caseId: 'login-works', stepId: 's2', from: 'pending', to: 'passed' }),
    '[PASS] login-works s2 changed externally - just now',
  );
  assert.equal(
    formatChangeLine({ kind: 'command-run', caseId: 'login-works', stepId: 's2', exitCode: 0, executor: 'alex' }),
    '[CMD] login-works s2 command run exit=0 by alex - just now',
  );
  assert.equal(formatChangeLine({ kind: 'run-added', runId: 'run-123', title: 'T' }), 'run added run-123 - just now');
  assert.equal(formatChangeLine({ kind: 'case-edited', caseId: 'login-works' }), 'case login-works changed externally - just now');
  // A whole-case verdict leads the burst, the rest aggregate.
  assert.equal(
    toastTextForChanges([
      { kind: 'step-status', caseId: 'login-works', stepId: 's1', from: 'pending', to: 'passed', executor: 'alex' },
      { kind: 'step-status', caseId: 'login-works', stepId: 's2', from: 'pending', to: 'passed', executor: 'alex' },
      { kind: 'case-status', caseId: 'login-works', from: 'pending', to: 'passed', executor: 'alex' },
    ]),
    '[PASS] login-works marked by alex - just now (+2 more changes)',
  );
});

test('AL-31 TUI: an external step mark toasts by executor, and the step cursor follows its step id across an insertion', async () => {
  const { dir, manager } = seedProject();
  const c = manager.createCase({
    title: 'Live reload case',
    steps: [{ action: 'First live step' }, { action: 'Second live step' }],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  const app = await startApp(manager);
  try {
    await app.sendAndWait('\r', '(of 1)', 'run cases screen');
    await app.sendAndWait('\r', 'First live step', 'case detail screen');

    // External mark (another terminal/agent writing the same files): the
    // open detail screen reloads and toasts who the file says did it.
    let at = app.mark();
    manager.recordStepResult(run.id, c.id, 's2', 'passed', { executor: 'alex' });
    await app.waitFrom(at, `[PASS] ${c.id} s2 marked by alex - just now`, 'toast for the external step mark');

    // Move the cursor to s2, then insert a step ahead of it in the run file:
    // identity resolution must keep the cursor on s2, not on index 1 (now s1).
    await app.sendAndWait('\x1b[B', '> + [PASS] s2', 'cursor on s2');
    const runFile = join(dir, '.casemanager', 'runs', `${run.id}.json`);
    const parsed = JSON.parse(readFileSync(runFile, 'utf8')) as TestRun;
    parsed.cases[0]!.steps.unshift({ id: 's0', action: 'Inserted first step' });
    at = app.mark();
    writeFileSync(runFile, JSON.stringify(parsed, null, 2));
    await app.waitFrom(at, 'Inserted first step', 'inserted step reloaded');
    await app.waitFrom(at, '> + [PASS] s2', 'cursor stayed on s2 after the insertion ahead of it');
  } finally {
    await app.stop();
  }
});

test('AL-31 TUI: l pauses follow, note screen auto-pauses, and both apply with a toast on resume', async () => {
  const { manager } = seedProject();
  const c = manager.createCase({
    title: 'Pause follow case',
    steps: [{ action: 'Pause step one' }, { action: 'Pause step two' }],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  const app = await startApp(manager);
  try {
    await app.sendAndWait('\r', '(of 1)', 'run cases screen');

    await app.sendAndWait('l', 'follow paused - l resumes', 'follow paused indicator');
    let at = app.mark();
    manager.recordCaseResult(run.id, c.id, 'passed', { executor: 'bob' });
    await app.waitFrom(at, 'changes waiting:', 'external change counted while paused');
    assert.ok(!app.slice(at).includes('marked by bob'), 'no toast and no reload while paused');

    await app.sendAndWait('l', `[PASS] ${c.id} marked by bob - just now`, 'resume applies the waiting change with its toast');

    // The note screen auto-pauses: typing must not be reloaded underneath.
    await app.sendAndWait('\r', 'Pause step one', 'case detail screen');
    await app.sendAndWait('f', 'Note for failed on step s1:', 'note screen');
    await app.sendAndWait('draft note', '> draft note', 'draft note typed');
    at = app.mark();
    manager.recordStepResult(run.id, c.id, 's1', 'failed', { note: 'external fail', executor: 'carol' });
    await app.waitFrom(at, 'changes waiting:', 'external change counted on the note screen');
    const duringNote = app.slice(at);
    assert.ok(!duringNote.includes('marked by carol'), 'no reload underneath the note screen');
    assert.ok(!duringNote.includes('external fail'), 'external note not shown while typing');

    await app.sendAndWait('\x1b', `[FAIL] ${c.id} s1 marked by carol`, 'leaving the note screen applies the waiting change');
  } finally {
    await app.stop();
  }

});

test('AL-31 TUI: a run created when runs/ was missing at open, or removed and recreated while open, still appears', async () => {
  const { dir, manager } = seedProject();
  const runsDir = join(dir, '.casemanager', 'runs');
  // A fresh clone/checkout of a project with no runs yet has no runs/ folder
  // (git does not track empty directories): the watcher for it cannot attach
  // at open, and must still notice the first externally created run.
  rmSync(runsDir, { recursive: true, force: true });
  const app = await startApp(manager);
  try {
    await app.waitFrom(0, 'Test Runs (newest first)', 'runs list');
    let at = app.mark();
    const first = manager.createRun({});
    await app.waitFrom(at, `run added ${first.id} - just now`, 'toast for the first external run');
    await app.waitFrom(at, '0/2 steps', 'first run in the runs list');

    // Same dead end while open: runs/ removed and recreated underneath the
    // watcher (a git checkout that empties, then a run recreates it), so the
    // original watcher stays bound to the deleted directory.
    rmSync(runsDir, { recursive: true, force: true });
    mkdirSync(runsDir, { recursive: true });
    at = app.mark();
    const second = manager.createRun({});
    await app.waitFrom(at, `run added ${second.id} - just now`, 'toast for the run created after runs/ was recreated');
    await app.waitFrom(at, '0/2 steps', 'second run in the runs list');
  } finally {
    await app.stop();
  }
});

test('AL-31 TUI: the global cases cursor follows its case id across an insertion ahead of it', async () => {
  const { manager, sampleCase } = seedProject();
  const mid = manager.createCase({ title: 'Mmm mid case', steps: [{ action: 'mid step' }] });
  const last = manager.createCase({ title: 'Zzz last case', steps: [{ action: 'last step' }] });
  const app = await startApp(manager);
  try {
    await app.waitFrom(0, 'Test Runs (newest first)', 'runs list');
    await app.sendAndWait('\t', '[Test Cases]', 'cases tab');
    // Cases list by filename: mid, sample, last. Walk to the last one.
    const ordered = [mid.id, sampleCase.id, last.id].sort();
    await app.waitFrom(0, `> ${ordered[0]} [`, 'first case selected');
    await app.sendAndWait('\x1b[B', `> ${ordered[1]} [`, 'second case selected');
    await app.sendAndWait('\x1b[B', `> ${ordered[2]} [`, 'last case selected');

    const at = app.mark();
    manager.createCase({ title: 'Aaa first case', steps: [{ action: 'first step' }] });
    await app.waitFrom(at, 'case added aaa-first-case - just now', 'toast for the externally added case');
    await app.waitFrom(at, `> ${ordered[2]} [`, 'cursor stayed on the same case after the insertion');
  } finally {
    await app.stop();
  }
});
