import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';
import { HARNESSES, copySkill, isInstalled, skillTarget } from '../src/core/skills.ts';

process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';
const repoRoot = join(import.meta.dirname, '..');
const cliJs = join(repoRoot, 'dist', 'cli', 'main.js');
const source = join(repoRoot, 'skills', 'casemanager', 'SKILL.md');

test('harness detection: config dir or PATH; only detected tools are targeted', () => {
  const home = mkdtempSync(join(tmpdir(), 'cm-home-'));
  const bin = mkdtempSync(join(tmpdir(), 'cm-bin-'));
  mkdirSync(join(home, '.claude'));
  mkdirSync(join(home, '.config', 'opencode'), { recursive: true });
  writeFileSync(join(bin, process.platform === 'win32' ? 'codex.exe' : 'codex'), '');
  const env = { PATH: bin, PATHEXT: '.EXE' };
  const detected = HARNESSES.filter((h) => isInstalled(h, env, home)).map((h) => h.id);
  assert.deepEqual(detected, ['claude', 'opencode', 'codex']);
  assert.equal(skillTarget(HARNESSES.find((h) => h.id === 'opencode')!, 'user', '', env, home), join(home, '.config', 'opencode', 'skills', 'casemanager', 'SKILL.md'));
  assert.equal(skillTarget(HARNESSES.find((h) => h.id === 'codex')!, 'project', '/proj', env, home), join('/proj', '.agents/skills', 'casemanager', 'SKILL.md'));
  // env overrides win
  assert.equal(skillTarget(HARNESSES.find((h) => h.id === 'claude')!, 'user', '', { CLAUDE_CONFIG_DIR: '/cfg' }, home), join('/cfg', 'skills', 'casemanager', 'SKILL.md'));
});

test('copySkill: installs, is idempotent, replaces a changed copy with a backup, --keep leaves it', () => {
  const target = join(mkdtempSync(join(tmpdir(), 'cm-skill-')), 'a', 'casemanager', 'SKILL.md');
  assert.equal(copySkill(source, target, false), 'installed');
  assert.match(readFileSync(target, 'utf8'), /^---\nname: casemanager\n/);
  assert.equal(copySkill(source, target, false), 'up-to-date');
  writeFileSync(target, 'local edit');
  assert.equal(copySkill(source, target, true), 'kept');
  assert.equal(readFileSync(target, 'utf8'), 'local edit');
  assert.equal(existsSync(`${target}.bak`), false);
  assert.equal(copySkill(source, target), 'updated');
  assert.equal(readFileSync(`${target}.bak`, 'utf8'), 'local edit');
  assert.match(readFileSync(target, 'utf8'), /^---\nname: casemanager/);
  assert.equal(copySkill(source, target), 'up-to-date');
});

test('casemanager install-skill: --list, --harness, --dir, unknown harness', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-proj-'));
  CaseManager.initProject(dir);
  const run = (...a: string[]) => execFileSync(process.execPath, [cliJs, '--project', dir, 'install-skill', ...a], { encoding: 'utf8' });
  assert.match(run('--list'), /claude\s+Claude Code/);
  const out = run('--harness', 'claude,codex', '--scope', 'project');
  assert.match(out, /Claude Code: installed .*\.claude[\\/]skills/);
  assert.match(out, /Codex CLI: installed .*\.agents[\\/]skills/);
  assert.ok(existsSync(join(dir, '.claude', 'skills', 'casemanager', 'SKILL.md')));
  assert.ok(existsSync(join(dir, '.agents', 'skills', 'casemanager', 'SKILL.md')));
  assert.ok(!existsSync(join(dir, '.opencode')));
  assert.match(run('--harness', 'claude', '--scope', 'project'), /already up to date/);
  const claudeSkill = join(dir, '.claude', 'skills', 'casemanager', 'SKILL.md');
  writeFileSync(claudeSkill, 'my edit');
  assert.match(run('--harness', 'claude', '--scope', 'project', '--keep'), /kept/);
  assert.equal(readFileSync(claudeSkill, 'utf8'), 'my edit');
  assert.match(run('--harness', 'claude', '--scope', 'project'), /updated \(previous copy saved as SKILL\.md\.bak\)/);
  assert.equal(readFileSync(`${claudeSkill}.bak`, 'utf8'), 'my edit');
  assert.match(run('--dir', join(dir, 'out')), /custom dir: installed/);
  assert.throws(() => run('--harness', 'vim'), /Unknown --harness "vim"/);
});

test('casemanager install-skill with no flags: installs only into detected tools, errors when none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-proj-'));
  CaseManager.initProject(dir);
  const home = mkdtempSync(join(tmpdir(), 'cm-home-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: '', Path: '', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', XDG_CONFIG_HOME: '' };
  delete (env as Record<string, string | undefined>).CLAUDE_CONFIG_DIR;
  delete (env as Record<string, string | undefined>).CODEX_HOME;
  delete (env as Record<string, string | undefined>).XDG_CONFIG_HOME;
  const run = () => execFileSync(process.execPath, [cliJs, '--project', dir, 'install-skill'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.throws(run, /No supported AI coding tool detected/);
  mkdirSync(join(home, '.codex'));
  mkdirSync(join(home, '.gemini'));
  const out = run();
  assert.match(out, /Codex CLI: installed/);
  assert.match(out, /Gemini CLI: installed/);
  assert.ok(existsSync(join(home, '.codex', 'skills', 'casemanager', 'SKILL.md')));
  assert.ok(existsSync(join(home, '.gemini', 'skills', 'casemanager', 'SKILL.md')));
  assert.ok(!existsSync(join(home, '.claude')), 'a tool that is not installed gets nothing');
});
