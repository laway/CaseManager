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
import { listKnownProjects, rememberProject } from '../src/core/projects.ts';

// The TUI's passive update check must not reach the network during tests.
process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

interface DrivenTui {
  sendAndWait: (input: string, needle: string, description: string) => Promise<void>;
  waitFor: (needle: string, description: string) => Promise<void>;
  quit: () => Promise<boolean>;
  captured: () => string;
}

function drive(instance: ReturnType<typeof render>, stdin: PassThrough, getCaptured: () => string): DrivenTui {
  async function waitUntil(check: () => boolean, description: string): Promise<void> {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for: ${description}. Last frame:\n${stripAnsi(getCaptured()).split('\n').slice(-15).join('\n')}`);
  }
  return {
    captured: getCaptured,
    async waitFor(needle, description) {
      await waitUntil(() => stripAnsi(getCaptured()).includes(needle), description);
    },
    async sendAndWait(input, needle, description) {
      const mark = getCaptured().length;
      stdin.write(input);
      await waitUntil(() => stripAnsi(getCaptured().slice(mark)).includes(needle), description);
    },
    async quit() {
      stdin.write('q');
      const exited = await Promise.race([
        instance.waitUntilExit().then(() => true),
        new Promise<false>((r) => {
          const timer = setTimeout(() => r(false), 3000);
          timer.unref();
        }),
      ]);
      if (!exited) instance.unmount();
      return exited;
    },
  };
}

function fakeStreams() {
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
  return { stdout, stdin, captured: () => captured };
}

function makeProject(prefix: string, runTitle: string): { dir: string; manager: CaseManager } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({ title: `${prefix}case`, steps: [{ action: 'Look at the thing' }] });
  manager.createRun({ caseIds: [c.id], title: runTitle });
  return { dir, manager };
}

test('TUI projects: o opens the picker, enter switches to another project in place', async () => {
  const home = mkdtempSync(join(tmpdir(), 'casemanager-home-'));
  const alpha = makeProject('proj-alpha-', 'Alpha run');
  const beta = makeProject('proj-beta-', 'Beta run');
  rememberProject(alpha.dir, { homeDir: home });
  rememberProject(beta.dir, { homeDir: home });

  const { stdout, stdin, captured } = fakeStreams();
  const instance = render(React.createElement(App, { manager: alpha.manager, registryHome: home }), {
    stdout: stdout as never,
    stdin: stdin as never,
    patchConsole: false,
    exitOnCtrlC: false,
  });
  const tui = drive(instance, stdin, captured);

  let failure: unknown = null;
  try {
    await tui.waitFor('Test Runs (newest first) - proj-alpha-', 'starts in the alpha project');
    await tui.sendAndWait('o', 'Projects', 'project picker opens');
    await tui.waitFor('proj-beta-', 'beta project listed in the picker');
    await tui.waitFor('(current)', 'alpha marked current in the picker');

    await tui.sendAndWait('\x1b[A', '> proj-beta-', 'up moves to beta (cursor starts on current alpha, listed second)');
    await tui.sendAndWait('\r', 'Test Runs (newest first) - proj-beta-', 'enter switches to beta');
    assert.deepEqual(
      listKnownProjects({ homeDir: home })[0]?.path,
      beta.manager.projectRoot,
      'switching remembers beta as most recently used',
    );

    await tui.sendAndWait('\r', '(of 1)', 'beta run opens after the switch');

    // Back out to the runs list, reopen the picker, Esc returns to it.
    stdin.write('\x1b');
    await new Promise((r) => setTimeout(r, 300));
    await tui.sendAndWait('o', 'Projects', 'picker reopens from beta runs');
    await tui.sendAndWait('\x1b', 'Test Runs (newest first) - proj-beta-', 'esc returns to the beta runs list');
  } catch (err) {
    failure = err;
  }

  const exited = await tui.quit();
  if (failure) throw failure;
  assert.ok(exited, 'TUI must exit on q after switching projects');
});

test('TUI projects: no active project lands on the picker, a adds a project by path', async () => {
  const home = mkdtempSync(join(tmpdir(), 'casemanager-home-'));
  const alpha = makeProject('proj-alpha-', 'Alpha run');
  const gamma = makeProject('proj-gamma-', 'Gamma run');
  rememberProject(alpha.dir, { homeDir: home });

  const { stdout, stdin, captured } = fakeStreams();
  const instance = render(React.createElement(App, { manager: null, registryHome: home }), {
    stdout: stdout as never,
    stdin: stdin as never,
    patchConsole: false,
    exitOnCtrlC: false,
  });
  const tui = drive(instance, stdin, captured);

  let failure: unknown = null;
  try {
    await tui.waitFor('Projects', 'cold launch lands on the picker');
    await tui.waitFor('proj-alpha-', 'remembered project listed');
    assert.ok(!stripAnsi(captured()).includes('(current)'), 'no project is current before picking one');

    await tui.sendAndWait('a', 'Add a project', 'add-by-path screen opens');
    await tui.sendAndWait(gamma.dir, gamma.dir, 'typed path echoes');
    await tui.sendAndWait('\r', 'Test Runs (newest first) - proj-gamma-', 'enter opens the added project');
    assert.ok(
      listKnownProjects({ homeDir: home }).some((p) => p.path === gamma.manager.projectRoot),
      'added project joins the registry',
    );
  } catch (err) {
    failure = err;
  }

  const exited = await tui.quit();
  if (failure) throw failure;
  assert.ok(exited, 'TUI must exit on q after adding a project');
});
