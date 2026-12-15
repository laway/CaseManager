import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { isInitialized } from './store.js';

/**
 * User-level registry of known projects, so one TUI instance can browse and
 * switch between every project on this machine. The file lives outside any
 * project (`~/.casemanager/projects.json`, next to the update-check cache);
 * `CASEMANAGER_HOME` points it at another folder - tests use that to stay
 * out of the real registry. A project is remembered when it is initialized
 * (`casemanager init`), opened through the CLI (`getManager`), or picked /
 * added from inside the TUI. Entries whose folder no longer holds a
 * `.casemanager/config.json` are dropped from the listing, so moving or
 * deleting a project never leaves a dead row that errors on pick.
 */
export interface KnownProject {
  path: string;
  /** ISO timestamp of the last remember, or null for the current project when it is not registered yet. */
  lastUsedAt: string | null;
}

export interface ProjectRegistryOptions {
  /** Registry folder override; defaults to CASEMANAGER_HOME or ~/.casemanager. */
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export function registryDir(opts: ProjectRegistryOptions = {}): string {
  if (opts.homeDir) return resolve(opts.homeDir);
  const env = opts.env ?? process.env;
  if (env.CASEMANAGER_HOME) return resolve(env.CASEMANAGER_HOME);
  return join(homedir(), '.casemanager');
}

export function registryPath(opts: ProjectRegistryOptions = {}): string {
  return join(registryDir(opts), 'projects.json');
}

function pathKey(path: string): string {
  const resolved = resolve(path);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

interface RegistryFile {
  schemaVersion: 1;
  projects: { path: string; lastUsedAt: string }[];
}

/** Tolerant read: a missing or corrupt registry is an empty list, never an error. */
function readRegistry(opts: ProjectRegistryOptions): { path: string; lastUsedAt: string }[] {
  try {
    const raw = JSON.parse(readFileSync(registryPath(opts), 'utf8')) as { projects?: unknown };
    if (!Array.isArray(raw.projects)) return [];
    return raw.projects.filter(
      (p): p is { path: string; lastUsedAt: string } =>
        p !== null && typeof p === 'object' && typeof (p as { path?: unknown }).path === 'string' && (p as { path: string }).path.length > 0,
    ).map((p) => ({
      path: p.path,
      lastUsedAt: typeof p.lastUsedAt === 'string' && p.lastUsedAt ? p.lastUsedAt : '',
    }));
  } catch {
    return [];
  }
}

function writeRegistry(entries: { path: string; lastUsedAt: string }[], opts: ProjectRegistryOptions): void {
  const path = registryPath(opts);
  mkdirSync(dirname(path), { recursive: true });
  const file: RegistryFile = { schemaVersion: 1, projects: entries };
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Every remembered project that still exists, most recently used first.
 * `currentRoot` (the project a TUI session started in) is included even
 * when it has not been registered yet, so the picker always lists it.
 */
export function listKnownProjects(opts: ProjectRegistryOptions & { currentRoot?: string } = {}): KnownProject[] {
  const byKey = new Map<string, KnownProject>();
  for (const entry of readRegistry(opts)) {
    const root = resolve(entry.path);
    const key = pathKey(root);
    if (byKey.has(key) || !isInitialized(root)) continue;
    byKey.set(key, { path: root, lastUsedAt: entry.lastUsedAt || null });
  }
  if (opts.currentRoot) {
    const root = resolve(opts.currentRoot);
    const key = pathKey(root);
    if (!byKey.has(key) && isInitialized(root)) {
      byKey.set(key, { path: root, lastUsedAt: null });
    }
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.lastUsedAt && b.lastUsedAt) return b.lastUsedAt.localeCompare(a.lastUsedAt);
    if (a.lastUsedAt) return -1;
    if (b.lastUsedAt) return 1;
    return a.path.localeCompare(b.path);
  });
}

/**
 * Record a project as used now (most recently used first) and return the
 * refreshed listing. Dead entries (folder gone or uninitialized) are pruned
 * from the file while writing. Throws on filesystem errors - callers that
 * must not break (CLI open, TUI switch) catch and continue.
 */
export function rememberProject(projectRoot: string, opts: ProjectRegistryOptions = {}): KnownProject[] {
  const root = resolve(projectRoot);
  const now = new Date().toISOString();
  const entries = readRegistry(opts).filter((e) => {
    const candidate = resolve(e.path);
    return pathKey(candidate) !== pathKey(root) && isInitialized(candidate);
  });
  entries.unshift({ path: root, lastUsedAt: now });
  writeRegistry(entries, opts);
  return listKnownProjects({ ...opts, currentRoot: root });
}

/**
 * Resolve a user-typed folder to the project root at or above it: the typed
 * folder itself when initialized, else the nearest initialized ancestor
 * (so a subfolder of a project works). A leading `~/` expands to the home
 * folder. Throws a plain message the TUI/CLI can show as-is.
 */
export function resolveProjectPath(input: string, opts: { cwd?: string } = {}): string {
  const trimmed = input.trim().replace(/^~(?=$|[\\/])/, homedir());
  if (!trimmed) throw new Error('No folder given - type the path of a project folder');
  let dir = resolve(opts.cwd ?? process.cwd(), trimmed);
  for (;;) {
    if (isInitialized(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`No .casemanager/config.json at or above ${resolve(opts.cwd ?? process.cwd(), trimmed)} - run "casemanager init" in your project first`);
}
