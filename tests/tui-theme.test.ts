import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { render } from 'ink';
import { App } from '../src/tui/app.tsx';
import { CaseManager } from '../src/core/manager.ts';
import { rememberProject } from '../src/core/projects.ts';
import { ConfigSchema, DEFAULT_CONFIG } from '../src/core/types.ts';
import {
  RUN_STATUS_SHAPES,
  STATUS_SHAPES,
  THEMES,
  TUI_THEME_ENV,
  TUI_THEME_NAMES,
  fitRangeFromStart,
  fitStepRange,
  isCompactTerminal,
  nextTheme,
  parseThemeName,
  resolveThemeName,
  wrapText,
} from '../src/tui/theme.ts';

// The TUI's passive update check must not reach the network during tests.
process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';
// Keep CLI runs out of the real user-level project registry.
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

test('themes: every theme defines all status colours, passed/failed/blocked differ, every theme paints a background', () => {
  for (const name of TUI_THEME_NAMES) {
    const theme = THEMES[name];
    assert.equal(theme.name, name);
    for (const status of ['pending', 'passed', 'failed', 'blocked', 'skipped'] as const) {
      assert.ok(theme.status[status], `${name} must colour ${status}`);
    }
    const core = [theme.status.passed, theme.status.failed, theme.status.blocked];
    assert.equal(new Set(core).size, 3, `${name}: passed/failed/blocked colours must differ`);
    assert.ok(theme.background, `${name} must paint its own background to stay legible on any terminal`);
    assert.ok(theme.foreground, `${name} must define its own foreground, not inherit the terminal default`);
  }
  const colourblind = Object.values(THEMES['colourblind-safe'].status);
  assert.equal(new Set(colourblind).size, 5, 'colourblind-safe statuses must all differ in colour too');
  assert.equal(TUI_THEME_NAMES.length, 9);
  const backgrounds = TUI_THEME_NAMES.map((n) => THEMES[n].background);
  assert.equal(new Set(backgrounds).size, backgrounds.length, 'every theme paints a different background');
  for (const name of TUI_THEME_NAMES) {
    assert.equal(THEMES[name].name, name);
    assert.ok(THEMES[name].foreground !== THEMES[name].background, `${name} foreground differs from its background`);
  }
});

test('themes: parse/resolve precedence (explicit > env > config > dark) and cycle order', () => {
  assert.equal(parseThemeName('light'), 'light');
  assert.equal(parseThemeName('bogus'), undefined);
  assert.equal(parseThemeName(undefined), undefined);
  assert.equal(resolveThemeName({}), 'dark');
  assert.equal(resolveThemeName({ config: 'light' }), 'light');
  assert.equal(resolveThemeName({ config: 'light', env: 'high-contrast' }), 'high-contrast');
  assert.equal(resolveThemeName({ config: 'light', env: 'bogus', explicit: 'colourblind-safe' }), 'colourblind-safe');
  assert.equal(resolveThemeName({ config: 'bogus', env: 'bogus' }), 'dark');
  assert.equal(nextTheme('dark'), 'light');
  assert.equal(nextTheme('light'), 'high-contrast');
  assert.equal(nextTheme('high-contrast'), 'colourblind-safe');
  assert.equal(nextTheme('colourblind-safe'), 'solarized-dark');
  assert.equal(nextTheme('solarized-dark'), 'solarized-light');
  assert.equal(nextTheme('solarized-light'), 'nord');
  assert.equal(nextTheme('nord'), 'dracula');
  assert.equal(nextTheme('dracula'), 'catppuccin');
  assert.equal(nextTheme('catppuccin'), 'dark');
  for (const name of TUI_THEME_NAMES) assert.equal(parseThemeName(name), name);
});

test('status shapes: one distinct shape per status and per run status (colour is never the only cue)', () => {
  assert.equal(new Set(Object.values(STATUS_SHAPES)).size, 5);
  assert.equal(new Set(Object.values(RUN_STATUS_SHAPES)).size, 3);
  assert.deepEqual(Object.keys(STATUS_SHAPES).sort(), ['blocked', 'failed', 'passed', 'pending', 'skipped']);
});

test('compact layout: small terminals trigger it, large ones do not', () => {
  assert.equal(isCompactTerminal(80, 20), true);
  assert.equal(isCompactTerminal(110, 35), false);
  assert.equal(isCompactTerminal(100, 28), false);
  assert.equal(isCompactTerminal(99, 40), true);
  assert.equal(isCompactTerminal(120, 27), true);
});

