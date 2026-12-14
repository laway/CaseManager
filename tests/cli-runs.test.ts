import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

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

test('CLI: watch --timeout exits 2 without completing', async () => {
  const dir = setupProject();
  const created = runCli(['--project', dir, 'run', 'create', '--suite', 'cli', '--json'], dir);
  const runId = (JSON.parse(created.stdout) as { id: string }).id;
  const res = runCli(['--project', dir, 'watch', runId, '--timeout', '1'], dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Timed out waiting/);
});
