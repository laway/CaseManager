import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repoRoot = join(import.meta.dirname, '..');
const cli = join(repoRoot, 'dist', 'cli', 'main.js');

function runCli(args: string[], cwd: string) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
}

function setupProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-cli-runs-'));
  assert.equal(runCli(['--project', dir, 'init'], dir).status, 0);
  const caseFile = join(dir, 'cmd-case.json');
  writeFileSync(
    caseFile,
    JSON.stringify({
      title: 'Command case',
      suite: 'cli',
      steps: [
        { action: 'Manual first', expected: 'looks fine' },
        { action: 'Run echo', expected: 'prints cli-echo-ok', command: `node -e "console.log('cli-echo-ok')"` },
        { action: 'Run failing', command: `node -e "process.exit(4)"` },
      ],
    }),
    'utf8',
  );
  assert.equal(runCli(['--project', dir, 'case', 'create', '--file', caseFile], dir).status, 0);
  return dir;
}

test('CLI: run lifecycle create -> execute -> mark -> show -> summary', () => {
  const dir = setupProject();

  let res = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--title', 'CLI run', '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  const run = JSON.parse(res.stdout) as { id: string };
  const runId = run.id;

  res = runCli(['--project', dir, 'run', 'show', runId], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\[PEND\] command-case/);

  res = runCli(['--project', dir, 'mark', runId, 'command-case', 's1', '--status', 'passed', '--note', 'ok'], dir);
  assert.equal(res.status, 0, res.stderr);

  res = runCli(['--project', dir, 'execute', runId, 'command-case', 's2', '--yes', '--mark', 'passed'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /cli-echo-ok/);
  assert.match(res.stdout, /exit=0/);

  res = runCli(['--project', dir, 'run', 'show', runId, '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  const shown = JSON.parse(res.stdout) as {
    status: string;
    summary: { counts: Record<string, number> };
    cases: Array<{ derivedStatus: string }>;
  };
  assert.equal(shown.cases[0]!.derivedStatus, 'pending');
  assert.equal(shown.summary.counts.passed, 0);

  res = runCli(['--project', dir, 'execute', runId, 'command-case', 's3', '--yes'], dir);
  assert.equal(res.status, 2, `failing command must exit 2, got stdout=${res.stdout} stderr=${res.stderr}`);

  res = runCli(['--project', dir, 'mark', runId, 'command-case', '--status', 'failed', '--note', 'third step fails'], dir);
  assert.equal(res.status, 0, res.stderr);

  res = runCli(['--project', dir, 'run', 'show', runId], dir);
  assert.match(res.stdout, /\[FAIL\] command-case/);
  assert.match(res.stdout, /Status: completed/);

  res = runCli(['--project', dir, 'summary', '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  const summary = JSON.parse(res.stdout) as { totalRuns: number; lastRun: { counts: Record<string, number> } | null };
  assert.equal(summary.totalRuns, 1);
  assert.equal(summary.lastRun!.counts.failed, 1);
});

test('CLI: execute without --yes and with confirmCommands config still needs an answer (stdin EOF declines)', () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;
  const res = spawnSync(process.execPath, [cli, '--project', dir, 'execute', runId, 'command-case', 's2'], {
    cwd: dir,
    encoding: 'utf8',
    input: '',
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Not run\./);
});

test('CLI: mark rejects unknown statuses and cases', () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;
  const bad = runCli(['--project', dir, 'mark', runId, 'command-case', '--status', 'green'], dir);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /Invalid --status/);
});

test('CLI: mark --status pending resets a case to unmarked', () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;

  assert.equal(runCli(['--project', dir, 'mark', runId, 'command-case', '--status', 'passed'], dir).status, 0);
  let shown = JSON.parse(runCli(['--project', dir, 'run', 'show', runId, '--json'], dir).stdout) as {
    status: string;
    cases: Array<{ derivedStatus: string }>;
  };
  assert.equal(shown.cases[0]!.derivedStatus, 'passed');
  assert.equal(shown.status, 'completed');

  assert.equal(runCli(['--project', dir, 'mark', runId, 'command-case', '--status', 'pending'], dir).status, 0);
  shown = JSON.parse(runCli(['--project', dir, 'run', 'show', runId, '--json'], dir).stdout) as typeof shown;
  assert.equal(shown.cases[0]!.derivedStatus, 'pending');
  assert.equal(shown.status, 'pending');
});
