import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

type Env = Record<string, string | undefined>;

export interface Harness {
  id: string;
  label: string;
  /** Executable name that marks the tool as installed when found on PATH. */
  command: string;
  /** The tool's user-level config directory; also marks it installed when it exists. Skills go in <root>/skills. */
  root(env: Env, home: string): string;
  /** Project-level skills directory, relative to the project root. */
  project: string;
}

export const HARNESSES: readonly Harness[] = [
  { id: 'claude', label: 'Claude Code', command: 'claude', root: (e, h) => e.CLAUDE_CONFIG_DIR ?? join(h, '.claude'), project: '.claude/skills' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', root: (e, h) => join(e.XDG_CONFIG_HOME ?? join(h, '.config'), 'opencode'), project: '.opencode/skills' },
  { id: 'codex', label: 'Codex CLI', command: 'codex', root: (e, h) => e.CODEX_HOME ?? join(h, '.codex'), project: '.agents/skills' },
  { id: 'cursor', label: 'Cursor', command: 'cursor', root: (_e, h) => join(h, '.cursor'), project: '.cursor/skills' },
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', root: (_e, h) => join(h, '.gemini'), project: '.gemini/skills' },
  { id: 'copilot', label: 'GitHub Copilot CLI', command: 'copilot', root: (_e, h) => join(h, '.copilot'), project: '.github/skills' },
];

function onPath(command: string, env: Env): boolean {
  const exts = process.platform === 'win32' ? ['', ...(env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')] : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const ext of exts) if (existsSync(join(dir, command + ext))) return true;
  }
  return false;
}

export function isInstalled(h: Harness, env: Env = process.env, home: string = homedir()): boolean {
  return existsSync(h.root(env, home)) || onPath(h.command, env);
}

export function skillTarget(h: Harness, scope: 'user' | 'project', projectRoot: string, env: Env = process.env, home: string = homedir()): string {
  const base = scope === 'project' ? join(projectRoot, h.project) : join(h.root(env, home), 'skills');
  return join(base, 'casemanager', 'SKILL.md');
}

export type SkillStatus = 'installed' | 'updated' | 'up-to-date' | 'kept';

/**
 * Copy the skill to `target`. An identical copy is left alone; a differing one
 * is replaced after saving it as SKILL.md.bak (one backup, overwritten each
 * time), unless keep is set, which leaves it untouched.
 */
export function copySkill(source: string, target: string, keep = false): SkillStatus {
  let replaced = false;
  if (existsSync(target)) {
    if (readFileSync(target, 'utf8') === readFileSync(source, 'utf8')) return 'up-to-date';
    if (keep) return 'kept';
    copyFileSync(target, `${target}.bak`);
    replaced = true;
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  return replaced ? 'updated' : 'installed';
}