test('wrapText: wraps on word boundaries within width and hard-breaks long words', () => {
  const lines = wrapText('alpha beta gamma delta epsilon', 12);
  assert.ok(lines.every((l) => l.length <= 12), JSON.stringify(lines));
  assert.equal(lines.join(' '), 'alpha beta gamma delta epsilon');
  assert.deepEqual(wrapText('abcdefghijklm', 5), ['abcde', 'fghij', 'klm']);
  assert.deepEqual(wrapText('short', 80), ['short']);
  assert.deepEqual(wrapText('', 10), ['']);
});

test('fit ranges: selected/first step block always shown and the line budget is honoured', () => {
  const twoEach = () => 2;
  const [s1, e1] = fitStepRange(6, 2, 6, twoEach);
  assert.ok(s1 <= 2 && 2 < e1, `selected included in [${s1},${e1})`);
  assert.ok((e1 - s1) * 2 <= 6, 'budget honoured');
  const [s2, e2] = fitStepRange(6, 0, 1, () => 5);
  assert.deepEqual([s2, e2], [0, 1], 'oversized selected step still shown alone');
  const [s3, e3] = fitRangeFromStart(6, 5, (i) => (i === 0 ? 3 : 3));
  assert.deepEqual([s3, e3], [0, 1]);
  const [s4, e4] = fitRangeFromStart(0, 5, twoEach);
  assert.deepEqual([s4, e4], [0, 0]);
});

test('config: display keys are optional (old files still parse), themes validated', () => {
  const old = ConfigSchema.parse({ ...DEFAULT_CONFIG });
  assert.equal(old.tuiTheme, undefined);
  const withDisplay = ConfigSchema.parse({ ...DEFAULT_CONFIG, tuiTheme: 'light', tuiWrap: true, tuiCompact: true });
  assert.equal(withDisplay.tuiTheme, 'light');
  assert.equal(withDisplay.tuiWrap, true);
  assert.equal(withDisplay.tuiCompact, true);
  assert.equal(ConfigSchema.safeParse({ ...DEFAULT_CONFIG, tuiTheme: 'bogus' }).success, false);
});

