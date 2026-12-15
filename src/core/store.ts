import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ConfigSchema, RunSchema, TestCaseSchema, type ProjectConfig, type TestCase, type TestRun } from './types.js';

export const DATA_DIR = '.casemanager';
export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function assertValidId(id: string, label: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new Error(`Invalid ${label} "${id}": use lowercase letters, digits and single hyphens`);
  }
}

export function dataDirOf(projectRoot: string): string {
  return join(projectRoot, DATA_DIR);
}

/**
 * Cheap change detector for the fs.watch poll fallbacks (TUI, web, MCP):
 * `name:mtime:size` per JSON file in each dir, joined per dir. A missing
 * dir contributes '' so its later appearance changes the signature. Polling
 * this covers the cases fs.watch never recovers from: a dir missing at
 * watch time (watch() throws - e.g. a fresh clone has no runs/ folder,
 * since git does not track empty directories) and a dir removed and
 * recreated while watched (the watcher stays bound to the deleted dir).
 */
export function jsonDirSignature(dirs: readonly string[]): string {
  return dirs
    .map((dir) => {
      try {
        return readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .sort()
          .map((f) => {
            try {
              const s = statSync(join(dir, f));
              return `${f}:${s.mtimeMs}:${s.size}`;
            } catch {
              return f;
            }
          })
          .join(',');
      } catch {
        return '';
      }
    })
    .join('|');
}

export function findProjectRoot(opts: { project?: string; cwd?: string } = {}): string {
  const explicit = opts.project ?? process.env.CASEMANAGER_PROJECT;
  if (explicit) {
    const root = resolve(explicit);
    if (!existsSync(join(dataDirOf(root), 'config.json'))) {
      throw new Error(`No ${DATA_DIR}/config.json under ${root} - run "casemanager init" there first`);
    }
    return root;
  }
  let dir = resolve(opts.cwd ?? process.cwd());
  for (;;) {
    if (existsSync(join(dataDirOf(dir), 'config.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    `No ${DATA_DIR}/config.json found walking up from ${resolve(opts.cwd ?? process.cwd())} - run "casemanager init" in your project first`,
  );
}

export function isInitialized(projectRoot: string): boolean {
  return existsSync(join(dataDirOf(projectRoot), 'config.json'));
}

function atomicWriteJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function readJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`Cannot read ${path}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Invalid JSON in ${path}`);
  }
}

/**
 * Legacy precondition forms in stored files (AL-14): a free-text string or a
 * plain string list becomes {id, text} items on load, so old case/run files
 * stay readable under schemaVersion 1. The stored schema stays strict items;
 * saving a case later writes the migrated list form. Mutates the freshly
 * parsed JSON object; unrecognized shapes are left for the schema to reject.
 */
function normalizeStoredPreconditions(holder: Record<string, unknown>, path: string): void {
  if (!('preconditions' in holder)) return;
  const raw = holder.preconditions;
  if (typeof raw === 'string') {
    if (raw) holder.preconditions = [{ id: 'p1', text: raw }];
    else delete holder.preconditions;
    return;
  }
  if (!Array.isArray(raw)) return;
  if (raw.length === 0) {
    delete holder.preconditions;
    return;
  }
  const seen = new Set<string>();
  holder.preconditions = raw.map((item, index) => {
    let out: unknown = item;
    if (typeof item === 'string') {
      out = { id: `p${index + 1}`, text: item };
    } else if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      out = { id: typeof obj.id === 'string' && obj.id ? obj.id : `p${index + 1}`, text: obj.text };
    }
    const id = (out as { id?: unknown } | null)?.id;
    if (typeof id === 'string') {
      if (seen.has(id)) throw new Error(`Duplicate precondition id "${id}" in ${path}`);
      seen.add(id);
    }
    return out;
  });
}

function normalizeRunPreconditions(raw: Record<string, unknown>, path: string): void {
  normalizeStoredPreconditions(raw, path);
  if (Array.isArray(raw.cases)) {
    for (const snap of raw.cases) {
      if (snap !== null && typeof snap === 'object' && !Array.isArray(snap)) {
        normalizeStoredPreconditions(snap as Record<string, unknown>, path);
      }
    }
  }
}

