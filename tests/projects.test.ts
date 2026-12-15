import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';
import { listKnownProjects, rememberProject, registryDir, resolveProjectPath } from '../src/core/projects.ts';

const repoRoot = join(import.meta.dirname, '..');
const cli = join(repoRoot, 'dist', 'cli', 'main.js');

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('registry: remember lists most-recent first, dedupes, and includes the current project', () => {
  const home = tempDir('casemanager-home-');
  const a = CaseManager.initProject(tempDir('casemanager-proj-a-')).manager.projectRoot;
  const b = CaseManager.initProject(tempDir('casemanager-proj-b-')).manager.projectRoot;

  assert.deepEqual(listKnownProjects({ homeDir: home }), [], 'empty registry lists nothing');

  rememberProject(a, { homeDir: home });
  rememberProject(b, { homeDir: home });
  assert.deepEqual(
    listKnownProjects({ homeDir: home }).map((p) => p.path),
    [b, a],
    'most recently remembered first',
  );

  rememberProject(a, { homeDir: home });
  const after = listKnownProjects({ homeDir: home });
  assert.deepEqual(after.map((p) => p.path), [a, b], 're-remembering moves the project to the front without duplicating it');
  assert.ok(after.every((p) => p.lastUsedAt), 'remembered entries carry a timestamp');

  const c = CaseManager.initProject(tempDir('casemanager-proj-c-')).manager.projectRoot;
  const withCurrent = listKnownProjects({ homeDir: home, currentRoot: c });
  assert.ok(withCurrent.some((p) => p.path === c && p.lastUsedAt === null), 'unregistered current project is listed with no timestamp');
});

test('registry: projects whose folder is gone or uninitialized drop out, corrupt file reads as empty', () => {
  const home = tempDir('casemanager-home-');
  const a = CaseManager.initProject(tempDir('casemanager-proj-a-')).manager.projectRoot;
  const b = CaseManager.initProject(tempDir('casemanager-proj-b-')).manager.projectRoot;
  rememberProject(a, { homeDir: home });
  rememberProject(b, { homeDir: home });

  rmSync(join(a, '.casemanager', 'config.json'));
  assert.deepEqual(
    listKnownProjects({ homeDir: home }).map((p) => p.path),
    [b],
    'uninitialized project is not listed',
  );

  rememberProject(b, { homeDir: home });
  const raw = JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')) as { projects: { path: string }[] };
  assert.deepEqual(raw.projects.map((p) => p.path), [b], 'remember prunes the dead entry from the file');

  writeFileSync(join(home, 'projects.json'), '{ not json', 'utf8');
  assert.deepEqual(listKnownProjects({ homeDir: home }), [], 'corrupt registry lists nothing instead of throwing');
  assert.equal(listKnownProjects({ homeDir: home, currentRoot: b })[0]?.path, b, 'current project still listed over a corrupt registry');
});

test('registryDir: homeDir wins, then CASEMANAGER_HOME, then ~/.casemanager', () => {
  assert.equal(registryDir({ homeDir: '/somewhere/else' }), resolve('/somewhere/else'));
  assert.equal(registryDir({ env: { CASEMANAGER_HOME: '/env/home' } as NodeJS.ProcessEnv }), resolve('/env/home'));
  assert.equal(registryDir({ env: {} as NodeJS.ProcessEnv }), join(homedir(), '.casemanager'));
});

test('resolveProjectPath: exact folder, subfolder walk-up, and clear errors', () => {
  const root = CaseManager.initProject(tempDir('casemanager-proj-root-')).manager.projectRoot;
  const sub = join(root, 'deep', 'inside');
  mkdirSync(sub, { recursive: true });

  assert.equal(resolveProjectPath(root), root);
  assert.equal(resolveProjectPath(sub), root, 'a subfolder resolves to its project');

  const missing = join(tempDir('casemanager-nowhere-'), 'nope');
  assert.throws(() => resolveProjectPath(missing), /No \.casemanager\/config\.json at or above/, 'uninitialized path errors');
  assert.throws(() => resolveProjectPath('   '), /No folder given/);
  assert.throws(() => resolveProjectPath('~'), /No \.casemanager\/config\.json/, 'bare ~ expands to the home folder (not a project)');
});

test('CLI wiring: init and --project commands remember their project', () => {
  const home = tempDir('casemanager-home-');
  const env = { ...process.env, CASEMANAGER_HOME: home, CASEMANAGER_NO_UPDATE_CHECK: '1' };

  const initDir = tempDir('casemanager-cli-init-');
  const initRes = spawnSync(process.execPath, [cli, 'init', initDir], { encoding: 'utf8', env });
  assert.equal(initRes.status, 0, `init failed: ${initRes.stderr}`);
  assert.deepEqual(listKnownProjects({ homeDir: home }).map((p) => p.path), [resolve(initDir)], 'init registers the new project');

  const otherDir = CaseManager.initProject(tempDir('casemanager-cli-other-')).manager.projectRoot;
  const listRes = spawnSync(process.execPath, [cli, '--project', otherDir, 'case', 'list'], { encoding: 'utf8', env });
  assert.equal(listRes.status, 0, `case list failed: ${listRes.stderr}`);
  assert.deepEqual(
    listKnownProjects({ homeDir: home }).map((p) => p.path),
    [otherDir, resolve(initDir)],
    'a --project CLI run registers its project most recently',
  );
});
