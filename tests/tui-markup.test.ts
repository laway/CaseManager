import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { render } from 'ink';
import { App } from '../src/tui/app.tsx';
import { CaseManager } from '../src/core/manager.ts';

process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

test('TUI renders markup in case title, preconditions, steps, notes and comments without raw markers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-tui-markup-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Mark **bold** title',
    preconditions: ['Setup ==yellow:ready=='],
    steps: [
      {
        action: 'Open **panel** ==green:live== [docs](https://example.com/docs)',
        expected: 'Shows *italic* `code` ==red:alert==',
      },
    ],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  manager.recordStepResult(run.id, c.id, 's1', 'passed', { note: 'Step **note** ==blue:blue==' });
  manager.addRunComment(run.id, { text: 'Ping **bold** ==magenta:ping== [link](https://example.com/c)', caseId: c.id, author: 'tester' });

  const stdout = new PassThrough() as PassThrough & { columns: number; rows: number; isTTY: boolean };
  stdout.columns = 120;
  stdout.rows = 40;
  stdout.isTTY = true;
  let captured = '';
  stdout.on('data', (chunk: Buffer) => { captured += chunk.toString(); });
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
    throw new Error(`Timed out waiting for: ${description}. Last frame:\n${stripAnsi(captured).split('\n').filter((l) => l.trim()).slice(-30).join('\n')}`);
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
  try {
    await waitUntil(() => stripAnsi(captured).includes('[Test Runs]') && stripAnsi(captured).includes('First pending:'), 'runs list');
    await sendAndWait('\r', 'space setup - enter open', 'run cases screen');
    await sendAndWait('\r', 'space pre - p/f/b/s', 'case detail screen');

    const plainAll = stripAnsi(captured);
    const frame = plainAll.slice(plainAll.lastIndexOf('Suite:'));
    assert.ok(plainAll.includes('Mark bold title'), 'case title markup rendered');
    assert.ok(frame.includes('Setup ready'), 'precondition markup rendered');
    assert.ok(frame.includes('Shows italic code alert'), 'expected markup rendered');
    assert.ok(frame.includes('Step note blue'), 'step note markup rendered');
    assert.ok(frame.includes('Ping bold ping link'), 'comment markup rendered');
    assert.ok(!stripAnsi(captured).includes('==green:live=='), 'raw highlight markers do not reach the screen');
    assert.ok(!stripAnsi(captured).includes('**bold**'), 'raw bold markers do not reach the screen');
    assert.ok(captured.includes('\x1b]8;;https://example.com/docs\x07docs\x1b]8;;\x07'), 'step link emits an OSC 8 hyperlink');
    assert.ok(captured.includes('\x1b]8;;https://example.com/c\x07link\x1b]8;;\x07'), 'comment link emits an OSC 8 hyperlink');

    // Check the case precondition and move down to the step so detail step keys (n) act,
    // then type markup in the comment input.
    await sendAndWait(' ', '> [x] p1 Setup ready', 'precondition checked');
    await sendAndWait('\x1b[B', '> + [PASS] s1', 'cursor on the step');
    await sendAndWait('n', 'Comment on step', 'comment prompt');
    const typed = 'Typed **bold** ==magenta:ping== [docs](https://example.com/live)';
    await sendAndWait(typed, '> Typed **bold**', 'typed markup shown raw in the input');
    stdin.write('\r');
    await waitUntil(() => manager.getRun(run.id).comments!.some((c) => c.text === typed), 'typed comment stored raw');
    await waitUntil(() => stripAnsi(captured.slice(-6000)).includes('Typed bold ping docs'), 'typed comment rendered');
    assert.ok(captured.includes('\x1b]8;;https://example.com/live\x07docs\x1b]8;;\x07'), 'typed comment link emits an OSC 8 hyperlink');
  } finally {
    stdin.write('q');
    await Promise.race([
      instance.waitUntilExit(),
      new Promise<void>((resolve) => { const timer = setTimeout(() => { instance.unmount(); resolve(); }, 2000); timer.unref(); }),
    ]);
  }
});
