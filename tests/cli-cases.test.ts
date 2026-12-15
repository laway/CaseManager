import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repoRoot = join(import.meta.dirname, '..');
const cli = join(repoRoot, 'dist', 'cli', 'main.js');

// Keep CLI runs out of the real user-level project registry.
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

function runCli(args: string[], cwd: string) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'casemanager-cli-'));
}

test('CLI: init, case create from file, list --json, show, delete guard', () => {
  const dir = tempDir();
  let res = runCli(['--project', dir, 'init'], dir);
  assert.equal(res.status, 0, res.stderr);

  const caseFile = join(dir, 'new-case.json');
  writeFileSync(
    caseFile,
    JSON.stringify({
      title: 'CLI created case',
      suite: 'cli',
      steps: [{ action: 'Do the thing', expected: 'Thing done' }],
    }),
    'utf8',
  );

  res = runCli(['--project', dir, 'case', 'create', '--file', caseFile, '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  const created = JSON.parse(res.stdout) as { id: string };
  assert.equal(created.id, 'cli-created-case');

  res = runCli(['--project', dir, 'case', 'list', '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  const listed = JSON.parse(res.stdout) as Array<{ id: string }>;
  assert.ok(listed.some((c) => c.id === 'cli-created-case'));

  res = runCli(['--project', dir, 'case', 'show', 'cli-created-case'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Do the thing/);

  res = runCli(['--project', dir, 'case', 'delete', 'cli-created-case'], dir);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /--yes/);

  res = runCli(['--project', dir, 'case', 'delete', 'cli-created-case', '--yes'], dir);
  assert.equal(res.status, 0, res.stderr);
});

test('CLI: case create from stdin and from flags', () => {
  const dir = tempDir();
  assert.equal(runCli(['--project', dir, 'init'], dir).status, 0);

  const fromStdin = spawnSync(process.execPath, [cli, '--project', dir, 'case', 'create', '--file', '-', '--json'], {
    cwd: dir,
    encoding: 'utf8',
    input: JSON.stringify({ title: 'Stdin case', steps: [{ action: 'A' }] }),
  });
  assert.equal(fromStdin.status, 0, fromStdin.stderr);
  assert.equal((JSON.parse(fromStdin.stdout) as { id: string }).id, 'stdin-case');

  const fromFlags = runCli(
    ['--project', dir, 'case', 'create', '--title', 'Flag case', '--suite', 'flags', '--step', 'First', '--step', 'Second', '--json'],
    dir,
  );
  assert.equal(fromFlags.status, 0, fromFlags.stderr);
  const created = JSON.parse(fromFlags.stdout) as { steps: Array<{ id: string }> };
  assert.deepEqual(created.steps.map((s) => s.id), ['s1', 's2']);
});

test('CLI: repeatable --precondition creates a checklist; legacy file string becomes one item (AL-14)', () => {
  const dir = tempDir();
  assert.equal(runCli(['--project', dir, 'init'], dir).status, 0);

  let res = runCli(
    [
      '--project', dir, 'case', 'create',
      '--title', 'Precondition flags case',
      '--precondition', 'Server is up',
      '--precondition', 'User is logged in',
      '--step', 'Do it',
      '--json',
    ],
    dir,
  );
  assert.equal(res.status, 0, res.stderr);
  const created = JSON.parse(res.stdout) as { id: string; preconditions: Array<{ id: string; text: string }> };
  assert.deepEqual(created.preconditions, [
    { id: 'p1', text: 'Server is up' },
    { id: 'p2', text: 'User is logged in' },
  ]);

  res = runCli(['--project', dir, 'case', 'show', created.id], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Preconditions:/);
  assert.match(res.stdout, /p1.*Server is up/);
  assert.match(res.stdout, /p2.*User is logged in/);

  const legacyFile = join(dir, 'legacy.json');
  writeFileSync(
    legacyFile,
    JSON.stringify({ title: 'Legacy file case', preconditions: 'Node is on PATH', steps: [{ action: 'A' }] }),
    'utf8',
  );
  res = runCli(['--project', dir, 'case', 'create', '--file', legacyFile, '--json'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual((JSON.parse(res.stdout) as { preconditions: unknown }).preconditions, [{ id: 'p1', text: 'Node is on PATH' }]);
});

test('CLI: --version prints a semver', () => {
  const dir = tempDir();
  const res = runCli(['--version'], dir);
  assert.equal(res.status, 0);
  assert.match(res.stdout.trim(), /^\d+\.\d+\.\d+$/);
});
