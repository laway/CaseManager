import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { render } from 'ink';
import { App } from '../src/tui/app.tsx';
import { CaseManager } from '../src/core/manager.ts';

// The TUI's passive update check must not reach the network during tests.
process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

// Two cases and one run per case. Run files get explicit base commits so
// the preview needles are distinct per run.
function seedProject() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-two-pane-test-'));
  const { manager } = CaseManager.initProject(dir);
  const alpha = manager.createCase({
    title: 'Alpha case title',
    steps: [{ action: 'Alpha preview step', expected: 'alpha ok' }],
  });
  const beta = manager.createCase({
    title: 'Beta case title',
    steps: [{ action: 'Beta preview step', expected: 'beta ok' }],
  });
  const alphaRun = manager.createRun({ caseIds: [alpha.id] });
  const betaRun = manager.createRun({ caseIds: [beta.id] });
  const runsDir = join(dir, '.casemanager', 'runs');
  const patchRunFile = (runId: string, patch: Record<string, unknown>) => {
    const file = join(runsDir, `${runId}.json`);
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    Object.assign(parsed, patch);
    writeFileSync(file, JSON.stringify(parsed, null, 2));
  };
  patchRunFile(alphaRun.id, {
    baseCommit: 'alpha1commitsha',
    createdAt: '2026-01-01T00:00:00.000Z',
    timing: { startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:09.000Z', durationMs: 9000 },
  });
  patchRunFile(betaRun.id, {
    baseCommit: 'beta2commitsha',
    createdAt: '2026-01-02T00:00:00.000Z',
    timing: { startedAt: '2026-01-02T00:00:00.000Z', finishedAt: '2026-01-02T00:01:01.000Z', durationMs: 61000 },
  });
  return { manager, alpha, beta, alphaRun, betaRun };
}

async function startApp(manager: CaseManager, columns: number, rows: number, initialRunId?: string) {
  const stdout = new PassThrough() as PassThrough & { columns: number; rows: number; isTTY: boolean };
  stdout.columns = columns;
  stdout.rows = rows;
  stdout.isTTY = true;
  let captured = '';
  stdout.on('data', (chunk: Buffer) => {
    captured += chunk.toString();
  });
  const stdin = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (mode: boolean) => unknown; setEncoding: (enc: string) => unknown };
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;

  const instance = render(React.createElement(App, initialRunId ? { manager, initialRunId } : { manager }), {
    stdout: stdout as never,
    stdin: stdin as never,
    patchConsole: false,
    exitOnCtrlC: false,
  });

  const clean = () => stripAnsi(captured);
  const mark = () => captured.length;
  async function waitUntil(check: (cleanText: string) => boolean, description: string, from = 0): Promise<void> {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (check(stripAnsi(captured.slice(from)))) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for: ${description}. Last frame:\n${stripAnsi(captured).split('\n').slice(-15).join('\n')}`);
  }
  async function sendAndWait(input: string, needle: string, description: string): Promise<void> {
    const at = mark();
    stdin.write(input);
    await waitUntil((text) => text.includes(needle), description, at);
  }
  return { instance, clean, mark, waitUntil, sendAndWait };
}

test('AL-21 two-pane: wide runs list previews the highlighted run and follows the cursor', async () => {
  const { manager, alpha, beta } = seedProject();
  const app = await startApp(manager, 140, 30);
  try {
    // Runs sort newest-first by run id, so either run may be highlighted
    // first; the preview must show that highlighted run's counts, base
    // commit and first pending case, then follow the cursor to the other.
    await app.waitUntil(
      (text) => text.includes('alpha1commitsha') || text.includes('beta2commitsha'),
      'runs preview shows the highlighted run base commit',
    );
    const frame = app.clean();
    const firstIsBeta = frame.includes('beta2commitsha');
    assert.ok(frame.includes('Preview'), 'preview pane heading is shown');
    assert.ok(frame.includes('First pending:'), 'first pending label is shown');
    assert.ok(
      frame.includes((firstIsBeta ? beta : alpha).id),
      'first pending case is the highlighted run case',
    );
    assert.ok(frame.includes('Pending: 1'), 'counts include the pending count');
    assert.ok(frame.includes(firstIsBeta ? 'Time: 1m 1s' : 'Time: 9s'), 'preview shows the highlighted run timing');
    await app.sendAndWait(
      '\x1b[B',
      firstIsBeta ? 'alpha1commitsha' : 'beta2commitsha',
      'preview follows the cursor to the other run',
    );
    assert.ok(
      app.clean().includes(firstIsBeta ? 'Time: 9s' : 'Time: 1m 1s'),
      'preview timing follows the cursor to the other run',
    );
  } finally {
    app.instance.unmount();
  }
});

test('AL-21 two-pane: wide cases list and run-cases list preview the highlighted case steps', async () => {
  const { manager, alphaRun } = seedProject();

  const casesApp = await startApp(manager, 140, 30);
  try {
    await casesApp.sendAndWait('\t', '[Test Cases]', 'cases tab active');
    await casesApp.waitUntil(
      (text) => text.includes('Alpha preview step') || text.includes('Beta preview step'),
      'cases preview shows the highlighted case steps',
    );
    const firstIsAlpha = casesApp.clean().includes('Alpha preview step');
    await casesApp.sendAndWait(
      '\x1b[B',
      firstIsAlpha ? 'Beta preview step' : 'Alpha preview step',
      'cases preview follows the cursor',
    );
  } finally {
    casesApp.instance.unmount();
  }

  const runApp = await startApp(manager, 140, 30, alphaRun.id);
  try {
    await runApp.waitUntil(
      (text) => text.includes('Alpha preview step'),
      'run-cases preview shows the highlighted case steps',
    );
    assert.ok(runApp.clean().includes('Preview'), 'run-cases preview pane heading is shown');
  } finally {
    runApp.instance.unmount();
  }
});

test('AL-21 two-pane: narrow widths and forced compact keep the single-pane screens', async () => {
  const { manager } = seedProject();

  const narrowApp = await startApp(manager, 100, 30);
  try {
    await narrowApp.waitUntil((text) => text.includes('Test Runs (newest first)'), 'runs list at narrow width');
    const frame = narrowApp.clean();
    assert.ok(!frame.includes('Base commit:'), 'no run preview base commit at narrow width');
    assert.ok(!frame.includes('First pending:'), 'no run preview first pending at narrow width');
    assert.ok(!frame.includes('Alpha preview step'), 'no case step preview at narrow width');
  } finally {
    narrowApp.instance.unmount();
  }

  manager.store.saveConfig({ ...manager.loadConfig(), tuiCompact: true });
  const compactApp = await startApp(manager, 140, 30);
  try {
    await compactApp.waitUntil((text) => text.includes('Test Runs (newest first)'), 'runs list in forced compact');
    const frame = compactApp.clean();
    assert.ok(!frame.includes('Base commit:'), 'no run preview base commit in forced compact');
    assert.ok(!frame.includes('First pending:'), 'no run preview first pending in forced compact');
  } finally {
    compactApp.instance.unmount();
  }
});
