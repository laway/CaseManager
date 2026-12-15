import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const repoRoot = join(import.meta.dirname, '..');
const cli = join(repoRoot, 'dist', 'cli', 'main.js');

// Keep CLI runs out of the real user-level project registry.
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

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

test('CLI: two concurrent marks on the same run both persist (run locking)', async () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;

  const runAsync = (args: string[]) =>
    new Promise<{ code: number | null; stderr: string }>((resolvePromise, reject) => {
      const child = spawn(process.execPath, [cli, '--project', dir, ...args], { cwd: dir });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('exit', (code) => resolvePromise({ code, stderr }));
    });

  const [a, b] = await Promise.all([
    runAsync(['mark', runId, 'command-case', 's1', '--status', 'passed', '--note', 'from process A']),
    runAsync(['mark', runId, 'command-case', 's2', '--status', 'passed', '--note', 'from process B']),
  ]);
  assert.equal(a.code, 0, a.stderr);
  assert.equal(b.code, 0, b.stderr);

  const shown = JSON.parse(runCli(['--project', dir, 'run', 'show', runId, '--json'], dir).stdout) as {
    executions: Record<string, { steps: Record<string, { status: string; note: string }> }>;
  };
  const steps = shown.executions['command-case']!.steps;
  assert.equal(steps['s1']!.status, 'passed');
  assert.equal(steps['s1']!.note, 'from process A');
  assert.equal(steps['s2']!.status, 'passed');
  assert.equal(steps['s2']!.note, 'from process B');
});

test('CLI: watch blocks until the run completes, then prints its summary and exits 0', async () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;

  const child = spawn(process.execPath, [cli, '--project', dir, 'watch', runId, '--timeout', '20'], { cwd: dir });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  let exited = false;
  const exitPromise = new Promise<number | null>((resolvePromise) => {
    child.on('exit', (code) => {
      exited = true;
      resolvePromise(code);
    });
  });

  await new Promise((r) => setTimeout(r, 400));
  assert.equal(exited, false, 'watch must keep waiting while the run is pending');

  assert.equal(runCli(['--project', dir, 'mark', runId, 'command-case', '--status', 'passed'], dir).status, 0);

  const code = await Promise.race([
    exitPromise,
    new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('watch did not exit after completion')), 8000)),
  ]);
  assert.equal(code, 0, stderr);
  const summary = JSON.parse(stdout) as { runId: string; status: string; counts: Record<string, number> };
  assert.equal(summary.runId, runId);
  assert.equal(summary.status, 'completed');
  assert.equal(summary.counts.passed, 1);
});

test('CLI: check-update against a stub registry proposes the install command', async () => {
  const dir = setupProject();
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: '99.0.0' }));
  });
  await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  try {
    const port = (server.address() as AddressInfo).port;
    const env = {
      ...process.env,
      CASEMANAGER_UPDATE_REGISTRY_URL: `http://127.0.0.1:${port}/pkg`,
      CASEMANAGER_UPDATE_CACHE: join(dir, 'update-cache.json'),
    };
    // Async spawn, not spawnSync: the stub registry lives in this process, so
    // a synchronous spawn would block its event loop and deadlock the fetch.
    const runCheckUpdate = (args: string[]) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((resolvePromise, reject) => {
        const child = spawn(process.execPath, [cli, '--project', dir, 'check-update', ...args], { cwd: dir, env });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('exit', (code) => resolvePromise({ status: code, stdout, stderr }));
      });
    const asJson = await runCheckUpdate(['--json']);
    assert.equal(asJson.status, 0, asJson.stderr);
    const parsed = JSON.parse(asJson.stdout) as {
      currentVersion: string;
      latestVersion: string;
      updateAvailable: boolean;
      installCommand: string;
    };
    assert.equal(parsed.latestVersion, '99.0.0');
    assert.equal(parsed.updateAvailable, true);
    assert.equal(parsed.installCommand, 'npm install -g @alexlaway/casemanager');

    const human = await runCheckUpdate([]);
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout, /Update available: 99\.0\.0/);
    assert.match(human.stdout, /Install: npm install -g @alexlaway\/casemanager/);
  } finally {
    server.close();
  }
});

