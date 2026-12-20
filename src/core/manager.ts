import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { ZodError } from 'zod';
import {
  CreateCaseInputSchema,
  DEFAULT_CONFIG,
  SCHEMA_VERSION,
  TERMINAL_STATUSES,
  normalizePreconditions,
  type CaseExecution,
  type CaseStep,
  type CaseStepInput,
  type CommandRun,
  type ExecutionTiming,
  type PreconditionInput,
  type PreconditionItem,
  type ProjectConfig,
  type RunCaseSnapshot,
  type RunCommentKind,
  type RunStatus,
  type Status,
  type TestCase,
  type TestRun,
  type TuiThemeName,
} from './types.js';
import { runCommand } from './exec.js';
import { JsonStore, assertValidId, findProjectRoot, isInitialized } from './store.js';

export function formatZodError(err: ZodError, label: string): Error {
  const detail = err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
  return new Error(`${label}: ${detail}`);
}

export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || 'case';
}

function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function withStepIds(steps: CaseStepInput[]): CaseStep[] {
  const seen = new Set<string>();
  return steps.map((step, index) => {
    const id = step.id ?? `s${index + 1}`;
    if (seen.has(id)) throw new Error(`Duplicate step id "${id}" in case`);
    seen.add(id);
    const out: CaseStep = { id, action: step.action };
    if (step.expected !== undefined) out.expected = step.expected;
    if (step.command !== undefined) out.command = step.command;
    return out;
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

export function formatDurationMs(ms: number): string {
  const rounded = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0;
  if (rounded < 1000) return `${rounded}ms`;
  if (rounded < 60000) {
    const seconds = rounded / 1000;
    return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
  }
  const totalSeconds = Math.floor(rounded / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem ? `${hours}h ${rem}m` : `${hours}h`;
}

interface Timed {
  timing?: ExecutionTiming;
}

function newTiming(at: string): ExecutionTiming {
  return { startedAt: at, finishedAt: null, durationMs: null };
}

function ensureTiming(target: Timed, at: string): ExecutionTiming {
  target.timing ??= newTiming(at);
  return target.timing;
}

function startTiming(target: Timed, at: string): ExecutionTiming {
  target.timing = newTiming(at);
  return target.timing;
}

function stopTiming(target: Timed, at: string): void {
  const timing = target.timing;
  if (!timing || timing.finishedAt !== null) return;
  const elapsed = Date.parse(at) - Date.parse(timing.startedAt);
  timing.finishedAt = at;
  timing.durationMs = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
}

function reopenTiming(target: Timed): void {
  const timing = target.timing;
  if (timing && timing.finishedAt !== null) {
    timing.finishedAt = null;
    timing.durationMs = null;
  }
}

function inferredStepStart(snap: RunCaseSnapshot, execution: CaseExecution, stepId: string, fallback: string): string {
  const index = snap.steps.findIndex((s) => s.id === stepId);
  for (let i = index - 1; i >= 0; i -= 1) {
    const previous = execution.steps[snap.steps[i]!.id]?.timing;
    if (previous?.finishedAt) return previous.finishedAt;
  }
  const caseStart = execution.timing?.startedAt;
  if (caseStart && Date.parse(caseStart) <= Date.parse(fallback)) return caseStart;
  return fallback;
}

export function makeRunId(at: Date = new Date()): string {
  const stamp = at.toISOString().replace(/\..*$/, '').replace(/:/g, '').replace('T', 't');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

/** The one place case status is decided: derived from step statuses, never stored. */
export function deriveCaseStatus(steps: readonly { id: string }[], execution?: CaseExecution): Status {
  const statuses = steps.map((s) => execution?.steps[s.id]?.status ?? 'pending');
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('blocked')) return 'blocked';
  if (statuses.length > 0 && statuses.every((s) => s !== 'pending')) {
    return statuses.includes('passed') ? 'passed' : 'skipped';
  }
  return 'pending';
}

export interface RunSummary {
  runId: string;
  title: string;
  status: TestRun['status'];
  totalCases: number;
  counts: Record<Status, number>;
  totalSteps: number;
  terminalSteps: number;
}

export function summarizeRun(run: TestRun): RunSummary {
  const counts: Record<Status, number> = { pending: 0, passed: 0, failed: 0, blocked: 0, skipped: 0 };
  let totalSteps = 0;
  let terminalSteps = 0;
  for (const snap of run.cases) {
    const execution = run.executions[snap.caseId];
    counts[deriveCaseStatus(snap.steps, execution)] += 1;
    for (const step of snap.steps) {
      totalSteps += 1;
      if ((execution?.steps[step.id]?.status ?? 'pending') !== 'pending') terminalSteps += 1;
    }
  }
  return { runId: run.id, title: run.title, status: run.status, totalCases: run.cases.length, counts, totalSteps, terminalSteps };
}

/**
 * Step-level progress text (AL-24): a bar of `barCells` cells followed by the
 * terminal-step fraction, e.g. `██████---- 60% - 9/15 steps`. barCells <= 0
 * drops the bar and keeps only the fraction (compact layouts).
 */
export function formatStepProgress(terminalSteps: number, totalSteps: number, barCells = 10): string {
  const percent = totalSteps > 0 ? Math.round((terminalSteps / totalSteps) * 100) : 0;
  const fraction = `${percent}% - ${terminalSteps}/${totalSteps} steps`;
  if (barCells <= 0) return fraction;
  const filled = totalSteps > 0 ? Math.round((terminalSteps / totalSteps) * barCells) : 0;
  const bar = `${'█'.repeat(filled)}${'-'.repeat(barCells - filled)}`;
  return `${bar} ${fraction}`;
}

/**
 * One externally visible change between two snapshots of a run (AL-31): what
 * a live-reloading client (the TUI watcher) reports as a toast. Pure diffing
 * of the loaded objects - the watcher sees file content only, so `executor`
 * is whatever the file recorded, and stays undefined when it recorded none.
 */
export type RunChange =
  | { kind: 'step-status'; caseId: string; stepId: string; from: Status; to: Status; executor?: string }
  | { kind: 'case-status'; caseId: string; from: Status; to: Status; executor?: string }
  | { kind: 'step-note'; caseId: string; stepId: string; executor?: string }
  | { kind: 'case-note'; caseId: string; executor?: string }
  | { kind: 'command-run'; caseId: string; stepId: string; exitCode: number | null; executor?: string };

/** A run appearing in or vanishing from the runs list between two loads (AL-31). */
export type RunListChange =
  | { kind: 'run-added'; runId: string; title: string }
  | { kind: 'run-deleted'; runId: string; title: string };

/** A case file appearing, changing, or vanishing between two loads (AL-31). */
export type CaseFileChange =
  | { kind: 'case-added'; caseId: string }
  | { kind: 'case-edited'; caseId: string }
  | { kind: 'case-deleted'; caseId: string };

export type SnapshotChange = RunChange | RunListChange | CaseFileChange;

function recordedExecutor(run: TestRun, caseId: string): string | undefined {
  const executor = run.executions[caseId]?.executor?.trim();
  return executor ? executor : undefined;
}

/**
 * Changes from `before` to `after` for one run (AL-31), in snapshot case
 * order: per step a status change, an added/changed note and added command
 * evidence, then the case note, then the derived case status. A missing
 * run (or a different run) diffs to nothing - run added/deleted is the runs
 * list diff's job, not this one's.
 */
export function diffRun(before: TestRun | null, after: TestRun | null): RunChange[] {
  if (!before || !after || before.id !== after.id) return [];
  const changes: RunChange[] = [];
  for (const snap of after.cases) {
    const execBefore = before.executions[snap.caseId];
    const execAfter = after.executions[snap.caseId];
    const executor = recordedExecutor(after, snap.caseId);
    for (const step of snap.steps) {
      const stepBefore = execBefore?.steps[step.id];
      const stepAfter = execAfter?.steps[step.id];
      const from = stepBefore?.status ?? 'pending';
      const to = stepAfter?.status ?? 'pending';
      if (from !== to) {
        changes.push({ kind: 'step-status', caseId: snap.caseId, stepId: step.id, from, to, ...(executor ? { executor } : {}) });
      }
      if (stepAfter?.note && stepAfter.note !== stepBefore?.note) {
        changes.push({ kind: 'step-note', caseId: snap.caseId, stepId: step.id, ...(executor ? { executor } : {}) });
      }
      if (stepAfter?.commandRun && JSON.stringify(stepAfter.commandRun) !== JSON.stringify(stepBefore?.commandRun)) {
        changes.push({
          kind: 'command-run',
          caseId: snap.caseId,
          stepId: step.id,
          exitCode: stepAfter.commandRun.exitCode,
          ...(executor ? { executor } : {}),
        });
      }
    }
    if (execAfter?.note && execAfter.note !== execBefore?.note) {
      changes.push({ kind: 'case-note', caseId: snap.caseId, ...(executor ? { executor } : {}) });
    }
    const snapBefore = before.cases.find((c) => c.caseId === snap.caseId);
    const fromCase = deriveCaseStatus(snapBefore?.steps ?? snap.steps, execBefore);
    const toCase = deriveCaseStatus(snap.steps, execAfter);
    if (fromCase !== toCase) {
      changes.push({ kind: 'case-status', caseId: snap.caseId, from: fromCase, to: toCase, ...(executor ? { executor } : {}) });
    }
  }
  return changes;
}

/** Runs added/removed between two runs-list loads (AL-31): added in list order, then removed in list order. */
export function diffRunsList(before: readonly RunSummary[], after: readonly RunSummary[]): RunListChange[] {
  const beforeIds = new Set(before.map((r) => r.runId));
  const afterIds = new Set(after.map((r) => r.runId));
  return [
    ...after.filter((r) => !beforeIds.has(r.runId)).map((r): RunListChange => ({ kind: 'run-added', runId: r.runId, title: r.title })),
    ...before.filter((r) => !afterIds.has(r.runId)).map((r): RunListChange => ({ kind: 'run-deleted', runId: r.runId, title: r.title })),
  ];
}

/** Case files added/edited/deleted between two case-list loads (AL-31); any content difference counts as edited. */
export function diffCases(before: readonly TestCase[], after: readonly TestCase[]): CaseFileChange[] {
  const beforeById = new Map(before.map((c) => [c.id, c]));
  const afterIds = new Set(after.map((c) => c.id));
  const changes: CaseFileChange[] = [];
  for (const c of after) {
    const prev = beforeById.get(c.id);
    if (!prev) changes.push({ kind: 'case-added', caseId: c.id });
    else if (JSON.stringify(prev) !== JSON.stringify(c)) changes.push({ kind: 'case-edited', caseId: c.id });
  }
  for (const c of before) {
    if (!afterIds.has(c.id)) changes.push({ kind: 'case-deleted', caseId: c.id });
  }
  return changes;
}

export interface StatusCounts {
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  pending: number;
}

export interface TimingStatistics {
  /** Stopped timings with a recorded duration. */
  samples: number;
  totalMs: number;
  averageMs: number | null;
  minMs: number | null;
  maxMs: number | null;
}

export interface CaseTimingStatistics extends TimingStatistics {
  /** Case duration in the newest in-scope appearance, or null when it had none. */
  lastDurationMs: number | null;
}

export interface CaseRunStatistics extends StatusCounts {
  caseId: string;
  /** Title/suite from the newest in-scope run snapshot containing the case. */
  title: string;
  suite: string;
  /** In-scope runs containing the case. */
  appearances: number;
  /** Derived case status in the newest in-scope appearance. */
  lastStatus: Status;
  lastRunId: string;
  /** Both passed and failed observed across in-scope appearances. */
  flaky: boolean;
  timing: CaseTimingStatistics;
}

export interface RunStatistics {
  /** The --since commit as passed, or null for all runs. */
  sinceCommit: string | null;
  /** Full SHA the since commit resolved to, or null when no filter applies. */
  resolvedSinceCommit: string | null;
  /** All runs in the project, before the since filter. */
  totalRuns: number;
  runsInScope: number;
  /** Runs the since filter left out, by reason (all zero without a filter). */
  excluded: {
    /** Run has no baseCommit recorded. */
    noBaseCommit: number;
    /** Run baseCommit cannot be resolved in this repository. */
    unresolvableBaseCommit: number;
    /** Run baseCommit resolves but is not the since commit or its descendant. */
    notDescendant: number;
  };
  runsByStatus: Record<RunStatus, number>;
  cases: StatusCounts & { total: number; terminal: number; passRate: number | null };
  steps: StatusCounts & { total: number; terminal: number; passRate: number | null };
  /** Duration aggregates over stopped timings only. */
  timing: {
    runs: TimingStatistics;
    cases: TimingStatistics;
    steps: TimingStatistics;
  };
  /** Per-case tallies over in-scope runs, sorted by case id. */
  perCase: CaseRunStatistics[];
}

function emptyTimingStats(): TimingStatistics {
  return { samples: 0, totalMs: 0, averageMs: null, minMs: null, maxMs: null };
}

function addTimingSample(stats: TimingStatistics, durationMs: number): void {
  stats.samples += 1;
  stats.totalMs += durationMs;
  stats.minMs = stats.minMs === null ? durationMs : Math.min(stats.minMs, durationMs);
  stats.maxMs = stats.maxMs === null ? durationMs : Math.max(stats.maxMs, durationMs);
}

function finalizeTimingStats(stats: TimingStatistics): TimingStatistics {
  stats.averageMs = stats.samples > 0 ? Math.round(stats.totalMs / stats.samples) : null;
  return stats;
}

export interface PreconditionBlocker {
  scope: 'run' | 'case';
  caseId?: string;
  item: PreconditionItem;
}

/** Run-level precondition items not yet checked in this run (AL-14). */
export function uncheckedRunPreconditions(run: TestRun): PreconditionItem[] {
  return (run.preconditions ?? []).filter((p) => !run.preconditionChecks?.[p.id]);
}

/**
 * Everything that must be checked before a step command of this case may run:
 * the run-level setup checklist plus this case's snapshot preconditions.
 * Manual marking is not gated (AL-14 decision: commands only).
 */
export function preconditionBlockers(run: TestRun, caseId: string): PreconditionBlocker[] {
  const snap = run.cases.find((c) => c.caseId === caseId);
  if (!snap) throw new Error(`Case "${caseId}" is not part of run "${run.id}"`);
  const execution = run.executions[caseId];
  return [
    ...uncheckedRunPreconditions(run).map((item): PreconditionBlocker => ({ scope: 'run', item })),
    ...(snap.preconditions ?? [])
      .filter((p) => !execution?.preconditions?.[p.id])
      .map((item): PreconditionBlocker => ({ scope: 'case', caseId, item })),
  ];
}

function stopCaseTimingIfTerminal(run: TestRun, caseId: string, at: string): void {
  const snap = run.cases.find((c) => c.caseId === caseId);
  const execution = run.executions[caseId];
  if (!snap || !execution?.timing) return;
  if ((TERMINAL_STATUSES as readonly Status[]).includes(deriveCaseStatus(snap.steps, execution))) stopTiming(execution, at);
}

function refreshRunStatus(run: TestRun, at: string = nowIso()): void {
  const wasCompleted = run.status === 'completed';
  const derived = run.cases.map((c) => deriveCaseStatus(c.steps, run.executions[c.caseId]));
  const everyTerminal = run.cases.length > 0 && derived.every((s) => (TERMINAL_STATUSES as readonly Status[]).includes(s));
  if (everyTerminal) {
    run.status = 'completed';
    run.finishedAt ??= at;
    stopTiming(run, at);
    return;
  }
  const anyTouched = Object.values(run.executions).some((e) => e.timing !== undefined || Object.keys(e.steps).length > 0);
  if (!anyTouched) {
    run.status = 'pending';
    run.finishedAt = null;
    delete run.timing;
    return;
  }
  run.status = 'in-progress';
  run.finishedAt = null;
  if (wasCompleted) reopenTiming(run);
}

function pushComment(
  run: TestRun,
  c: { kind: RunCommentKind; text: string; author: string; caseId?: string; stepId?: string; replyTo?: string },
): void {
  const comments = (run.comments ??= []);
  let n = comments.length + 1;
  while (comments.some((x) => x.id === `c${n}`)) n += 1;
  comments.push({
    id: `c${n}`,
    kind: c.kind,
    text: c.text,
    author: c.author,
    createdAt: nowIso(),
    ...(c.caseId ? { caseId: c.caseId } : {}),
    ...(c.stepId ? { stepId: c.stepId } : {}),
    ...(c.replyTo ? { replyTo: c.replyTo } : {}),
    resolved: false,
  });
}

/**
 * A failed or blocked mark becomes an open `issue` in the run's comment thread
 * (the note is its text), so an agent can answer it like any question. A new
 * mark with different text replaces the open one; the same text changes nothing.
 */
function openIssue(run: TestRun, caseId: string, stepId: string | undefined, status: Status, note: string | undefined, author: string): void {
  const text = note ? `${status}: ${note}` : `${status}`;
  const open = (run.comments ?? []).find((c) => c.kind === 'issue' && !c.replyTo && !c.resolved && c.caseId === caseId && c.stepId === stepId);
  if (open?.text === text) return;
  if (open) open.resolved = true;
  pushComment(run, { kind: 'issue', text, author, caseId, stepId });
}

/** A step (or, with no stepId, the whole case) moving on from failed/blocked closes its open issues. */
function closeIssues(run: TestRun, caseId: string, stepId?: string): void {
  for (const c of run.comments ?? []) {
    if (c.kind === 'issue' && !c.replyTo && !c.resolved && c.caseId === caseId && (stepId === undefined || c.stepId === stepId)) c.resolved = true;
  }
}

export type RunStepCommandOutcome =
  | { requiresConfirmation: true; command: string; caseId: string; stepId: string }
  | { requiresConfirmation: false; commandRun: CommandRun; run: TestRun };

function currentGitSha(projectRoot: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: projectRoot, encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

/** Full SHA for a commit ref/sha prefix in the project repo, or null when git cannot resolve it. */
function gitResolveCommit(projectRoot: string, ref: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    }).trim() || null;
  } catch {
    return null;
  }
}

/** True when `ancestor` is an ancestor of (or equal to) `descendant`; both full SHAs. */
function gitIsAncestorOrEqual(projectRoot: string, ancestor: string, descendant: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

export interface ListCasesFilter {
  suite?: string;
  tag?: string;
  search?: string;
}

const SAMPLE_CASE = {
  title: 'Sample: verify the workspace is reachable',
  suite: 'sample',
  tags: ['smoke'],
  preconditions: 'Node.js is on PATH',
  steps: [
    { action: 'Open any editor and confirm this project folder exists', expected: 'The .casemanager folder is visible' },
    {
      action: 'Run the sample command step',
      expected: 'Output contains: casemanager sample ok',
      command: `node -e "console.log('casemanager sample ok')"`,
    },
  ],
};

const LOCK_TICK = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  Atomics.wait(LOCK_TICK, 0, 0, ms);
}

export interface CaseManagerLockOptions {
  timeoutMs?: number;
  staleMs?: number;
}

export class CaseManager {
  readonly store: JsonStore;
  private readonly lockTimeoutMs: number;
  private readonly lockStaleMs: number;

  constructor(projectRoot: string, lockOptions: CaseManagerLockOptions = {}) {
    this.store = new JsonStore(projectRoot);
    this.lockTimeoutMs = lockOptions.timeoutMs ?? 5000;
    this.lockStaleMs = lockOptions.staleMs ?? 10000;
  }

  /**
   * Serialize load-modify-save of one run across processes (TUI, CLI, MCP).
   * The lock file is created exclusively with openSync('wx'); contenders poll
   * briefly, take over locks older than lockStaleMs (holder crashed mid-save),
   * and fail with a retryable error after lockTimeoutMs. Critical sections
   * are a single synchronous load+save - never held across command execution.
   */
  private withRunLock<T>(runId: string, fn: () => T): T {
    const lockPath = join(this.store.runsDir, `${runId}.json.lock`);
    mkdirSync(this.store.runsDir, { recursive: true });
    const deadline = Date.now() + this.lockTimeoutMs;
    let fd: number | undefined;
    while (fd === undefined) {
      try {
        fd = openSync(lockPath, 'wx');
        writeFileSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        try {
          const stat = statSync(lockPath);
          if (Date.now() - stat.mtimeMs > this.lockStaleMs) {
            rmSync(lockPath, { force: true });
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error(
            `Run "${runId}" is locked by another CaseManager process (${lockPath}). Retry in a moment; if no process is running, the stale lock is taken over automatically.`,
          );
        }
        sleepSync(15);
      }
    }
    try {
      return fn();
    } finally {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
      try {
        rmSync(lockPath, { force: true });
      } catch {
        // best effort: a leftover lock goes stale and is taken over
      }
    }
  }

  get projectRoot(): string {
    return this.store.projectRoot;
  }

  static open(opts: { project?: string; cwd?: string } = {}): CaseManager {
    return new CaseManager(findProjectRoot(opts));
  }

  static initProject(targetDir: string): { manager: CaseManager; config: ProjectConfig; sampleCase: TestCase } {
    const root = resolve(targetDir);
    if (isInitialized(root)) {
      throw new Error(`Project at ${root} is already initialized (${join(root, '.casemanager', 'config.json')} exists)`);
    }
    const manager = new CaseManager(root);
    mkdirSync(manager.store.casesDir, { recursive: true });
    mkdirSync(manager.store.runsDir, { recursive: true });
    manager.store.saveConfig({ ...DEFAULT_CONFIG });
    const sampleCase = manager.createCase(SAMPLE_CASE);
    return { manager, config: { ...DEFAULT_CONFIG }, sampleCase };
  }

  loadConfig(): ProjectConfig {
    return this.store.loadConfig();
  }

  /** Persist a theme pick (TUI `t` key / web picker) so the next run starts in it; other config keys are kept. */
  setTuiTheme(theme: TuiThemeName): ProjectConfig {
    const next = { ...this.store.loadConfig(), tuiTheme: theme };
    this.store.saveConfig(next);
    return next;
  }

  createCase(input: unknown): TestCase {
    let parsed;
    try {
      parsed = CreateCaseInputSchema.parse(input);
    } catch (err) {
      if (err instanceof ZodError) throw formatZodError(err, 'Invalid test case');
      throw err;
    }
    if (parsed.id !== undefined) assertValidId(parsed.id, 'case id');
    const taken = new Set(this.store.loadCases().map((c) => c.id));
    let id: string;
    if (parsed.id !== undefined) {
      if (taken.has(parsed.id)) throw new Error(`Test case id "${parsed.id}" already exists`);
      id = parsed.id;
    } else {
      id = uniqueSlug(slugify(parsed.title), taken);
    }
    const at = nowIso();
    const preconditions = normalizePreconditions(parsed.preconditions);
    const testCase: TestCase = {
      schemaVersion: SCHEMA_VERSION,
      id,
      title: parsed.title,
      suite: parsed.suite,
      tags: [...parsed.tags],
      ...(preconditions ? { preconditions } : {}),
      steps: withStepIds(parsed.steps),
      createdAt: at,
      updatedAt: at,
    };
    this.store.saveCase(testCase);
    return testCase;
  }

  getCase(id: string): TestCase {
    return this.store.loadCase(id);
  }

  listCases(filter: ListCasesFilter = {}): TestCase[] {
    const search = filter.search?.toLowerCase();
    return this.store.loadCases().filter((c) => {
      if (filter.suite !== undefined && c.suite !== filter.suite) return false;
      if (filter.tag !== undefined && !c.tags.includes(filter.tag)) return false;
      if (search) {
        const haystack = `${c.id} ${c.title} ${c.suite} ${c.tags.join(' ')} ${(c.preconditions ?? []).map((p) => p.text).join(' ')} ${c.steps.map((s) => s.action).join(' ')}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });
  }

  updateCase(id: string, input: unknown): TestCase {
    const existing = this.store.loadCase(id);
    let parsed;
    try {
      parsed = CreateCaseInputSchema.parse(input);
    } catch (err) {
      if (err instanceof ZodError) throw formatZodError(err, 'Invalid test case');
      throw err;
    }
    if (parsed.id !== undefined && parsed.id !== id) {
      throw new Error(`Case id is immutable: update targets "${id}" but the input says "${parsed.id}"`);
    }
    const preconditions = normalizePreconditions(parsed.preconditions);
    const updated: TestCase = {
      schemaVersion: SCHEMA_VERSION,
      id: existing.id,
      title: parsed.title,
      suite: parsed.suite,
      tags: [...parsed.tags],
      ...(preconditions ? { preconditions } : {}),
      steps: withStepIds(parsed.steps),
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };
    this.store.saveCase(updated);
    return updated;
  }

  deleteCase(id: string): void {
    this.store.deleteCase(id);
  }

  createRun(opts: { title?: string; caseIds?: string[]; suite?: string; tags?: string[]; preconditions?: PreconditionInput } = {}): TestRun {
    let selected: TestCase[];
    if (opts.caseIds && opts.caseIds.length > 0) {
      const seen = new Set<string>();
      selected = [];
      for (const id of opts.caseIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        selected.push(this.store.loadCase(id));
      }
    } else {
      selected = this.store.loadCases().filter((c) => {
        if (opts.suite !== undefined && c.suite !== opts.suite) return false;
        if (opts.tags && !opts.tags.every((t) => c.tags.includes(t))) return false;
        return true;
      });
    }
    if (selected.length === 0) {
      throw new Error('No test cases selected for the run (check suite/tag filters, or create a case first)');
    }
    let runId = makeRunId();
    for (let attempt = 0; attempt < 5 && this.store.runExists(runId); attempt += 1) runId = makeRunId();
    const at = nowIso();
    const runPreconditions = normalizePreconditions(opts.preconditions);
    const run: TestRun = {
      schemaVersion: SCHEMA_VERSION,
      id: runId,
      title: opts.title?.trim() ? opts.title : `Test run ${at.slice(0, 10)}`,
      status: 'pending',
      createdAt: at,
      finishedAt: null,
      baseCommit: currentGitSha(this.projectRoot),
      ...(runPreconditions ? { preconditions: runPreconditions } : {}),
      cases: selected.map((c): RunCaseSnapshot => ({
        caseId: c.id,
        titleSnapshot: c.title,
        suite: c.suite,
        tags: [...c.tags],
        ...(c.preconditions ? { preconditions: c.preconditions.map((p) => ({ ...p })) } : {}),
        steps: c.steps.map((s) => ({ ...s })),
      })),
      executions: {},
    };
    this.store.saveRun(run);
    return run;
  }

  duplicateRun(runId: string, opts: { title?: string } = {}): TestRun {
    const source = this.store.loadRun(runId);
    let newId = makeRunId();
    for (let attempt = 0; attempt < 5 && this.store.runExists(newId); attempt += 1) newId = makeRunId();
    const at = nowIso();
    const copy: TestRun = {
      schemaVersion: SCHEMA_VERSION,
      id: newId,
      title: opts.title?.trim() ? opts.title : `${source.title} (copy)`,
      status: 'pending',
      createdAt: at,
      finishedAt: null,
      baseCommit: currentGitSha(this.projectRoot),
      ...(source.preconditions ? { preconditions: source.preconditions.map((p) => ({ ...p })) } : {}),
      cases: source.cases.map((snap) => ({
        caseId: snap.caseId,
        titleSnapshot: snap.titleSnapshot,
        suite: snap.suite,
        tags: [...snap.tags],
        ...(snap.preconditions ? { preconditions: snap.preconditions.map((p) => ({ ...p })) } : {}),
        steps: snap.steps.map((s) => ({ ...s })),
      })),
      executions: {},
    };
    this.store.saveRun(copy);
    return copy;
  }

  listRuns(limit?: number): TestRun[] {
    const runs = this.store.loadRuns();
    return limit === undefined ? runs : runs.slice(0, limit);
  }

  getRun(runId: string): TestRun {
    return this.store.loadRun(runId);
  }

  private snapshotCase(run: TestRun, caseId: string): RunCaseSnapshot {
    const snap = run.cases.find((c) => c.caseId === caseId);
    if (!snap) throw new Error(`Case "${caseId}" is not part of run "${run.id}"`);
    return snap;
  }

  private ensureExecution(run: TestRun, caseId: string): CaseExecution {
    let execution = run.executions[caseId];
    if (!execution) {
      execution = { note: '', executor: '', steps: {} };
      run.executions[caseId] = execution;
    }
    return execution;
  }

  /**
   * Check or uncheck a case precondition in a run (AL-14). Recorded on the
   * case execution keyed by precondition id, with who/when. Step commands
   * are gated on these checks; manual marking is not.
   */
  setCasePreconditionChecked(
    runId: string,
    caseId: string,
    preconditionId: string,
    checked: boolean,
    opts: { executor?: string } = {},
  ): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const snap = this.snapshotCase(run, caseId);
      if (!(snap.preconditions ?? []).some((p) => p.id === preconditionId)) {
        throw new Error(`Precondition "${preconditionId}" does not exist in case "${caseId}" of run "${run.id}"`);
      }
      if (checked) {
        const execution = this.ensureExecution(run, caseId);
        execution.preconditions ??= {};
        execution.preconditions[preconditionId] = {
          checkedBy: opts.executor ?? execution.executor ?? '',
          checkedAt: nowIso(),
        };
      } else if (run.executions[caseId]?.preconditions) {
        delete run.executions[caseId]!.preconditions![preconditionId];
      }
      refreshRunStatus(run);
      this.store.saveRun(run);
      return run;
    });
  }

  /** Check or uncheck a run-level precondition (AL-14), recorded on the run keyed by precondition id. */
  setRunPreconditionChecked(
    runId: string,
    preconditionId: string,
    checked: boolean,
    opts: { executor?: string } = {},
  ): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      if (!(run.preconditions ?? []).some((p) => p.id === preconditionId)) {
        throw new Error(`Precondition "${preconditionId}" does not exist in run "${run.id}" (run-level)`);
      }
      if (checked) {
        run.preconditionChecks ??= {};
        run.preconditionChecks[preconditionId] = { checkedBy: opts.executor ?? '', checkedAt: nowIso() };
      } else if (run.preconditionChecks) {
        delete run.preconditionChecks[preconditionId];
      }
      refreshRunStatus(run);
      this.store.saveRun(run);
      return run;
    });
  }

  recordStepResult(
    runId: string,
    caseId: string,
    stepId: string,
    status: Status,
    opts: { note?: string; executor?: string } = {},
  ): TestRun {
    return this.withRunLock(runId, () => this.recordStepResultLocked(runId, caseId, stepId, status, opts));
  }

  private recordStepResultLocked(
    runId: string,
    caseId: string,
    stepId: string,
    status: Status,
    opts: { note?: string; executor?: string } = {},
  ): TestRun {
    const run = this.store.loadRun(runId);
    const snap = this.snapshotCase(run, caseId);
    if (!snap.steps.some((s) => s.id === stepId)) {
      throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
    }
    const at = nowIso();
    if (status === 'pending') {
      // Reset: drop the step execution entirely (including any commandRun
      // evidence). The case note/executor container is kept.
      const execution = this.ensureExecution(run, caseId);
      delete execution.steps[stepId];
      closeIssues(run, caseId, stepId);
      reopenTiming(execution);
      if (opts.executor !== undefined) execution.executor = opts.executor;
      refreshRunStatus(run, at);
      this.store.saveRun(run);
      return run;
    }
    const execution = this.ensureExecution(run, caseId);
    const previous = execution.steps[stepId];
    ensureTiming(execution, at);
    ensureTiming(run, at);
    execution.steps[stepId] = {
      status,
      note: opts.note ?? previous?.note ?? '',
      updatedAt: at,
      timing: previous?.timing ?? newTiming(inferredStepStart(snap, execution, stepId, at)),
      ...(previous?.commandRun ? { commandRun: previous.commandRun } : {}),
    };
    stopTiming(execution.steps[stepId]!, at);
    if (opts.executor !== undefined) execution.executor = opts.executor;
    if (status === 'failed' || status === 'blocked') openIssue(run, caseId, stepId, status, execution.steps[stepId]!.note, execution.executor);
    else closeIssues(run, caseId, stepId);
    stopCaseTimingIfTerminal(run, caseId, at);
    refreshRunStatus(run, at);
    this.store.saveRun(run);
    return run;
  }

  recordCaseResult(
    runId: string,
    caseId: string,
    status: Status,
    opts: { note?: string; executor?: string } = {},
  ): TestRun {
    return this.withRunLock(runId, () => this.recordCaseResultLocked(runId, caseId, status, opts));
  }

  private recordCaseResultLocked(
    runId: string,
    caseId: string,
    status: Status,
    opts: { note?: string; executor?: string } = {},
  ): TestRun {
    const run = this.store.loadRun(runId);
    const snap = this.snapshotCase(run, caseId);
    const at = nowIso();
    if (status === 'pending') {
      // Reset the whole case: drop its execution record (steps, note, executor).
      delete run.executions[caseId];
      closeIssues(run, caseId);
      refreshRunStatus(run, at);
      this.store.saveRun(run);
      return run;
    }
    const execution = this.ensureExecution(run, caseId);
    ensureTiming(execution, at);
    ensureTiming(run, at);
    for (const step of snap.steps) {
      const previous = execution.steps[step.id];
      execution.steps[step.id] = {
        status,
        note: previous?.note ?? '',
        updatedAt: at,
        timing: previous?.timing ?? newTiming(inferredStepStart(snap, execution, step.id, at)),
        ...(previous?.commandRun ? { commandRun: previous.commandRun } : {}),
      };
      stopTiming(execution.steps[step.id]!, at);
    }
    execution.note = opts.note ?? execution.note;
    if (opts.executor !== undefined) execution.executor = opts.executor;
    closeIssues(run, caseId);
    if (status === 'failed' || status === 'blocked') openIssue(run, caseId, undefined, status, execution.note || undefined, execution.executor);
    stopCaseTimingIfTerminal(run, caseId, at);
    refreshRunStatus(run, at);
    this.store.saveRun(run);
    return run;
  }

  finishRun(runId: string): TestRun {
    return this.withRunLock(runId, () => this.finishRunLocked(runId));
  }

  private finishRunLocked(runId: string): TestRun {
    const run = this.store.loadRun(runId);
    const at = nowIso();
    ensureTiming(run, at);
    for (const execution of Object.values(run.executions)) {
      for (const step of Object.values(execution.steps)) stopTiming(step, at);
      stopTiming(execution, at);
    }
    run.status = 'completed';
    run.finishedAt ??= at;
    stopTiming(run, at);
    this.store.saveRun(run);
    return run;
  }

  startRunTiming(runId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const at = nowIso();
      startTiming(run, at);
      if (run.status === 'completed') refreshRunStatus(run, at);
      else {
        run.status = 'in-progress';
        run.finishedAt = null;
      }
      this.store.saveRun(run);
      return run;
    });
  }

  stopRunTiming(runId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      if (!run.timing) throw new Error(`Timing for run "${runId}" has not been started`);
      stopTiming(run, nowIso());
      this.store.saveRun(run);
      return run;
    });
  }

  startCaseTiming(runId: string, caseId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      this.snapshotCase(run, caseId);
      const at = nowIso();
      const execution = this.ensureExecution(run, caseId);
      startTiming(execution, at);
      ensureTiming(run, at);
      refreshRunStatus(run, at);
      this.store.saveRun(run);
      return run;
    });
  }

  stopCaseTiming(runId: string, caseId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      this.snapshotCase(run, caseId);
      const execution = run.executions[caseId];
      if (!execution?.timing) throw new Error(`Timing for case "${caseId}" has not been started`);
      stopTiming(execution, nowIso());
      this.store.saveRun(run);
      return run;
    });
  }

  startStepTiming(runId: string, caseId: string, stepId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const snap = this.snapshotCase(run, caseId);
      if (!snap.steps.some((s) => s.id === stepId)) {
        throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
      }
      const at = nowIso();
      const execution = this.ensureExecution(run, caseId);
      let stepExec = execution.steps[stepId];
      if (!stepExec) {
        stepExec = { status: 'pending', note: '' };
        execution.steps[stepId] = stepExec;
      }
      startTiming(stepExec, at);
      ensureTiming(execution, at);
      ensureTiming(run, at);
      refreshRunStatus(run, at);
      this.store.saveRun(run);
      return run;
    });
  }

  stopStepTiming(runId: string, caseId: string, stepId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const snap = this.snapshotCase(run, caseId);
      if (!snap.steps.some((s) => s.id === stepId)) {
        throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
      }
      const stepExec = run.executions[caseId]?.steps[stepId];
      if (!stepExec?.timing) throw new Error(`Timing for step "${stepId}" of case "${caseId}" has not been started`);
      stopTiming(stepExec, nowIso());
      this.store.saveRun(run);
      return run;
    });
  }

  /** Permanently remove a run file (a mistaken or stale run). Case definitions are unaffected; snapshots live only in the run file. */
  deleteRun(runId: string): void {
    this.store.deleteRun(runId);
  }

  /**
   * Store a comment or question on a run, optionally anchored to a case or
   * step. A reply (replyTo) inherits its parent's anchor and kind 'comment';
   * answering a question resolves it unless resolve is false.
   */
  addRunComment(
    runId: string,
    input: { text: string; kind?: RunCommentKind; caseId?: string; stepId?: string; replyTo?: string; author?: string; resolve?: boolean },
  ): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const text = input.text.trim();
      if (!text) throw new Error('Comment text must not be empty');
      const comments = (run.comments ??= []);
      let { caseId, stepId } = input;
      let kind: RunCommentKind = input.kind ?? 'comment';
      if (input.replyTo) {
        const parent = comments.find((c) => c.id === input.replyTo);
        if (!parent) throw new Error(`Comment "${input.replyTo}" does not exist in run "${run.id}"`);
        caseId = parent.caseId;
        stepId = parent.stepId;
        kind = 'comment';
        if (input.resolve !== false && parent.kind !== 'comment') parent.resolved = true;
      }
      if (stepId && !caseId) throw new Error('A step comment needs a caseId');
      if (caseId) {
        const snap = this.snapshotCase(run, caseId);
        if (stepId && !snap.steps.some((s) => s.id === stepId)) {
          throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
        }
      }
      pushComment(run, { kind, text, author: input.author ?? '', caseId, stepId, replyTo: input.replyTo });
      this.store.saveRun(run);
      return run;
    });
  }

  /** Raise the "hand off to agent" flag: a `casemanager listen` process reports it and the agent reads the hand-off. */
  requestAgent(runId: string): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      run.agentRequestedAt = nowIso();
      this.store.saveRun(run);
      return run;
    });
  }

  setRunCommentResolved(runId: string, commentId: string, resolved: boolean): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const comment = run.comments?.find((c) => c.id === commentId);
      if (!comment) throw new Error(`Comment "${commentId}" does not exist in run "${run.id}"`);
      comment.resolved = resolved;
      this.store.saveRun(run);
      return run;
    });
  }

  /** Ready-to-paste prompt that hands a run to an agent: open comments/questions, failures, and what to do next. */
  buildAgentHandoff(runId: string): string {
    const run = this.store.loadRun(runId);
    const summary = summarizeRun(run);
    const c = summary.counts;
    const comments = run.comments ?? [];
    const open = comments.filter((x) => !x.replyTo && !x.resolved);
    const where = (x: { caseId?: string; stepId?: string }) => (x.caseId ? ` [${x.caseId}${x.stepId ? `/${x.stepId}` : ''}]` : '');
    const lines = [
      `CaseManager run ${run.id} - "${run.title}" [${run.status}] in ${this.projectRoot}`,
      `${summary.totalCases} case(s): ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending.`,
      '',
      `Open comments and questions (${open.length}):`,
    ];
    if (open.length === 0) lines.push('- none');
    for (const q of open) {
      lines.push(`- ${q.id} ${q.kind}${where(q)} by ${q.author || 'unknown'}: ${q.text}`);
      for (const r of comments.filter((x) => x.replyTo === q.id)) lines.push(`    reply ${r.id} by ${r.author || 'unknown'}: ${r.text}`);
    }
    const problems = run.cases
      .map((snap) => ({ snap, status: deriveCaseStatus(snap.steps, run.executions[snap.caseId]) }))
      .filter((x) => x.status === 'failed' || x.status === 'blocked');
    lines.push('', `Failed or blocked cases (${problems.length}):`);
    if (problems.length === 0) lines.push('- none');
    for (const { snap, status } of problems) {
      const execution = run.executions[snap.caseId];
      lines.push(`- ${snap.caseId} ${snap.titleSnapshot} [${status}]${execution?.note ? ` - note: ${execution.note}` : ''}`);
      for (const step of snap.steps) {
        const e = execution?.steps[step.id];
        if (e && (e.status === 'failed' || e.status === 'blocked')) lines.push(`    step ${step.id} [${e.status}]: ${step.action}${e.note ? ` - note: ${e.note}` : ''}`);
      }
    }
    lines.push(
      '',
      'Use the casemanager MCP tools (get_run, get_case, add_comment, resolve_comment, record_step_result, finish_run):',
      '1. Answer each open question and comment with add_comment (replyTo = its id); that resolves it.',
      '2. For each failed or blocked case, investigate the cause and fix it or report what is blocking it.',
      '3. If nothing is open and every case is terminal, conclude the run with finish_run; otherwise say what is left.',
    );
    return lines.join('\n');
  }

  /**
   * Resolve once the run's derived status is completed. Checks immediately,
   * then on run-file changes (fs.watch) with a poll fallback. With timeoutMs
   * > 0, rejects with an ETIMEDOUT error after that long; 0 waits forever.
   */
  async waitForRunCompletion(
    runId: string,
    opts: { timeoutMs?: number; pollMs?: number } = {},
  ): Promise<{ run: TestRun; summary: RunSummary }> {
    const pollMs = opts.pollMs ?? 250;
    const check = (): { run: TestRun; summary: RunSummary } | null => {
      const run = this.store.loadRun(runId);
      return run.status === 'completed' ? { run, summary: summarizeRun(run) } : null;
    };
    const immediate = check();
    if (immediate) return immediate;

    return await new Promise((resolvePromise, rejectPromise) => {
      let settled = false;
      let watcher: FSWatcher | undefined;
      let interval: ReturnType<typeof setInterval>;
      let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        clearInterval(interval);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        try {
          watcher?.close();
        } catch {
          // already closed
        }
      };
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };
      const tryCheck = () => {
        let done: { run: TestRun; summary: RunSummary } | null;
        try {
          done = check();
        } catch (err) {
          settle(() => rejectPromise(err));
          return;
        }
        if (done) settle(() => resolvePromise(done));
      };
      interval = setInterval(tryCheck, pollMs);
      interval.unref?.();
      try {
        watcher = watch(this.store.runsDir, (_event, filename) => {
          if (!filename || String(filename).endsWith(`${runId}.json`)) tryCheck();
        });
        watcher.on('error', () => {
          // Polling fallback below still notices completion.
        });
      } catch {
        watcher = undefined;
      }
      if (opts.timeoutMs && opts.timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
          const err = new Error(`Timed out waiting for run "${runId}" to complete`) as NodeJS.ErrnoException;
          err.code = 'ETIMEDOUT';
          settle(() => rejectPromise(err));
        }, opts.timeoutMs);
        timeoutTimer.unref?.();
      }
    });
  }

  /** Start step/case/run timers before a command spawns, so step duration includes the command runtime. */
  private beginCommandTiming(runId: string, caseId: string, stepId: string, at: string): void {
    this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const snap = this.snapshotCase(run, caseId);
      if (!snap.steps.some((s) => s.id === stepId)) {
        throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
      }
      const execution = this.ensureExecution(run, caseId);
      ensureTiming(execution, at);
      ensureTiming(run, at);
      const previous = execution.steps[stepId];
      if (!previous) {
        execution.steps[stepId] = {
          status: 'pending',
          note: '',
          updatedAt: at,
          timing: newTiming(inferredStepStart(snap, execution, stepId, at)),
        };
      } else if (!previous.timing) {
        previous.timing = newTiming(inferredStepStart(snap, execution, stepId, at));
      }
      refreshRunStatus(run, at);
      this.store.saveRun(run);
    });
  }

  /** Persist a finished command run under the run lock, reloading fresh so concurrent marks made while the command ran are not overwritten. */
  private persistCommandRun(
    runId: string,
    caseId: string,
    stepId: string,
    commandRun: CommandRun,
    executor?: string,
    startedAt?: string,
  ): TestRun {
    return this.withRunLock(runId, () => {
      const run = this.store.loadRun(runId);
      const snap = this.snapshotCase(run, caseId);
      if (!snap.steps.some((s) => s.id === stepId)) {
        throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
      }
      const at = nowIso();
      const timingStart = startedAt ?? at;
      const execution = this.ensureExecution(run, caseId);
      const previous = execution.steps[stepId];
      ensureTiming(execution, timingStart);
      ensureTiming(run, timingStart);
      execution.steps[stepId] = {
        status: previous?.status ?? 'pending',
        note: previous?.note ?? '',
        updatedAt: at,
        timing: previous?.timing ?? newTiming(inferredStepStart(snap, execution, stepId, timingStart)),
        commandRun,
      };
      if (executor !== undefined) execution.executor = executor;
      refreshRunStatus(run, at);
      this.store.saveRun(run);
      return run;
    });
  }

  async runStepCommand(
    runId: string,
    caseId: string,
    stepId: string,
    opts: { confirm?: boolean; executor?: string } = {},
  ): Promise<RunStepCommandOutcome> {
    const run = this.store.loadRun(runId);
    const snap = this.snapshotCase(run, caseId);
    const step = snap.steps.find((s) => s.id === stepId);
    if (!step) throw new Error(`Step "${stepId}" does not exist in case "${caseId}" of run "${run.id}"`);
    if (!step.command) throw new Error(`Step "${stepId}" of case "${caseId}" has no command to run`);
    // AL-14 gate (commands only): a step command - preview included, so CLI
    // callers fail before prompting - runs only once the run-level and this
    // case's preconditions are checked in this run.
    const blockers = preconditionBlockers(run, caseId);
    if (blockers.length > 0) {
      const list = blockers
        .map((b) => `"${b.item.text}" (${b.scope === 'run' ? 'run-level' : `case ${caseId}`})`)
        .join('; ');
      throw new Error(
        `Cannot run command for step "${stepId}" of case "${caseId}": unchecked precondition(s): ${list}. ` +
          'Check them off first (CLI: casemanager check-precondition; TUI: Space; MCP: set_precondition_checked).',
      );
    }
    if (!opts.confirm) {
      return { requiresConfirmation: true, command: step.command, caseId, stepId };
    }
    const config = this.store.loadConfig();
    const commandStartedAt = nowIso();
    this.beginCommandTiming(runId, caseId, stepId, commandStartedAt);
    const result = await runCommand(step.command, {
      cwd: this.projectRoot,
      timeoutMs: config.commandTimeoutMs,
      maxOutputChars: config.maxOutputChars,
    });
    const commandRun: CommandRun = {
      command: step.command,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      outputTruncated: result.outputTruncated,
      output: result.output,
      confirmed: true,
      ranAt: nowIso(),
    };
    const updated = this.persistCommandRun(runId, caseId, stepId, commandRun, opts.executor, commandStartedAt);
    return { requiresConfirmation: false, commandRun, run: updated };
  }

  getSummary(): {
    projectRoot: string;
    totalCases: number;
    suites: Record<string, number>;
    totalRuns: number;
    lastRun: RunSummary | null;
  } {
    const cases = this.store.loadCases();
    const suites: Record<string, number> = {};
    for (const c of cases) suites[c.suite] = (suites[c.suite] ?? 0) + 1;
    const runs = this.store.loadRuns();
    return {
      projectRoot: this.projectRoot,
      totalCases: cases.length,
      suites,
      totalRuns: runs.length,
      lastRun: runs.length > 0 ? summarizeRun(runs[0]!) : null,
    };
  }

  /**
   * Statistics over test runs, optionally only those created at or after a
   * commit ("since" = baseCommit is that commit or a descendant of it in
   * git history). Pass rates are over terminal (non-pending) cases/steps,
   * so in-progress runs count without their pending results skewing rates.
   */
  getRunStatistics(opts: { sinceCommit?: string } = {}): RunStatistics {
    const sinceCommit = opts.sinceCommit?.trim() ? opts.sinceCommit.trim() : null;
    const allRuns = this.store.loadRuns();
    const excluded = { noBaseCommit: 0, unresolvableBaseCommit: 0, notDescendant: 0 };
    let resolvedSinceCommit: string | null = null;
    // baseCommit string -> in scope (true), out (false), unresolvable (null).
    const scopeByBaseCommit = new Map<string, boolean | null>();
    let scopedRuns: TestRun[] = allRuns;
    if (sinceCommit) {
      resolvedSinceCommit = gitResolveCommit(this.projectRoot, sinceCommit);
      if (!resolvedSinceCommit) {
        throw new Error(`Cannot resolve commit "${sinceCommit}" in this project repository`);
      }
      const sinceFull = resolvedSinceCommit;
      const inScope = (baseCommit: string): boolean | null => {
        const cached = scopeByBaseCommit.get(baseCommit);
        if (cached !== undefined) return cached;
        const full = gitResolveCommit(this.projectRoot, baseCommit);
        const result = full === null ? null : full === sinceFull || gitIsAncestorOrEqual(this.projectRoot, sinceFull, full);
        scopeByBaseCommit.set(baseCommit, result);
        return result;
      };
      scopedRuns = [];
      for (const runItem of allRuns) {
        if (!runItem.baseCommit) {
          excluded.noBaseCommit += 1;
          continue;
        }
        const scope = inScope(runItem.baseCommit);
        if (scope === null) excluded.unresolvableBaseCommit += 1;
        else if (!scope) excluded.notDescendant += 1;
        else scopedRuns.push(runItem);
      }
    }
    const runs = scopedRuns;

    const runsByStatus: Record<RunStatus, number> = { pending: 0, 'in-progress': 0, completed: 0 };
    const caseCounts: Record<Status, number> = { pending: 0, passed: 0, failed: 0, blocked: 0, skipped: 0 };
    const stepCounts: Record<Status, number> = { pending: 0, passed: 0, failed: 0, blocked: 0, skipped: 0 };
    let caseTotal = 0;
    let stepTotal = 0;
    const runTiming = emptyTimingStats();
    const caseTiming = emptyTimingStats();
    const stepTiming = emptyTimingStats();
    const perCaseMap = new Map<string, CaseRunStatistics>();
    // Newest-first by createdAt (not run id, whose same-second random suffix
    // orders arbitrarily), so the first sighting of a case carries its
    // newest title/suite/last result; later sightings only add counts.
    const orderedRuns = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    for (const runItem of orderedRuns) {
      runsByStatus[runItem.status] += 1;
      if (runItem.timing?.durationMs != null) addTimingSample(runTiming, runItem.timing.durationMs);
      for (const snap of runItem.cases) {
        const execution = runItem.executions[snap.caseId];
        const derived = deriveCaseStatus(snap.steps, execution);
        const caseDuration = execution?.timing?.durationMs ?? null;
        caseTotal += 1;
        caseCounts[derived] += 1;
        if (caseDuration !== null) addTimingSample(caseTiming, caseDuration);
        for (const step of snap.steps) {
          const stepExec = execution?.steps[step.id];
          const stepStatus = stepExec?.status ?? 'pending';
          stepTotal += 1;
          stepCounts[stepStatus] += 1;
          if (stepExec?.timing?.durationMs != null) addTimingSample(stepTiming, stepExec.timing.durationMs);
        }
        let entry = perCaseMap.get(snap.caseId);
        if (!entry) {
          entry = {
            caseId: snap.caseId,
            title: snap.titleSnapshot,
            suite: snap.suite,
            appearances: 0,
            passed: 0,
            failed: 0,
            blocked: 0,
            skipped: 0,
            pending: 0,
            lastStatus: derived,
            lastRunId: runItem.id,
            flaky: false,
            timing: { ...emptyTimingStats(), lastDurationMs: caseDuration },
          };
          perCaseMap.set(snap.caseId, entry);
        }
        if (caseDuration !== null) addTimingSample(entry.timing, caseDuration);
        entry.appearances += 1;
        entry[derived] += 1;
      }
    }
    const perCase = [...perCaseMap.values()];
    for (const entry of perCase) {
      entry.flaky = entry.passed > 0 && entry.failed > 0;
      finalizeTimingStats(entry.timing);
    }
    perCase.sort((a, b) => a.caseId.localeCompare(b.caseId));

    const totals = (total: number, counts: Record<Status, number>) => {
      const terminal = total - counts.pending;
      return {
        ...counts,
        total,
        terminal,
        passRate: terminal > 0 ? Math.round((counts.passed / terminal) * 10000) / 10000 : null,
      };
    };

    return {
      sinceCommit,
      resolvedSinceCommit,
      totalRuns: allRuns.length,
      runsInScope: runs.length,
      excluded,
      runsByStatus,
      cases: totals(caseTotal, caseCounts),
      steps: totals(stepTotal, stepCounts),
      timing: {
        runs: finalizeTimingStats(runTiming),
        cases: finalizeTimingStats(caseTiming),
        steps: finalizeTimingStats(stepTiming),
      },
      perCase,
    };
  }

  gitSha(): string | null {
    return currentGitSha(this.projectRoot);
  }

  runsDirPath(): string {
    return this.store.runsDir;
  }
}
