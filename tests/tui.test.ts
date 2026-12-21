import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { render } from 'ink';
import { App, startTui } from '../src/tui/app.tsx';
import { CaseManager } from '../src/core/manager.ts';

// The TUI's passive update check must not reach the network during tests.
process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

test('TUI over fake streams: browse runs/cases, open detail, run a command step, mark results, quit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-tui-test-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'TUI smoke case',
    steps: [
      { action: 'Look at the thing', expected: 'works' },
      { action: 'Echo', expected: 'prints tui-ran', command: `node -e "console.log('tui-ran')"` },
    ],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  const runsDir = join(dir, '.casemanager', 'runs');
  let runFile = join(runsDir, `${run.id}.json`);
  type RunOnDisk = typeof run;
  const readRun = (): RunOnDisk => JSON.parse(readFileSync(runFile, 'utf8')) as RunOnDisk;
  const findCopyRunFile = (): string | null => {
    try {
      for (const file of readdirSync(runsDir)) {
        if (!file.endsWith('.json')) continue;
        const parsed = JSON.parse(readFileSync(join(runsDir, file), 'utf8')) as { title?: string };
        if (parsed.title?.includes('(copy)')) return join(runsDir, file);
      }
    } catch {
      return null;
    }
    return null;
  };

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

  async function waitUntil(check: () => boolean, description: string): Promise<void> {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for: ${description}. Last frame:\n${stripAnsi(captured).split('\n').slice(-15).join('\n')}`);
  }

  // Ink output is an append-only diff stream; waits must look only at output
  // produced after the action under test, never at the whole capture.
  async function sendAndWait(input: string, needle: string, description: string): Promise<void> {
    const mark = captured.length;
    stdin.write(input);
    await waitUntil(() => stripAnsi(captured.slice(mark)).includes(needle), description);
  }

  const instance = render(React.createElement(App, { manager }), {
    stdout: stdout as never,
    stdin: stdin as never,
    patchConsole: false,
    exitOnCtrlC: false,
  });

  let failure: unknown = null;
  try {
    await waitUntil(
      () =>
        stripAnsi(captured).includes('[Test Runs]') &&
        stripAnsi(captured).includes('Test Cases') &&
        stripAnsi(captured).includes('Test Runs (newest first) - casemanager-tui-test-'),
      'top menu with Test Runs active and project name in the runs heading',
    );
    // Tab switches to the global Test Cases list; Enter views the selected
    // case definition (the sample case sorts first in this temp project).
    await sendAndWait('\t', '[Test Cases]', 'cases tab active');
    await sendAndWait('\r', 'Node.js is on PATH', 'global case definition view');
    await sendAndWait('\x1b', 'tui-smoke-case', 'back to global cases list');
    // Tab again returns to Test Runs; Enter opens the run, Enter its case.
    await sendAndWait('\t', '[Test Runs]', 'runs tab active again');
    // `d` duplicates the highlighted run; the copy becomes highlighted and
    // is the run the rest of this flow opens and marks.
    // The copy's line carries the step fraction (AL-24); its title truncates
    // at this width, so the fraction is the layout-independent needle.
    await sendAndWait('d', '0% - 0/2 steps', 'duplicated run listed');
    await waitUntil(
      () => {
        const copyFile = findCopyRunFile();
        if (copyFile) {
          runFile = copyFile;
          return true;
        }
        return false;
      },
      'copy run file on disk',
    );
    await sendAndWait('\r', '(of 1)', 'run cases screen');

    // n stores a comment on the case (c stays the global compact toggle); s skips the whole case.
    await sendAndWait('n', 'Comment on case', 'comment prompt from list');
    await sendAndWait('looks ok', '> looks ok', 'comment text entered');
    stdin.write('\r');
    await waitUntil(() => readRun().comments?.[0]?.text === 'looks ok' && readRun().comments?.[0]?.caseId === c.id, 'comment persisted');
    await sendAndWait('s', '[SKIP] tui-smoke-case', 'case skipped from list');
    await waitUntil(() => readRun().executions[c.id]?.steps['s1']?.status === 'skipped', 'list skip persisted');

    // Pass/fail right from the case list: p passes the whole case, f fails it with a note.
    await sendAndWait('p', '[PASS] tui-smoke-case', 'case passed from list');
    await waitUntil(() => readRun().executions[c.id]?.steps['s1']?.status === 'passed', 'list pass persisted');
    await sendAndWait('f', 'Note for failed on whole case:', 'fail note prompt from list');
    // Wait for the typed note to render before sending Enter - writing both in
    // one tick would coalesce into a single input chunk upstream of Ink.
    await sendAndWait('list fail', '> list fail', 'note text entered');
    await sendAndWait('\r', '[FAIL] tui-smoke-case', 'case failed from list after note');
    await waitUntil(() => readRun().executions[c.id]?.steps['s2']?.status === 'failed', 'list fail persisted');
    // u resets the highlighted case back to pending, right from the list.
    await sendAndWait('u', '[PEND] tui-smoke-case', 'case reset from list');
    await waitUntil(() => readRun().executions[c.id] === undefined, 'case execution cleared by list reset');

    await sendAndWait('\r', 'Look at the thing', 'detail screen');

    stdin.write('p');
    await waitUntil(() => readRun().executions[c.id]?.steps['s1']?.status === 'passed', 'step s1 marked passed');
    // Marking s1 auto-advances the cursor to s2.
    await waitUntil(() => stripAnsi(captured).includes('> . [PEND] s2'), 'cursor auto-advanced to step s2');

    // u on a step resets just that step to pending (no advance); p re-marks and advances again.
    await sendAndWait('\x1b[A', '> + [PASS] s1', 'back to step s1');
    stdin.write('u');
    await waitUntil(() => readRun().executions[c.id]?.steps['s1'] === undefined, 'step s1 reset to pending');
    await sendAndWait('p', '> . [PEND] s2', 'step s1 re-passed and auto-advanced again');
    await waitUntil(() => readRun().executions[c.id]?.steps['s1']?.status === 'passed', 'step s1 re-marked passed');

    // The command step is already selected: ask to run it, confirm with y, see stored output.
    await sendAndWait('r', 'Run this command?', 'confirm screen');
    stdin.write('y');
    await waitUntil(() => readRun().executions[c.id]?.steps['s2']?.commandRun?.output.includes('tui-ran') === true, 'commandRun persisted');
    await waitUntil(() => stripAnsi(captured.slice(-6000)).includes('exit=0'), 'command output screen');

    await sendAndWait('\x1b', 'u/U reset', 'back on detail screen');
    // n on the detail screen anchors the comment to the highlighted step.
    await sendAndWait('n', 'Comment on step', 'step comment prompt');
    await sendAndWait('step note', '> step note', 'step comment text entered');
    stdin.write('\r');
    await waitUntil(() => readRun().comments?.some((cm) => cm.text === 'step note' && cm.caseId === c.id && cm.stepId !== undefined) === true, 'step comment persisted');
    // An unanswered comment shows a spinner until a reply arrives.
    await waitUntil(() => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] comment c\d/.test(stripAnsi(captured)), 'spinner on the unanswered comment');
    // A reply added from outside (agent/CLI) shows under its comment.
    manager.addRunComment(readRun().id, { text: 'agent answer', replyTo: readRun().comments!.find((cm) => cm.text === 'step note')!.id, author: 'agent' });
    await waitUntil(() => stripAnsi(captured).includes('-> c3 agent: agent answer') || stripAnsi(captured).includes('agent answer'), 'reply shown in the detail screen');
    // Step threads sit under their step, newest first; case-level threads come after the steps.
    manager.addRunComment(readRun().id, { text: 'later note', caseId: c.id, stepId: 's2', author: 'agent' });
    await waitUntil(() => stripAnsi(captured.slice(-4000)).includes('later note'), 'second step comment shown');
    const frame = stripAnsi(captured).slice(stripAnsi(captured).lastIndexOf('Suite:'));
    const at = (text: string) => frame.indexOf(text);
    assert.ok(at(' s2: ') >= 0 && at(' s2: ') < at('later note'), 'step comments render under their step');
    assert.ok(at('later note') < at('step note'), 'newest step thread first');
    assert.ok(at('step note') < at('looks ok'), 'case-level thread after the steps');

    await sendAndWait('P', 'Mark the whole case as passed?', 'mark-case confirm');
    stdin.write('y');
    // The run already derived "completed" before this (passed+failed are both
    // terminal), so wait on the step actually flipping to passed.
    await waitUntil(() => readRun().executions[c.id]?.steps['s2']?.status === 'passed', 'whole-case pass applied to s2');
    assert.equal(readRun().status, 'completed');
    assert.equal(readRun().executions[c.id]?.steps['s2']?.status, 'passed');
    assert.equal(readRun().executions[c.id]?.steps['s1']?.status, 'passed');
  } catch (err) {
    failure = err;
  }

  stdin.write('q');
  const exited = await Promise.race([
    instance.waitUntilExit().then(() => true),
    new Promise<false>((r) => {
      const timer = setTimeout(() => r(false), 3000);
      timer.unref();
    }),
  ]);
  if (!exited) instance.unmount();
  if (failure) throw failure;
  assert.ok(exited, 'TUI must exit on q from the detail screen');
});

test('TUI preconditions: Space checks run/case items, step commands gated until checked (AL-14)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-tui-pre-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Precondition TUI case',
    preconditions: ['Server is up', 'User logged in'],
    steps: [
      { action: 'Look at the thing' },
      { action: 'Echo', command: `node -e "console.log('pre-ok')"` },
    ],
  });
  const run = manager.createRun({ caseIds: [c.id], preconditions: ['Build deployed'] });
  const runFile = join(dir, '.casemanager', 'runs', `${run.id}.json`);
  const readRun = (): typeof run => JSON.parse(readFileSync(runFile, 'utf8')) as typeof run;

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

  async function waitUntil(check: () => boolean, description: string): Promise<void> {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for: ${description}. Last frame:\n${stripAnsi(captured).split('\n').slice(-15).join('\n')}`);
  }

  async function sendAndWait(input: string, needle: string, description: string): Promise<void> {
    const mark = captured.length;
    stdin.write(input);
    await waitUntil(() => stripAnsi(captured.slice(mark)).includes(needle), description);
  }

  const instance = render(React.createElement(App, { manager }), {
    stdout: stdout as never,
    stdin: stdin as never,
    patchConsole: false,
    exitOnCtrlC: false,
  });

  let failure: unknown = null;
  try {
    await waitUntil(() => stripAnsi(captured).includes('Test Runs (newest first)'), 'runs list');
    await sendAndWait('\r', '> [ ] p1 Build deployed', 'run setup precondition selected on open');
    await waitUntil(() => stripAnsi(captured).includes('Cases:'), 'cases have their own section heading below run setup');

    // Case keys do nothing while the cursor is on a run precondition.
    stdin.write('p');
    // Separate the writes in time: back-to-back writes coalesce into one Ink
    // input chunk ('p ') that matches no key.
    await new Promise((r) => setTimeout(r, 250));
    await sendAndWait(' ', '[x] p1 Build deployed', 'run precondition checked with Space');
    await waitUntil(() => readRun().preconditionChecks?.['p1'] !== undefined, 'run check persisted');
    assert.equal(readRun().executions[c.id]?.steps['s1'], undefined, 'p on a run precondition must not mark the case');

    // Down crosses to the case list; Enter opens the case detail.
    await sendAndWait('\x1b[B', '> . [PEND] precondition-tui-case', 'cursor crossed down to the case');
    await sendAndWait('\r', 'Preconditions:', 'detail shows the case precondition block');
    await waitUntil(() => stripAnsi(captured).includes('Steps:'), 'steps have their own section heading below preconditions');
    await waitUntil(() => stripAnsi(captured).includes('> [ ] p1 Server is up'), 'first case precondition selected');

    await sendAndWait('\x1b[B', '> [ ] p2 User logged in', 'down to second case precondition');
    await sendAndWait('\x1b[B', '> . [PEND] s1', 'down to first step');
    await sendAndWait('\x1b[B', '> . [PEND] s2', 'down to the command step');

    // r refuses while case preconditions are unchecked - no confirm screen.
    await sendAndWait('r', 'Cannot run command: unchecked precondition(s)', 'command gated by unchecked preconditions');
    assert.equal(readRun().executions[c.id]?.steps['s2']?.commandRun, undefined);

    // Manual marking is not gated (commands-only): up to s1, pass it.
    await sendAndWait('\x1b[A', '> . [PEND] s1', 'back up to the manual step');
    stdin.write('p');
    await waitUntil(() => readRun().executions[c.id]?.steps['s1']?.status === 'passed', 'manual pass persisted while unchecked');

    // Navigate back to p1 and check both case items with Space.
    await sendAndWait('\x1b[A', '> + [PASS] s1', 'up to the manual step (auto-advanced past it)');
    await sendAndWait('\x1b[A', '> [ ] p2 User logged in', 'up to second case precondition');
    await sendAndWait('\x1b[A', '> [ ] p1 Server is up', 'up to first case precondition');
    await sendAndWait(' ', '[x] p1 Server is up', 'first case precondition checked');
    await sendAndWait('\x1b[B', '> [ ] p2 User logged in', 'down to second case precondition again');
    await sendAndWait(' ', '[x] p2 User logged in', 'second case precondition checked');
    await waitUntil(() => readRun().executions[c.id]!.preconditions?.['p2'] !== undefined, 'case checks persisted');

    // Down to the command step again: r now reaches the confirm screen.
    await sendAndWait('\x1b[B', '> + [PASS] s1', 'down past the passed manual step');
    await sendAndWait('\x1b[B', '> . [PEND] s2', 'down to the command step again');
    await sendAndWait('r', 'Run this command?', 'confirm screen after checks');
    stdin.write('y');
    await waitUntil(() => readRun().executions[c.id]?.steps['s2']?.commandRun?.output.includes('pre-ok') === true, 'command ran after checks');
    await sendAndWait('\x1b', 'u/U reset', 'back on the detail screen');
  } catch (err) {
    failure = err;
  }

  stdin.write('q');
  const exited = await Promise.race([
    instance.waitUntilExit().then(() => true),
    new Promise<false>((r) => {
      const timer = setTimeout(() => r(false), 3000);
      timer.unref();
    }),
  ]);
  if (!exited) instance.unmount();
  if (failure) throw failure;
  assert.ok(exited, 'TUI must exit on q after the output screen');
});