test('CLI: tui --theme rejects unknown theme names before the TTY check', () => {
  const repoRoot = join(import.meta.dirname, '..');
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-theme-cli-'));
  const res = spawnSync(process.execPath, [join(repoRoot, 'dist', 'cli', 'main.js'), 'tui', '--theme', 'bogus'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /Invalid --theme value "bogus"/);
});

interface DrivenTui {
  captured: () => string;
  stdin: PassThrough & { isTTY: boolean; setRawMode: (m: boolean) => unknown; setEncoding: (e: string) => unknown };
  waitUntil: (check: () => boolean, description: string) => Promise<void>;
  sendAndWait: (input: string, needle: string, description: string) => Promise<void>;
  quit: () => Promise<void>;
}

function startDrivenApp(ui: React.ReactElement, columns: number, rows: number): DrivenTui {
  const stdout = new PassThrough() as PassThrough & { columns: number; rows: number; isTTY: boolean };
  stdout.columns = columns;
  stdout.rows = rows;
  stdout.isTTY = true;
  let captured = '';
  stdout.on('data', (chunk: Buffer) => {
    captured += chunk.toString();
  });
  const stdin = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (m: boolean) => unknown; setEncoding: (e: string) => unknown };
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;

  const instance = render(ui, { stdout: stdout as never, stdin: stdin as never, patchConsole: false, exitOnCtrlC: false });

  const waitUntil = async (check: () => boolean, description: string): Promise<void> => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for: ${description}. Last frame:\n${stripAnsi(captured).split('\n').slice(-15).join('\n')}`);
  };
  const sendAndWait = async (input: string, needle: string, description: string): Promise<void> => {
    const mark = captured.length;
    stdin.write(input);
    await waitUntil(() => stripAnsi(captured.slice(mark)).includes(needle), description);
  };
  const quit = async (): Promise<void> => {
    stdin.write('q');
    const exited = await Promise.race([
      instance.waitUntilExit().then(() => true),
      new Promise<false>((r) => {
        const timer = setTimeout(() => r(false), 3000);
        timer.unref();
      }),
    ]);
    if (!exited) instance.unmount();
    assert.ok(exited, 'TUI must exit on q');
  };
  return { captured: () => captured, stdin, waitUntil, sendAndWait, quit };
}

function maxLineLength(text: string): number {
  // Ink's diff stream rewrites rows with \r, so a physical output line ends
  // at either \r or \n; measure each segment on its own.
  return stripAnsi(text)
    .split(/\r\n|\r|\n/)
    .reduce((max, line) => Math.max(max, line.length), 0);
}

test('TUI themes: t cycles themes live and the top bar/help name the active theme', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-theme-tui-'));
  const { manager } = CaseManager.initProject(dir);
  manager.createRun({ title: 'Theme run' });

  const driven = startDrivenApp(React.createElement(App, { manager }), 110, 35);
  try {
    await driven.waitUntil(() => stripAnsi(driven.captured()).includes('· dark'), 'dark theme named in top bar');
    await driven.sendAndWait('t', '· light', 'theme cycled to light without restart');
    await driven.sendAndWait('?', 'theme=light', 'help names active theme');
    await driven.sendAndWait('t', 'theme=high-contrast', 'theme cycled to high-contrast');
    await driven.sendAndWait('t', 'theme=colourblind-safe', 'theme cycled to colourblind-safe');
    await driven.sendAndWait('t', '· solarized-dark', 'theme cycled into the added themes');
    await driven.sendAndWait('t', 'theme=solarized-light', 'theme cycled to solarized-light');
    await driven.sendAndWait('?', 'Test Runs (newest first)', 'help closed back to runs list');
  } finally {
    await driven.quit();
  }
});

test('TUI themes: t persists the picked theme to config so the next run starts in it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-theme-persist-'));
  const { manager } = CaseManager.initProject(dir);
  manager.createRun({ title: 'Persist theme run' });

  const driven = startDrivenApp(React.createElement(App, { manager }), 110, 35);
  try {
    await driven.waitUntil(() => stripAnsi(driven.captured()).includes('· dark'), 'dark theme named in top bar');
    await driven.sendAndWait('t', '· light', 'theme cycled to light without restart');
  } finally {
    await driven.quit();
  }

  assert.equal(manager.loadConfig().tuiTheme, 'light', 'picked theme written to config.json');

  const restarted = startDrivenApp(React.createElement(App, { manager }), 110, 35);
  try {
    await restarted.waitUntil(() => stripAnsi(restarted.captured()).includes('· light'), 'restarted TUI starts in the saved light theme');
  } finally {
    await restarted.quit();
  }
});

test('TUI themes: picking a project on a picker launch applies its saved config theme', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-theme-picker-'));
  const home = mkdtempSync(join(tmpdir(), 'casemanager-theme-picker-home-'));
  const { manager } = CaseManager.initProject(dir);
  manager.createRun({ title: 'Picker theme run' });
  manager.store.saveConfig({ ...manager.loadConfig(), tuiTheme: 'nord' });
  rememberProject(dir, { homeDir: home });

  const driven = startDrivenApp(React.createElement(App, { manager: null, registryHome: home }), 110, 35);
  try {
    await driven.waitUntil(() => stripAnsi(driven.captured()).includes('Projects'), 'picker launch lands on the project picker');
    await driven.sendAndWait('\r', '· nord', 'picked project starts in its saved nord theme, not the boot default');
  } finally {
    await driven.quit();
  }
});

test('TUI themes: config tuiTheme selects the initial theme and the env var overrides it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-theme-cfg-'));
  const { manager } = CaseManager.initProject(dir);
  manager.createRun({ title: 'Config theme run' });
  manager.store.saveConfig({ ...manager.loadConfig(), tuiTheme: 'colourblind-safe' });

  const driven = startDrivenApp(React.createElement(App, { manager }), 110, 35);
  try {
    await driven.waitUntil(() => stripAnsi(driven.captured()).includes('· colourblind-safe'), 'config theme active');
  } finally {
    await driven.quit();
  }

  process.env[TUI_THEME_ENV] = 'light';
  try {
    const drivenEnv = startDrivenApp(React.createElement(App, { manager }), 110, 35);
    try {
      await drivenEnv.waitUntil(() => stripAnsi(drivenEnv.captured()).includes('· light'), 'env theme overrides config');
    } finally {
      await drivenEnv.quit();
    }
  } finally {
    delete process.env[TUI_THEME_ENV];
  }
});

test('TUI at 80x20: detail stays usable, long expected text truncates until w wraps it, no line exceeds the width', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-compact-tui-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Compact detail case',
    steps: [
      {
        action: 'Read the long expected result',
        expected: 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau',
      },
      { action: 'Second step stays reachable', expected: 'second expected' },
    ],
  });
  const run = manager.createRun({ caseIds: [c.id] });

  const driven = startDrivenApp(React.createElement(App, { manager, initialRunId: run.id }), 80, 20);
  try {
    await driven.waitUntil(() => stripAnsi(driven.captured()).includes('[Test Runs]'), 'top bar fits at 80x20');
    const mark = driven.captured().length;
    driven.stdin.write('\r');
    await driven.waitUntil(() => stripAnsi(driven.captured().slice(mark)).includes('expected:'), 'detail screen at 80x20');
    const truncatedFrame = driven.captured().slice(mark);
    assert.ok(stripAnsi(truncatedFrame).includes('...'), 'long expected text truncated by default');
    assert.ok(!stripAnsi(truncatedFrame).includes('omicron'), 'tail of long expected text hidden while truncated');
    assert.ok(maxLineLength(truncatedFrame) <= 80, `no line wider than 80 before wrap (max ${maxLineLength(truncatedFrame)})`);

    const beforeWrap = driven.captured().length;
    driven.stdin.write('w');
    await driven.waitUntil(() => stripAnsi(driven.captured().slice(beforeWrap)).includes('omicron'), 'wrapping reveals the tail of the expected text');
    assert.ok(maxLineLength(driven.captured().slice(beforeWrap)) <= 80, 'no line wider than 80 after wrap');
  } finally {
    await driven.quit();
  }
});

test('AL-24 step progress: wide terminal shows the bar, compact keeps only the fraction', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-progress-tui-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Progress case',
    steps: [{ action: 'First' }, { action: 'Second' }],
  });
  const run = manager.createRun({ caseIds: [c.id] });
  // One of two steps done: the case derives pending, the fraction moves.
  manager.recordStepResult(run.id, c.id, 's1', 'passed');

  // Runs list first: the same fraction/bar rides on the run's line.
  const list = startDrivenApp(React.createElement(App, { manager }), 110, 35);
  try {
    await list.waitUntil(() => stripAnsi(list.captured()).includes('50% - 1/2 steps'), 'runs list carries the step fraction');
    assert.ok(stripAnsi(list.captured()).includes('█'), 'runs list carries the progress bar');
  } finally {
    await list.quit();
  }

  const wide = startDrivenApp(React.createElement(App, { manager, initialRunId: run.id }), 110, 35);
  try {
    await wide.waitUntil(() => stripAnsi(wide.captured()).includes('Steps:'), 'run header carries the Steps line at 110 cols');
    const frame = stripAnsi(wide.captured());
    assert.ok(frame.includes('50% - 1/2 steps'), 'terminal-step fraction shown at 110 cols');
    assert.ok(frame.includes('█'), 'progress bar shown at 110 cols');
    assert.ok(maxLineLength(wide.captured()) <= 110, 'no line wider than the terminal');
  } finally {
    await wide.quit();
  }

  const compactTui = startDrivenApp(React.createElement(App, { manager, initialRunId: run.id }), 80, 20);
  try {
    await compactTui.waitUntil(() => stripAnsi(compactTui.captured()).includes('50% - 1/2 steps'), 'fraction survives compact layout');
    const frame = stripAnsi(compactTui.captured());
    assert.ok(!frame.includes('█'), 'compact layout drops the bar');
    assert.ok(!frame.includes('Steps:'), 'compact layout spends no extra row on the Steps line');
    assert.ok(maxLineLength(compactTui.captured()) <= 80, 'no line wider than the terminal');
  } finally {
    await compactTui.quit();
  }

  // Completed runs show no step progress anywhere.
  manager.finishRun(run.id);
  const done = startDrivenApp(React.createElement(App, { manager, initialRunId: run.id }), 110, 35);
  try {
    await done.waitUntil(() => stripAnsi(done.captured()).includes('(of 1)'), 'completed run header renders');
    const frame = stripAnsi(done.captured());
    assert.ok(!frame.includes('Steps:'), 'completed run header has no Steps line');
    assert.ok(!frame.includes('% - 1/2 steps'), 'completed run header has no step fraction');
  } finally {
    await done.quit();
  }
});
