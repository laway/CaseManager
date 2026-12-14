import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager, slugify } from '../src/core/manager.ts';

function tempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-test-'));
  return dir;
}

function initialized(): { dir: string; manager: CaseManager } {
  const dir = tempProject();
  const { manager } = CaseManager.initProject(dir);
  return { dir, manager };
}

const input = {
  title: 'Login with expired token',
  suite: 'auth',
  tags: ['smoke'],
  steps: [{ action: 'POST /login', expected: '401' }, { action: 'Check message', command: `node -e "console.log('x')"` }],
};

test('init creates config, cases dir, runs dir and a readable sample case', () => {
  const { dir, manager } = initialized();
  assert.ok(existsSync(join(dir, '.casemanager', 'config.json')));
  assert.ok(existsSync(join(dir, '.casemanager', 'cases')));
  assert.ok(existsSync(join(dir, '.casemanager', 'runs')));
  const cases = manager.listCases();
  assert.equal(cases.length, 1);
  assert.equal(cases[0]!.suite, 'sample');
  const raw = readFileSync(join(dir, '.casemanager', 'cases', `${cases[0]!.id}.json`), 'utf8');
  assert.ok(raw.endsWith('\n'));
  assert.deepEqual(JSON.parse(raw), cases[0]);
});

test('init refuses an already initialized project', () => {
  const { dir } = initialized();
  assert.throws(() => CaseManager.initProject(dir), /already initialized/);
});

test('createCase slugs the title, assigns step ids and round-trips through disk', () => {
  const { manager } = initialized();
  const created = manager.createCase(input);
  assert.equal(created.id, 'login-with-expired-token');
  assert.deepEqual(created.steps.map((s) => s.id), ['s1', 's2']);
  assert.deepEqual(manager.getCase(created.id), created);
});

test('slug collisions get -2 suffixes', () => {
  const { manager } = initialized();
  manager.createCase(input);
  const second = manager.createCase(input);
  assert.equal(second.id, 'login-with-expired-token-2');
});

test('slugify handles punctuation and empty results', () => {
  assert.equal(slugify('  Hello,   World! '), 'hello-world');
  assert.equal(slugify('!!!'), 'case');
});

test('invalid case input is rejected naming the field', () => {
  const { manager } = initialized();
  assert.throws(() => manager.createCase({ title: 'x', steps: [] }), /steps/);
  assert.throws(() => manager.createCase({ steps: [{ action: 'a' }] }), /title/);
  assert.throws(() => manager.createCase({ title: 'x', steps: [{ action: 'a' }, { id: 's1', action: 'b' }, { id: 's1', action: 'c' }] }), /Duplicate step id/);
});

test('listCases filters by suite, tag and search', () => {
  const { manager } = initialized();
  manager.createCase(input);
  manager.createCase({ title: 'Other thing', suite: 'billing', steps: [{ action: 'Pay' }] });
  assert.deepEqual(manager.listCases({ suite: 'auth' }).map((c) => c.id), ['login-with-expired-token']);
  // The init sample case also carries the smoke tag, so membership (not exact equality) is the contract here.
  assert.ok(manager.listCases({ tag: 'smoke' }).map((c) => c.id).includes('login-with-expired-token'));
  assert.deepEqual(manager.listCases({ suite: 'auth', tag: 'smoke' }).map((c) => c.id), ['login-with-expired-token']);
  assert.deepEqual(manager.listCases({ search: 'expired' }).map((c) => c.id), ['login-with-expired-token']);
  assert.equal(manager.listCases({ search: 'nope' }).length, 0);
});

test('updateCase keeps id and createdAt, rejects id changes', () => {
  const { manager } = initialized();
  const created = manager.createCase(input);
  const updated = manager.updateCase(created.id, { ...input, title: 'Renamed title' });
  assert.equal(updated.id, created.id);
  assert.equal(updated.createdAt, created.createdAt);
  assert.equal(updated.title, 'Renamed title');
  assert.throws(() => manager.updateCase(created.id, { ...input, id: 'different' }), /immutable/);
});