test('CLI: precondition checklists gate execute; check-precondition checks/unchecks run and case items (AL-14)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-cli-pre-'));
  assert.equal(runCli(['--project', dir, 'init'], dir).status, 0);
  const caseFile = join(dir, 'guarded.json');
  writeFileSync(
    caseFile,
    JSON.stringify({
      title: 'Guarded CLI case',
      suite: 'cli',
      preconditions: ['Server is up'],
      steps: [
        { action: 'Manual first' },
        { action: 'Run echo', command: `node -e "console.log('guarded-ok')"` },
      ],
    }),
    'utf8',
  );
  assert.equal(runCli(['--project', dir, 'case', 'create', '--file', caseFile], dir).status, 0);

  let res = runCli(
    ['--project', dir, 'run', 'create', '--suite', 'cli', '--title', 'Guarded run', '--precondition', 'Build deployed', '--precondition', 'Staging env', '--json'],
    dir,
  );
  assert.equal(res.status, 0, res.stderr);
  const run = JSON.parse(res.stdout) as {
    id: string;
    preconditions: Array<{ id: string; text: string }>;
    cases: Array<{ preconditions?: Array<{ id: string; text: string }> }>;
  };
  assert.deepEqual(run.preconditions, [
    { id: 'p1', text: 'Build deployed' },
    { id: 'p2', text: 'Staging env' },
  ]);
  assert.deepEqual(run.cases[0]!.preconditions, [{ id: 'p1', text: 'Server is up' }]);
  const runId = run.id;

  res = runCli(['--project', dir, 'run', 'show', runId], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\[ \] p1 Build deployed/);
  assert.match(res.stdout, /preconditions 0\/1 checked/);

  // Execute is gated while anything is unchecked (exit 1 with the blocker named).
  res = runCli(['--project', dir, 'execute', runId, 'guarded-cli-case', 's2', '--yes'], dir);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /unchecked precondition/);
  assert.match(res.stderr, /Build deployed/);
  assert.match(res.stderr, /Server is up/);

  // Manual marking still works unchecked (commands-only gate).
  res = runCli(['--project', dir, 'mark', runId, 'guarded-cli-case', 's1', '--status', 'passed'], dir);
  assert.equal(res.status, 0, res.stderr);

  // Checking only the run level is not enough, and vice versa.
  res = runCli(['--project', dir, 'check-precondition', runId, 'p1', '--executor', 'alice'], dir);
  assert.equal(res.status, 0, res.stderr);
  res = runCli(['--project', dir, 'execute', runId, 'guarded-cli-case', 's2', '--yes'], dir);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /Staging env/);

  assert.equal(runCli(['--project', dir, 'check-precondition', runId, 'p2', '--executor', 'alice'], dir).status, 0);
  res = runCli(['--project', dir, 'check-precondition', runId, 'p1', '--case', 'guarded-cli-case', '--executor', 'bob'], dir);
  assert.equal(res.status, 0, res.stderr);

  res = runCli(['--project', dir, 'execute', runId, 'guarded-cli-case', 's2', '--yes'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /guarded-ok/);

  const shown = JSON.parse(runCli(['--project', dir, 'run', 'show', runId, '--json'], dir).stdout) as {
    preconditionChecks: Record<string, { checkedBy: string }>;
    cases: Array<{ execution: { preconditions: Record<string, { checkedBy: string }> } | null }>;
  };
  assert.equal(shown.preconditionChecks['p1']!.checkedBy, 'alice');
  assert.equal(shown.cases[0]!.execution!.preconditions['p1']!.checkedBy, 'bob');

  // Unchecking the run item gates commands again.
  res = runCli(['--project', dir, 'check-precondition', runId, 'p1', '--uncheck'], dir);
  assert.equal(res.status, 0, res.stderr);
  res = runCli(['--project', dir, 'execute', runId, 'guarded-cli-case', 's2', '--yes'], dir);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /Build deployed/);

  res = runCli(['--project', dir, 'check-precondition', runId, 'p99'], dir);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /does not exist/);
});

