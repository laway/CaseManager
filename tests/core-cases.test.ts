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

test('unsupported schemaVersion in config is rejected clearly', () => {
  const { dir, manager } = initialized();
  const cfgPath = join(dir, '.casemanager', 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
  cfg.schemaVersion = 99;
  writeFileSync(cfgPath, JSON.stringify(cfg), 'utf8');
  assert.throws(() => manager.loadConfig(), /Unsupported schemaVersion 99/);
});