test('deleteCase removes the file; getCase then throws not found', () => {
  const { dir, manager } = initialized();
  const created = manager.createCase(input);
  manager.deleteCase(created.id);
  assert.ok(!existsSync(join(dir, '.casemanager', 'cases', `${created.id}.json`)));
  assert.throws(() => manager.getCase(created.id), /not found/);
});

test('path traversal ids are rejected', () => {
  const { manager } = initialized();
  assert.throws(() => manager.getCase('../config'), /Invalid case id/);
});

test('discovery walks up from a nested directory and --project equivalents win', () => {
  const { dir } = initialized();
  const nested = join(dir, 'a', 'b');
  mkdirSync(nested, { recursive: true });
  assert.equal(CaseManager.open({ cwd: nested }).projectRoot, dir);

  const other = tempProject();
  CaseManager.initProject(other);
  assert.equal(CaseManager.open({ cwd: nested, project: other }).projectRoot, other);

  const uninitialized = tempProject();
  assert.throws(() => CaseManager.open({ cwd: uninitialized }), /\.casemanager\/config\.json|init/);
});

test('preconditions: legacy string, string list and item list all normalize to {id,text} items (AL-14)', () => {
  const { manager } = initialized();
  const legacy = manager.createCase({ ...input, title: 'Legacy string pre', preconditions: 'Node is on PATH' });
  assert.deepEqual(legacy.preconditions, [{ id: 'p1', text: 'Node is on PATH' }]);

  const list = manager.createCase({ ...input, title: 'String list pre', preconditions: ['Server is up', 'User is logged in'] });
  assert.deepEqual(list.preconditions, [
    { id: 'p1', text: 'Server is up' },
    { id: 'p2', text: 'User is logged in' },
  ]);

  const items = manager.createCase({
    ...input,
    title: 'Item list pre',
    preconditions: [{ id: 'env', text: 'Staging env' }, { text: 'Seed data loaded' }],
  });
  assert.deepEqual(items.preconditions, [
    { id: 'env', text: 'Staging env' },
    { id: 'p2', text: 'Seed data loaded' },
  ]);

  assert.throws(
    () => manager.createCase({ ...input, title: 'Dup pre', preconditions: [{ id: 'p1', text: 'a' }, { id: 'p1', text: 'b' }] }),
    /Duplicate precondition id "p1"/,
  );

  // Case search covers precondition texts too.
  assert.deepEqual(manager.listCases({ search: 'staging env' }).map((c) => c.id), [items.id]);
});

test('preconditions: a legacy free-text case file still loads and migrates on update (AL-14)', () => {
  const { dir, manager } = initialized();
  const path = join(dir, '.casemanager', 'cases', 'legacy-manual-case.json');
  writeFileSync(
    path,
    JSON.stringify({
      schemaVersion: 1,
      id: 'legacy-manual-case',
      title: 'Legacy manual case',
      suite: 'legacy',
      tags: [],
      preconditions: 'A logged-in browser session',
      steps: [{ id: 's1', action: 'Open settings' }],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }),
    'utf8',
  );
  assert.deepEqual(manager.getCase('legacy-manual-case').preconditions, [{ id: 'p1', text: 'A logged-in browser session' }]);

  const updated = manager.updateCase('legacy-manual-case', {
    title: 'Legacy manual case',
    suite: 'legacy',
    preconditions: 'A logged-in browser session',
    steps: [{ action: 'Open settings' }],
  });
  assert.deepEqual(updated.preconditions, [{ id: 'p1', text: 'A logged-in browser session' }]);
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { preconditions: unknown };
  assert.deepEqual(raw.preconditions, [{ id: 'p1', text: 'A logged-in browser session' }]);
});

test('unsupported schemaVersion in config is rejected clearly', () => {
  const { dir, manager } = initialized();
  const cfgPath = join(dir, '.casemanager', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
  cfg.schemaVersion = 99;
  writeFileSync(cfgPath, JSON.stringify(cfg), 'utf8');
  assert.throws(() => manager.loadConfig(), /Unsupported schemaVersion 99/);
});