test('CLI: run list and run show carry step-level progress alongside case counts (AL-24)', () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--title', 'Progress run', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;
  assert.equal(runCli(['--project', dir, 'mark', runId, 'command-case', 's1', '--status', 'passed'], dir).status, 0);

  // The case still derives pending and the case counts are unchanged, but the
  // step fraction/bar shows the run is a third done.
  const list = runCli(['--project', dir, 'run', 'list'], dir);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /0 passed, 0 failed, 0 blocked, 0 skipped, 1 pending/);
  assert.match(list.stdout, /█-+ 33% - 1\/3 steps/);

  const shown = runCli(['--project', dir, 'run', 'show', runId], dir);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /^Steps: █+-+ 33% - 1\/3 steps$/m);

  const json = runCli(['--project', dir, 'run', 'list', '--json'], dir);
  const [summary] = JSON.parse(json.stdout) as Array<{ terminalSteps: number; totalSteps: number }>;
  assert.equal(summary!.terminalSteps, 1);
  assert.equal(summary!.totalSteps, 3);

  // Completed runs carry no step progress in either view.
  assert.equal(runCli(['--project', dir, 'mark', runId, 'command-case', '--status', 'passed'], dir).status, 0);
  const doneList = runCli(['--project', dir, 'run', 'list'], dir);
  assert.equal(doneList.status, 0, doneList.stderr);
  assert.match(doneList.stdout, /\[completed\]/);
  assert.doesNotMatch(doneList.stdout, /\d+% - \d+\/\d+ steps/);
  const doneShown = runCli(['--project', dir, 'run', 'show', runId], dir);
  assert.equal(doneShown.status, 0, doneShown.stderr);
  assert.doesNotMatch(doneShown.stdout, /^Steps:/m);
});

test('CLI: watch --timeout exits 2 without completing', async () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;
  const res = runCli(['--project', dir, 'watch', runId, '--timeout', '1'], dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Timed out waiting/);
});

test('CLI: run stats with --since <sha> in human and JSON form; bogus sha fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-cli-stats-'));
  const gitOut = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const commit = (message: string): string => {
    writeFileSync(join(dir, 'a.txt'), message, 'utf8');
    gitOut('add', '-A');
    gitOut('-c', 'user.name=Stats Test', '-c', 'user.email=stats@test.invalid', 'commit', '-q', '-m', message);
    return gitOut('rev-parse', 'HEAD');
  };
  gitOut('init', '-q');
  commit('commit a');
  assert.equal(runCli(['--project', dir, 'init'], dir).status, 0);
  const caseFile = join(dir, 'stats-case.json');
  writeFileSync(
    caseFile,
    JSON.stringify({ title: 'Stats case', suite: 'stats', steps: [{ action: 'one' }, { action: 'two' }] }),
    'utf8',
  );
  assert.equal(runCli(['--project', dir, 'case', 'create', '--file', caseFile], dir).status, 0);

  const first = runCli(['--project', dir, 'run', 'create', '--json'], dir);
  assert.equal(first.status, 0, first.stderr);
  const firstRunId = (JSON.parse(first.stdout) as { id: string }).id;
  assert.equal(runCli(['--project', dir, 'mark', firstRunId, 'stats-case', '--status', 'passed'], dir).status, 0);

  const shaB = commit('commit b');
  const second = runCli(['--project', dir, 'run', 'create', '--json'], dir);
  assert.equal(second.status, 0, second.stderr);
  const secondRunId = (JSON.parse(second.stdout) as { id: string }).id;
  assert.equal(runCli(['--project', dir, 'mark', secondRunId, 'stats-case', '--status', 'failed'], dir).status, 0);

  let res = runCli(['--project', dir, 'run', 'stats'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Run statistics \(all runs\)/);
  assert.match(res.stdout, /Runs: 2 in scope of 2 total/);
  assert.match(res.stdout, /stats-case - Stats case \[stats\] - 2 run\(s\)/);
  assert.match(res.stdout, /FLAKY/);

  res = runCli(['--project', dir, 'run', 'stats', '--since', shaB.slice(0, 7)], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, new RegExp(`Run statistics \\(since ${shaB.slice(0, 7)}\\)`));
  assert.match(res.stdout, /Runs: 1 in scope of 2 total \(excluded: 0 no base commit, 0 unresolvable base commit, 1 before commit\)/);

  res = runCli(['--project', dir, 'run', 'stats', '--since', shaB, '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  const stats = JSON.parse(res.stdout) as {
    runsInScope: number;
    perCase: Array<{ caseId: string; failed: number; flaky: boolean }>;
  };
  assert.equal(stats.runsInScope, 1);
  const entry = stats.perCase.find((c) => c.caseId === 'stats-case');
  assert.ok(entry, 'per-case entry for stats-case');
  assert.equal(entry.failed, 1);
  assert.equal(entry.flaky, false);

  res = runCli(['--project', dir, 'run', 'stats', '--since', 'no-such-commit-xyz'], dir);
  assert.notEqual(res.status, 0);
  assert.match(`${res.stderr}${res.stdout}`, /Cannot resolve commit "no-such-commit-xyz"/);
});