test('startTui enters and leaves the alternate screen (full-screen app behaviour)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-tui-alt-'));
  const { manager } = CaseManager.initProject(dir);

  const stdout = new PassThrough() as PassThrough & { columns: number; rows: number; isTTY: boolean };
  stdout.columns = 100;
  stdout.rows = 30;
  stdout.isTTY = true;
  let captured = '';
  stdout.on('data', (chunk: Buffer) => {
    captured += chunk.toString();
  });

  const stdin = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (mode: boolean) => unknown; setEncoding: (enc: string) => unknown };
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;

  const done = startTui(manager, { stdout, stdin } as never);
  try {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !stripAnsi(captured).includes('[Test Runs]')) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(captured.includes('\x1b[?1049h'), 'startTui must enter the alternate screen before rendering');
    assert.ok(stripAnsi(captured).includes('Test Cases'), 'top menu must render both tabs');

    // External change (as an agent/another terminal would make it): the open
    // TUI must notice via its file watcher and reload the runs list. At 100
    // columns the run title truncates away (the AL-24 progress suffix takes
    // the rest), so wait on the sample run's step fraction instead.
    manager.createRun({ title: 'External reload marker' });
    const reloadDeadline = Date.now() + 8000;
    while (Date.now() < reloadDeadline && !stripAnsi(captured).includes('0% - 0/2 steps')) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(stripAnsi(captured).includes('0% - 0/2 steps'), 'TUI must auto-reload when JSON files change externally');

    stdin.write('q');
    await Promise.race([
      done,
      new Promise((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('startTui did not exit on q')), 8000);
        timer.unref();
      }),
    ]);
    assert.ok(captured.includes('\x1b[?1049l'), 'startTui must leave the alternate screen on exit');
  } finally {
    // Always quit: a failed assert above must not leak the mounted TUI, whose
    // watchers would keep this test process alive and hang the whole suite.
    stdin.write('q');
    await Promise.race([
      done,
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 3000);
        timer.unref();
      }),
    ]).catch(() => undefined);
  }
});