function checkVersion(value: { schemaVersion?: unknown }, path: string): void {
  if (value.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion ${JSON.stringify(value.schemaVersion)} in ${path} (this tool supports version 1)`);
  }
}

export class JsonStore {
  readonly projectRoot: string;
  readonly dataDir: string;
  readonly casesDir: string;
  readonly runsDir: string;

  constructor(projectRoot: string) {
    this.projectRoot = resolve(projectRoot);
    this.dataDir = dataDirOf(this.projectRoot);
    this.casesDir = join(this.dataDir, 'cases');
    this.runsDir = join(this.dataDir, 'runs');
  }

  loadConfig(): ProjectConfig {
    const path = join(this.dataDir, 'config.json');
    const raw = readJson(path) as { schemaVersion?: unknown };
    checkVersion(raw, path);
    const parsed = ConfigSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`Invalid config in ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return parsed.data;
  }

  saveConfig(config: ProjectConfig): void {
    atomicWriteJson(join(this.dataDir, 'config.json'), config);
  }

  private listJsonFiles(dir: string): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => join(dir, f));
  }

  loadCases(): TestCase[] {
    return this.listJsonFiles(this.casesDir).map((path) => {
      const raw = readJson(path) as { schemaVersion?: unknown } & Record<string, unknown>;
      checkVersion(raw, path);
      normalizeStoredPreconditions(raw, path);
      const parsed = TestCaseSchema.safeParse(raw);
      if (!parsed.success) throw new Error(`Invalid test case in ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return parsed.data;
    });
  }

  loadCase(id: string): TestCase {
    assertValidId(id, 'case id');
    const path = join(this.casesDir, `${id}.json`);
    if (!existsSync(path)) throw new Error(`Test case "${id}" not found in ${this.casesDir}`);
    const raw = readJson(path) as { schemaVersion?: unknown } & Record<string, unknown>;
    checkVersion(raw, path);
    normalizeStoredPreconditions(raw, path);
    const parsed = TestCaseSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`Invalid test case in ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return parsed.data;
  }

  caseExists(id: string): boolean {
    return existsSync(join(this.casesDir, `${id}.json`));
  }

  saveCase(testCase: TestCase): void {
    assertValidId(testCase.id, 'case id');
    atomicWriteJson(join(this.casesDir, `${testCase.id}.json`), testCase);
  }

  deleteCase(id: string): void {
    assertValidId(id, 'case id');
    const path = join(this.casesDir, `${id}.json`);
    if (!existsSync(path)) throw new Error(`Test case "${id}" not found in ${this.casesDir}`);
    rmSync(path);
  }

  loadRuns(): TestRun[] {
    return this.listJsonFiles(this.runsDir)
      .map((path) => {
        const raw = readJson(path) as { schemaVersion?: unknown } & Record<string, unknown>;
        checkVersion(raw, path);
        normalizeRunPreconditions(raw, path);
        const parsed = RunSchema.safeParse(raw);
        if (!parsed.success) throw new Error(`Invalid run in ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
        return parsed.data;
      })
      .sort((a, b) => b.id.localeCompare(a.id));
  }

  loadRun(id: string): TestRun {
    assertValidId(id, 'run id');
    const path = join(this.runsDir, `${id}.json`);
    if (!existsSync(path)) throw new Error(`Run "${id}" not found in ${this.runsDir}`);
    const raw = readJson(path) as { schemaVersion?: unknown } & Record<string, unknown>;
    checkVersion(raw, path);
    normalizeRunPreconditions(raw, path);
    const parsed = RunSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`Invalid run in ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return parsed.data;
  }

  runExists(id: string): boolean {
    return existsSync(join(this.runsDir, `${id}.json`));
  }

  saveRun(run: TestRun): void {
    assertValidId(run.id, 'run id');
    atomicWriteJson(join(this.runsDir, `${run.id}.json`), run);
  }

  deleteRun(id: string): void {
    assertValidId(id, 'run id');
    const path = join(this.runsDir, `${id}.json`);
    if (!existsSync(path)) throw new Error(`Run "${id}" not found in ${this.runsDir}`);
    rmSync(path);
  }
}
