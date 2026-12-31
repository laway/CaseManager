import React, { useEffect, useRef, useState } from 'react';
import { Box, Text, render, useApp, useInput, useStdout } from 'ink';
import { execFileSync } from 'node:child_process';
import { watch, type FSWatcher } from 'node:fs';
import { userInfo } from 'node:os';
import { CaseManager, deriveCaseStatus, diffCases, diffRun, diffRunsList, formatDurationMs, formatStepProgress, preconditionBlockers, summarizeRun, type RunSummary, type SnapshotChange } from '../core/manager.js';
import { listKnownProjects, rememberProject, resolveProjectPath, type KnownProject } from '../core/projects.js';
import { jsonDirSignature } from '../core/store.js';
import { checkForUpdate } from '../core/update.js';
import { markupPlainText, parseMarkup, truncateMarkup, wrapMarkup, type MarkupSpan } from '../core/markup.js';
import type { CaseExecution, CommandRun, ExecutionTiming, RunCaseSnapshot, RunStatus, Status, TerminalStatus, TestCase, TestRun, TuiThemeName } from '../core/types.js';
import {
  RUN_STATUS_SHAPES,
  STATUS_SHAPES,
  THEMES,
  TUI_THEME_ENV,
  fitRangeFromStart,
  fitStepRange,
  isCompactTerminal,
  markStyle,
  nextTheme,
  resolveThemeName,
  wrapText,
  type TuiTheme,
} from './theme.js';

type Screen = 'runs' | 'cases' | 'runCases' | 'caseView' | 'detail' | 'confirm' | 'output' | 'note' | 'projects' | 'addProject';
type PendingConfirm = { kind: 'command' } | { kind: 'mark-case'; status: TerminalStatus } | null;
type PendingComment = { kind: 'comment' | 'question'; returnTo: 'detail' | 'runCases'; stepId?: string } | null;
type PendingMark = { scope: 'step' | 'case'; status: TerminalStatus; returnTo: 'detail' | 'runCases' } | null;

const STATUS_LABELS: Record<Status, string> = { pending: 'PEND', passed: 'PASS', failed: 'FAIL', blocked: 'BLOCK', skipped: 'SKIP' };

function timingSummary(timing: ExecutionTiming | undefined): string | null {
  if (!timing) return null;
  if (timing.finishedAt === null || timing.durationMs === null) return 'running';
  return formatDurationMs(timing.durationMs);
}

/** Shape + text label stay the signal; the theme colour is reinforcement, never the only cue. */
function StatusTag({ status, theme }: { status: Status; theme: TuiTheme }) {
  const bold = status === 'passed' || status === 'failed' || status === 'blocked';
  return (
    <Text color={theme.status[status]} bold={bold}>
      {`${STATUS_SHAPES[status]} [${STATUS_LABELS[status]}]`}
    </Text>
  );
}

function RunStatusTag({ status, theme }: { status: RunStatus; theme: TuiTheme }) {
  const color = status === 'completed' ? theme.status.passed : status === 'in-progress' ? theme.status.blocked : theme.status.pending;
  return (
    <Text color={color} bold={status !== 'pending'}>
      {`${RUN_STATUS_SHAPES[status]} [${status}]`}
    </Text>
  );
}

/**
 * One AL-31 toast line for a snapshot change. Attribution says `marked by
 * <executor>` only when the changed file recorded one (the watcher sees file
 * content only, never who wrote it) and `changed externally` otherwise.
 */
export function formatChangeLine(change: SnapshotChange): string {
  const attribution = (executor: string | undefined, verb: string): string =>
    executor ? `${verb} by ${executor}` : 'changed externally';
  switch (change.kind) {
    case 'step-status':
      return `[${STATUS_LABELS[change.to]}] ${change.caseId} ${change.stepId} ${attribution(change.executor, 'marked')} - just now`;
    case 'case-status':
      return `[${STATUS_LABELS[change.to]}] ${change.caseId} ${attribution(change.executor, 'marked')} - just now`;
    case 'step-note':
      return `[NOTE] ${change.caseId} ${change.stepId} ${attribution(change.executor, 'note added')} - just now`;
    case 'case-note':
      return `[NOTE] ${change.caseId} ${attribution(change.executor, 'note added')} - just now`;
    case 'command-run':
      return `[CMD] ${change.caseId} ${change.stepId} command run exit=${change.exitCode ?? 'null'}${change.executor ? ` by ${change.executor}` : ' - changed externally'} - just now`;
    case 'run-added':
      return `run added ${change.runId} - just now`;
    case 'run-deleted':
      return `run deleted ${change.runId} - just now`;
    case 'case-added':
      return `case added ${change.caseId} - just now`;
    case 'case-edited':
      return `case ${change.caseId} changed externally - just now`;
    case 'case-deleted':
      return `case deleted ${change.caseId} - just now`;
  }
}

/**
 * The one-line toast for a burst of AL-31 changes: the first change, with
 * the rest aggregated as `(+N more changes)`. A whole-case verdict (several
 * step changes in one case) leads with the case line, not its first step.
 */
export function toastTextForChanges(changes: readonly SnapshotChange[]): string {
  const first =
    changes.find((c) => c.kind === 'case-status' && changes.filter((o) => o.kind === 'step-status' && o.caseId === c.caseId).length > 1) ??
    changes[0]!;
  const line = formatChangeLine(first);
  return changes.length > 1 ? `${line} (+${changes.length - 1} more changes)` : line;
}

function truncate(text: string, max: number): string {
  const limit = Math.max(10, max);
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;
}

/** Index of the first unchecked precondition item, or null when all are checked (AL-14). */
function firstUncheckedPrecondition(
  items: readonly { id: string }[] | undefined,
  checks: Record<string, unknown> | undefined,
): number | null {
  const idx = (items ?? []).findIndex((p) => !checks?.[p.id]);
  return idx >= 0 ? idx : null;
}

function windowRange(selected: number, total: number, size: number): [number, number] {
  const page = Math.max(1, size);
  if (total <= page) return [0, total];
  const start = Math.min(Math.max(0, selected - Math.floor(page / 2)), total - page);
  return [start, start + page];
}

function currentExecutor(): string {
  try {
    return userInfo().username || 'unknown';
  } catch {
    return 'unknown';
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Display name of the owning project: the folder holding .casemanager/. */
function projectNameOf(projectRoot: string): string {
  const parts = projectRoot.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? projectRoot;
}

interface BootData {
  runs: RunSummary[];
  cases: TestCase[];
  run: TestRun | null;
  error: string | null;
}

function loadBoot(manager: CaseManager | null, initialRunId?: string): BootData {
  if (!manager) return { runs: [], cases: [], run: null, error: null };
  try {
    const runs = manager.listRuns().map(summarizeRun);
    const cases = manager.listCases();
    if (initialRunId) {
      return { runs, cases, run: manager.getRun(initialRunId), error: null };
    }
    return { runs, cases, run: null, error: null };
  } catch (err) {
    return { runs: [], cases: [], run: null, error: errorMessage(err) };
  }
}

export interface TuiProps {
  /** Active project at launch; null starts on the project picker (no project found from cwd). */
  manager?: CaseManager | null;
  initialRunId?: string;
  initialTheme?: string;
  /** Registry folder override (defaults to CASEMANAGER_HOME or ~/.casemanager); tests point it at a temp folder. */
  registryHome?: string;
}

/** Folder identity for the picker: resolved, and case-insensitive on Windows. */
function sameProjectPath(a: string, b: string): boolean {
  const normalize = (p: string): string => {
    const resolved = p.replace(/[\\/]+$/, '') || p;
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(a) === normalize(b);
}

type CompactMode = 'auto' | boolean;

export function App({ manager: initialManager, initialRunId, initialTheme, registryHome }: TuiProps) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const size = stdout as unknown as { columns?: number; rows?: number } | undefined;
  const termCols = size?.columns ?? 80;
  const termRows = size?.rows ?? 24;
  // Header + footer + borders + list heading leave this many rows for list items.
  const listPageSize = Math.min(40, Math.max(3, termRows - 9));
  const executor = currentExecutor();
  // The active project is state, not a fixed prop: the picker (o on the list
  // screens) swaps it in place - every handler below reads this binding, the
  // watcher effect re-subscribes to the new project's folders, and boot-style
  // state is reset by switchToProject.
  const [manager, setManager] = useState<CaseManager | null>(initialManager ?? null);
  const projectName = manager ? projectNameOf(manager.projectRoot) : '(no project)';

  const [boot] = useState<BootData>(() => loadBoot(initialManager ?? null, initialRunId));
  const [screen, setScreen] = useState<Screen>(boot.run ? 'runCases' : initialManager ? 'runs' : 'projects');
  const [runsList, setRunsList] = useState<RunSummary[]>(boot.runs);
  const [globalCases, setGlobalCases] = useState<TestCase[]>(boot.cases);
  const [run, setRun] = useState<TestRun | null>(boot.run);
  const [error, setError] = useState<string | null>(boot.error);
  const [selectedRunIdx, setSelectedRunIdx] = useState(0);
  const [selectedGlobalCaseIdx, setSelectedGlobalCaseIdx] = useState(0);
  const [selectedCaseIdx, setSelectedCaseIdx] = useState(0);
  const [selectedStepIdx, setSelectedStepIdx] = useState(0);
  // AL-14 precondition cursors: non-null means the cursor sits on that
  // checklist item instead of a case/step; up/down crosses between the two
  // lists, Space toggles the item under the cursor.
  const [selectedRunPreIdx, setSelectedRunPreIdx] = useState<number | null>(() =>
    firstUncheckedPrecondition(boot.run?.preconditions, boot.run?.preconditionChecks),
  );
  const [selectedCasePreIdx, setSelectedCasePreIdx] = useState<number | null>(null);
  const [searchText, setSearchText] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [pendingMark, setPendingMark] = useState<PendingMark>(null);
  const [noteText, setNoteText] = useState('');
  const [pendingComment, setPendingComment] = useState<PendingComment>(null);
  const [running, setRunning] = useState(false);
  const [lastCommandRun, setLastCommandRun] = useState<CommandRun | null>(null);
  // AL-31 live-reload feedback: a one-line toast for applied external
  // changes, the `l` follow pause, and batches counted while paused (or on
  // a modal screen) instead of applied.
  const [toast, setToast] = useState<string | null>(null);
  const [followPaused, setFollowPaused] = useState(false);
  const [pendingChanges, setPendingChanges] = useState(0);
  const effectivePaused = followPaused || screen === 'note' || screen === 'confirm' || screen === 'output';
  // Project picker (o): the remembered projects, the cursor, where Esc
  // returns to, and the add-by-path text. The list is re-read from the
  // registry every time the picker opens.
  const [projectsList, setProjectsList] = useState<KnownProject[]>(() =>
    listKnownProjects({ homeDir: registryHome, currentRoot: initialManager?.projectRoot }),
  );
  const [selectedProjectIdx, setSelectedProjectIdx] = useState(0);
  const [projectsReturnTo, setProjectsReturnTo] = useState<'runs' | 'cases' | 'runCases'>('runs');
  const [addPathText, setAddPathText] = useState('');

  // Display settings (AL-19): theme/wrap/compact start from the App prop,
  // CASEMANAGER_TUI_THEME, then .casemanager/config.json, then defaults.
  // The t key also saves the picked theme to config.json; c/w stay session-only.
  const [themeName, setThemeName] = useState<TuiThemeName>(() => {
    let configTheme: string | undefined;
    try {
      configTheme = manager?.loadConfig().tuiTheme;
    } catch {
      configTheme = undefined;
    }
    return resolveThemeName({ explicit: initialTheme, env: process.env[TUI_THEME_ENV], config: configTheme });
  });
  const theme = THEMES[themeName];
  const [wrapOn, setWrapOn] = useState<boolean>(() => {
    try {
      return manager?.loadConfig().tuiWrap ?? false;
    } catch {
      return false;
    }
  });
  const [compactMode, setCompactMode] = useState<CompactMode>(() => {
    try {
      return manager?.loadConfig().tuiCompact ?? 'auto';
    } catch {
      return 'auto';
    }
  });
  const compact = compactMode === 'auto' ? isCompactTerminal(termCols, termRows) : compactMode;
  // Blank rows between a screen's header and its body, between steps, and
  // before the notes/comments below them; compact terminals keep them dense.
  const gap = compact ? 0 : 1;

  const [updateNoticeVersion, setUpdateNoticeVersion] = useState<string | null>(null);

  // Comment animation: a spinner on threads still waiting for an answer, and a
  // blink-then-fade on a reply that arrives while the run is open. `tick`
  // advances every 250ms only while something is waiting or fading.
  const [tick, setTick] = useState(0);
  const arrivedAt = useRef<Map<string, number>>(new Map());
  const knownReplies = useRef<{ runId: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    const replyIds = new Set((run?.comments ?? []).filter((c) => c.replyTo).map((c) => c.id));
    if (!run) return;
    if (knownReplies.current?.runId === run.id) {
      for (const id of replyIds) if (!knownReplies.current.ids.has(id)) arrivedAt.current.set(id, Date.now());
    }
    knownReplies.current = { runId: run.id, ids: replyIds };
  }, [run]);
  useEffect(() => {
    const active = () =>
      (run?.comments ?? []).some((c) => !c.replyTo && !c.resolved && !(run?.comments ?? []).some((r) => r.replyTo === c.id)) ||
      [...arrivedAt.current.values()].some((t) => Date.now() - t < 3500);
    if (!active()) return;
    const timer = setInterval(() => {
      setTick((n) => n + 1);
      if (!active()) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [run]);

  // Passive update check: uses the daily cache, fetches only when stale, and
  // never blocks or breaks the UI if the registry is unreachable.
  useEffect(() => {
    if (process.env.CASEMANAGER_NO_UPDATE_CHECK) return;
    let cancelled = false;
    void checkForUpdate()
      .then((r) => {
        if (!cancelled && r.updateAvailable && r.latestVersion) setUpdateNoticeVersion(r.latestVersion);
      })
      .catch(() => {
        // checkForUpdate already swallows network errors; stay silent here.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const currentRunIdRef = useRef<string | null>(null);
  useEffect(() => {
    currentRunIdRef.current = run?.id ?? null;
  });

  // AL-31: the watcher effect mounts once, so everything it needs is read
  // through refs that the sync effect after the derived values keeps
  // current every render: the last applied snapshot (the diff baseline -
  // our own writes land in it via the same sync, so they never toast), the
  // cursor identities, the filter text, and the pause state.
  const baselineRef = useRef<{ run: TestRun | null; cases: TestCase[]; runs: RunSummary[] }>({
    run: boot.run,
    cases: boot.cases,
    runs: boot.runs,
  });
  const cursorRef = useRef({
    runId: null as string | null,
    caseId: null as string | null,
    stepId: null as string | null,
    globalCaseId: null as string | null,
    runIdx: 0,
    caseIdx: 0,
    stepIdx: 0,
    globalIdx: 0,
  });
  const searchTextRef = useRef(searchText);
  const screenRef = useRef(screen);
  const followPausedRef = useRef(followPaused);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applyReloadRef = useRef<() => void>(() => undefined);

  // Auto-reload: watch the .casemanager JSON files and refresh lists (and the
  // open run) when they change underneath us - an agent via MCP, a CLI in
  // another terminal, or an editor saving a case. While follow is paused
  // (`l`) or a modal screen is up (note/confirm/output), a change batch is
  // only counted as `changes waiting: N`; the resume effect below applies it
  // (with its toast) once the screen is interactive again.
  useEffect(() => {
    if (!manager) return;
    const dirs = [manager.store.dataDir, manager.store.casesDir, manager.store.runsDir];
    // Poll fallback (see jsonDirSignature): fs.watch alone never recovers
    // when a dir is missing at watch time or removed/recreated while
    // watching; switching projects used to mask both by re-subscribing.
    let lastSignature = jsonDirSignature(dirs);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reload = () => {
      lastSignature = jsonDirSignature(dirs);
      const paused =
        followPausedRef.current || screenRef.current === 'note' || screenRef.current === 'confirm' || screenRef.current === 'output';
      if (paused) {
        setPendingChanges((n) => n + 1);
        return;
      }
      applyReloadRef.current();
    };
    const onChange = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(reload, 150);
      timer.unref?.();
    };
    const watchers: FSWatcher[] = [];
    for (const dir of dirs) {
      try {
        const watcher = watch(dir, (_event, filename) => {
          if (filename && !String(filename).endsWith('.json')) return;
          onChange();
        });
        watcher.on('error', () => {
          // Dead watcher: the poll below still notices changes.
        });
        watchers.push(watcher);
      } catch {
        // Watcher unavailable (e.g. dir not there yet): the poll below picks
        // the folder up when it appears.
      }
    }
    const poll = setInterval(() => {
      const next = jsonDirSignature(dirs);
      if (next !== lastSignature) {
        lastSignature = next;
        onChange();
      }
    }, 1000);
    poll.unref?.();
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      for (const watcher of watchers) watcher.close();
    };
    // Re-subscribes when the picker switches projects; everything else the
    // reload path needs is read through refs, so it always sees the active
    // project. The toast timer is cleared by the unmount effect below -
    // clearing it here would kill a switch toast set in the same batch.
  }, [manager]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const onCasesTab = screen === 'cases' || screen === 'caseView';

  const runIdx = Math.min(selectedRunIdx, Math.max(0, runsList.length - 1));

  const filteredGlobalCases = globalCases.filter((c) => {
    if (!searchText) return true;
    const haystack = `${c.id} ${c.title} ${c.suite} ${c.tags.join(' ')}`.toLowerCase();
    return haystack.includes(searchText.toLowerCase());
  });
  const globalCaseIdx = Math.min(selectedGlobalCaseIdx, Math.max(0, filteredGlobalCases.length - 1));
  const currentGlobalCase = filteredGlobalCases[globalCaseIdx] ?? null;

  const projectIdx = Math.min(selectedProjectIdx, Math.max(0, projectsList.length - 1));
  const currentProjectEntry = projectsList[projectIdx] ?? null;

  const filteredCases = run
    ? run.cases.filter((snap) => {
        if (!searchText) return true;
        const haystack = `${snap.caseId} ${snap.titleSnapshot} ${snap.suite} ${snap.tags.join(' ')}`.toLowerCase();
        return haystack.includes(searchText.toLowerCase());
      })
    : [];
  const caseIdx = Math.min(selectedCaseIdx, Math.max(0, filteredCases.length - 1));
  const currentCase = filteredCases[caseIdx] ?? null;
  const stepIdx = currentCase ? Math.min(selectedStepIdx, Math.max(0, currentCase.steps.length - 1)) : 0;
  const currentStep = currentCase?.steps[stepIdx] ?? null;
  const runPreCount = run?.preconditions?.length ?? 0;
  const runPreIdx = selectedRunPreIdx !== null && selectedRunPreIdx < runPreCount ? selectedRunPreIdx : null;
  const currentRunPrecondition = runPreIdx !== null ? run!.preconditions![runPreIdx]! : null;
  const casePreCount = currentCase?.preconditions?.length ?? 0;
  const casePreIdx =
    selectedCasePreIdx !== null && currentCase && selectedCasePreIdx < casePreCount ? selectedCasePreIdx : null;
  const currentCasePrecondition = casePreIdx !== null && currentCase ? currentCase.preconditions![casePreIdx]! : null;

  // Runs after every render, before the resume effect below: the applied
  // snapshot and cursor identities the watcher diffs and resolves against.
  // Declared ahead of the resume effect so a reload applying on resume
  // diffs against the state this render just applied (own writes included).
  useEffect(() => {
    baselineRef.current = { run, cases: globalCases, runs: runsList };
    cursorRef.current = {
      runId: runsList[runIdx]?.runId ?? null,
      caseId: currentCase?.caseId ?? null,
      stepId: currentStep?.id ?? null,
      globalCaseId: currentGlobalCase?.id ?? null,
      runIdx,
      caseIdx,
      stepIdx,
      globalIdx: globalCaseIdx,
    };
    searchTextRef.current = searchText;
    screenRef.current = screen;
    followPausedRef.current = followPaused;
  });

  // AL-31: load the next snapshot, diff it against the applied baseline,
  // and only then replace state - cursors re-resolved by identity (caseId /
  // stepId / runId) against the new lists under the same filter, falling
  // back to the clamped numeric index when the item is gone. External
  // changes surface as one toast line; our own writes diff to nothing
  // because the sync effect already moved the baseline onto them.
  function applyReload() {
    if (!manager) return;
    const baseline = baselineRef.current;
    let nextRuns = baseline.runs;
    let nextCases = baseline.cases;
    try {
      nextRuns = manager.listRuns().map(summarizeRun);
    } catch (err) {
      setError(errorMessage(err));
    }
    try {
      nextCases = manager.listCases();
    } catch (err) {
      setError(errorMessage(err));
    }
    const openedRunId = currentRunIdRef.current;
    let nextRun: TestRun | null = null;
    let runDeleted = false;
    if (openedRunId) {
      try {
        nextRun = manager.getRun(openedRunId);
      } catch (err) {
        if (errorMessage(err).includes('not found')) {
          runDeleted = true;
        } else {
          setError(errorMessage(err));
          nextRun = baseline.run;
        }
      }
    }
    const changes: SnapshotChange[] = [
      ...(nextRun ? diffRun(baseline.run, nextRun) : []),
      ...diffRunsList(baseline.runs, nextRuns),
      ...diffCases(baseline.cases, nextCases),
    ];
    const cursor = cursorRef.current;
    const search = searchTextRef.current;
    const clampIdx = (idx: number, length: number): number => Math.min(Math.max(0, idx), Math.max(0, length - 1));
    const runPos = nextRuns.findIndex((r) => r.runId === cursor.runId);
    setSelectedRunIdx(runPos >= 0 ? runPos : clampIdx(cursor.runIdx, nextRuns.length));
    const filteredNextGlobal = nextCases.filter((c) => {
      if (!search) return true;
      const haystack = `${c.id} ${c.title} ${c.suite} ${c.tags.join(' ')}`.toLowerCase();
      return haystack.includes(search.toLowerCase());
    });
    const globalPos = filteredNextGlobal.findIndex((c) => c.id === cursor.globalCaseId);
    setSelectedGlobalCaseIdx(globalPos >= 0 ? globalPos : clampIdx(cursor.globalIdx, filteredNextGlobal.length));
    if (nextRun) {
      const filteredNextCases = nextRun.cases.filter((snap) => {
        if (!search) return true;
        const haystack = `${snap.caseId} ${snap.titleSnapshot} ${snap.suite} ${snap.tags.join(' ')}`.toLowerCase();
        return haystack.includes(search.toLowerCase());
      });
      const casePos = filteredNextCases.findIndex((snap) => snap.caseId === cursor.caseId);
      setSelectedCaseIdx(casePos >= 0 ? casePos : clampIdx(cursor.caseIdx, filteredNextCases.length));
      const nextSnap = nextRun.cases.find((snap) => snap.caseId === cursor.caseId);
      if (nextSnap && cursor.stepId) {
        const stepPos = nextSnap.steps.findIndex((s) => s.id === cursor.stepId);
        if (stepPos >= 0) setSelectedStepIdx(stepPos);
      }
    }
    setRunsList(nextRuns);
    setGlobalCases(nextCases);
    if (runDeleted) {
      setRun(null);
      setScreen('runs');
      setPendingMark(null);
      setPendingConfirm(null);
      setNoteText('');
      setLastCommandRun(null);
    } else if (nextRun) {
      setRun(nextRun);
    }
    if (changes.length > 0) {
      setToast(toastTextForChanges(changes));
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToast(null), 5000);
      toastTimerRef.current.unref?.();
    }
  }
  applyReloadRef.current = applyReload;

  // Resume: leaving the pause (`l` again) or a modal screen applies the
  // counted batches exactly once, toast included.
  useEffect(() => {
    if (!effectivePaused && pendingChanges > 0) {
      setPendingChanges(0);
      applyReloadRef.current();
    }
  }, [effectivePaused, pendingChanges]);

  function reloadRuns() {
    if (!manager) return;
    try {
      setRunsList(manager.listRuns().map(summarizeRun));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function reloadGlobalCases() {
    if (!manager) return;
    try {
      setGlobalCases(manager.listCases());
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function switchToRuns() {
    reloadRuns();
    setSearchMode(false);
    setSearchText('');
    setScreen('runs');
  }

  function switchToCases() {
    reloadGlobalCases();
    setSearchMode(false);
    setSearchText('');
    setSelectedGlobalCaseIdx(0);
    setScreen('cases');
  }

  /** Open the project picker (o on the list screens): re-read the registry, cursor on the active project. */
  function openProjects(returnTo: 'runs' | 'cases' | 'runCases') {
    const known = listKnownProjects({ homeDir: registryHome, currentRoot: manager?.projectRoot });
    setProjectsList(known);
    const currentIdx = manager ? known.findIndex((p) => sameProjectPath(p.path, manager.projectRoot)) : -1;
    setSelectedProjectIdx(currentIdx > 0 ? currentIdx : 0);
    setProjectsReturnTo(returnTo);
    setError(null);
    setScreen('projects');
  }

  /**
   * Switch the whole session to another project in place: validate its
   * config first (a bad project leaves the current one untouched), remember
   * it in the registry, then reset every per-project cursor/screen to a
   * fresh boot on the new project. The theme re-resolves from the new
   * project's saved config (explicit --theme / env still win), so a picker
   * launch starts in the picked project's theme instead of the boot
   * default; wrap/compact stay with the session, and `t` from now on saves
   * to the new project.
   */
  function switchToProject(root: string): boolean {
    let next: CaseManager;
    let nextConfig: ReturnType<CaseManager['loadConfig']>;
    try {
      next = new CaseManager(root);
      nextConfig = next.loadConfig();
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
    try {
      rememberProject(root, { homeDir: registryHome });
    } catch {
      // Registry is a convenience listing; switching still works.
    }
    const known = listKnownProjects({ homeDir: registryHome, currentRoot: root });
    setProjectsList(known);
    const nextIdx = known.findIndex((p) => sameProjectPath(p.path, root));
    setSelectedProjectIdx(nextIdx > 0 ? nextIdx : 0);
    setManager(next);
    setThemeName(resolveThemeName({ explicit: initialTheme, env: process.env[TUI_THEME_ENV], config: nextConfig.tuiTheme }));
    const nextBoot = loadBoot(next);
    setRunsList(nextBoot.runs);
    setGlobalCases(nextBoot.cases);
    setRun(null);
    setError(nextBoot.error);
    setSelectedRunIdx(0);
    setSelectedGlobalCaseIdx(0);
    setSelectedCaseIdx(0);
    setSelectedStepIdx(0);
    setSelectedRunPreIdx(null);
    setSelectedCasePreIdx(null);
    setSearchText('');
    setSearchMode(false);
    setShowHelp(false);
    setPendingConfirm(null);
    setPendingMark(null);
    setNoteText('');
    setRunning(false);
    setLastCommandRun(null);
    setFollowPaused(false);
    setPendingChanges(0);
    setScreen('runs');
    setToast(`Switched to project ${projectNameOf(root)} - just now`);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
    toastTimerRef.current.unref?.();
    return true;
  }

  function pickProject(entry: KnownProject) {
    if (manager && sameProjectPath(entry.path, manager.projectRoot)) {
      setScreen(projectsReturnTo === 'runCases' && !run ? 'runs' : projectsReturnTo);
      return;
    }
    switchToProject(entry.path);
  }

  function submitAddProject() {
    let root: string;
    try {
      root = resolveProjectPath(addPathText);
    } catch (err) {
      setError(errorMessage(err));
      return;
    }
    if (switchToProject(root)) {
      setAddPathText('');
      setError(null);
    }
  }

  function openRun(runId: string) {
    if (!manager) return;
    try {
      const loaded = manager.getRun(runId);
      setRun(loaded);
      setSelectedCaseIdx(0);
      setSelectedRunPreIdx(firstUncheckedPrecondition(loaded.preconditions, loaded.preconditionChecks));
      setScreen('runCases');
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function createNewRun() {
    if (!manager) return;
    try {
      const created = manager.createRun({});
      reloadRuns();
      setRun(created);
      setSelectedCaseIdx(0);
      setSelectedRunPreIdx(firstUncheckedPrecondition(created.preconditions, created.preconditionChecks));
      setSearchText('');
      setScreen('runCases');
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function toggleRunPrecondition() {
    if (!manager || !run || !currentRunPrecondition) return;
    try {
      const checked = !run.preconditionChecks?.[currentRunPrecondition.id];
      setRun(manager.setRunPreconditionChecked(run.id, currentRunPrecondition.id, checked, { executor }));
      reloadRuns();
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function toggleCasePrecondition() {
    if (!manager || !run || !currentCase || !currentCasePrecondition) return;
    try {
      const checked = !run.executions[currentCase.caseId]?.preconditions?.[currentCasePrecondition.id];
      setRun(manager.setCasePreconditionChecked(run.id, currentCase.caseId, currentCasePrecondition.id, checked, { executor }));
      reloadRuns();
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function applyMark(scope: 'step' | 'case', status: Status, note?: string) {
    if (!manager || !run || !currentCase) return;
    try {
      let updated: TestRun;
      if (scope === 'step') {
        if (!currentStep) return;
        updated = manager.recordStepResult(run.id, currentCase.caseId, currentStep.id, status, { note, executor });
        // Auto-advance to the next step (clamped at the last one); resets stay put.
        if (status !== 'pending') setSelectedStepIdx(Math.min(stepIdx + 1, currentCase.steps.length - 1));
      } else {
        updated = manager.recordCaseResult(run.id, currentCase.caseId, status, { note, executor });
        // Auto-advance to the next case in the run list (clamped at the last one); resets stay put.
        if (status !== 'pending') setSelectedCaseIdx(Math.min(caseIdx + 1, Math.max(0, filteredCases.length - 1)));
      }
      setRun(updated);
      reloadRuns();
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function submitComment(kind: 'comment' | 'question', text: string, stepId?: string) {
    if (!manager || !run || !text.trim()) return;
    try {
      const updated = manager.addRunComment(run.id, { text, kind, caseId: currentCase?.caseId, stepId, author: executor });
      setRun(updated);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function copyHandoff() {
    if (!manager || !run) return;
    try {
      manager.requestAgent(run.id);
      const text = manager.buildAgentHandoff(run.id);
      // OSC 52 asks the terminal to set the clipboard; Windows also gets clip.exe, which works in any terminal.
      process.stdout.write(`\x1b]52;c;${Buffer.from(text, 'utf8').toString('base64')}\x07`);
      if (process.platform === 'win32') execFileSync('clip', [], { input: Buffer.from(text, 'utf16le') });
      setToast(`Sent to agent (if listening) and prompt for ${run.id} copied`);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function executeConfirmedCommand() {
    if (!manager || !run || !currentCase || !currentStep?.command) return;
    const { id: runId } = run;
    const { caseId } = currentCase;
    const stepId = currentStep.id;
    setRunning(true);
    setLastCommandRun(null);
    setScreen('output');
    try {
      const outcome = await manager.runStepCommand(runId, caseId, stepId, { confirm: true, executor });
      if (!outcome.requiresConfirmation) {
        setRun(outcome.run);
        setLastCommandRun(outcome.commandRun);
        reloadRuns();
      }
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  useInput((input, key) => {
    if (screen === 'addProject') {
      if (key.escape) {
        setAddPathText('');
        setError(null);
        setScreen('projects');
        return;
      }
      if (key.return) {
        submitAddProject();
        return;
      }
      if (key.backspace || key.delete) {
        setAddPathText((v) => v.slice(0, -1));
        return;
      }
      if (key.tab) return;
      if (!key.ctrl && !key.meta && input) setAddPathText((v) => v + input);
      return;
    }

    if (screen === 'note') {
      if (key.escape) {
        const back = pendingMark?.returnTo ?? pendingComment?.returnTo ?? 'detail';
        setPendingMark(null);
        setPendingComment(null);
        setNoteText('');
        setScreen(back);
        return;
      }
      if (key.return) {
        if (pendingMark) applyMark(pendingMark.scope, pendingMark.status, noteText);
        if (pendingComment) submitComment(pendingComment.kind, noteText, pendingComment.stepId);
        const back = pendingMark?.returnTo ?? pendingComment?.returnTo ?? 'detail';
        setPendingMark(null);
        setPendingComment(null);
        setNoteText('');
        setScreen(back);
        return;
      }
      if (key.backspace || key.delete) {
        setNoteText((v) => v.slice(0, -1));
        return;
      }
      if (key.tab) return;
      if (!key.ctrl && !key.meta && input) setNoteText((v) => v + input);
      return;
    }

    if (searchMode) {
      if (key.escape || key.return) {
        setSearchMode(false);
        return;
      }
      if (key.backspace || key.delete) {
        setSearchText((v) => v.slice(0, -1));
        setSelectedCaseIdx(0);
        setSelectedRunPreIdx(null);
        setSelectedGlobalCaseIdx(0);
        return;
      }
      if (key.tab) return;
      if (!key.ctrl && !key.meta && input) {
        setSearchText((v) => v + input);
        setSelectedCaseIdx(0);
        setSelectedRunPreIdx(null);
        setSelectedGlobalCaseIdx(0);
      }
      return;
    }

    if (running) return;

    // Top menu: Tab switches between the Test Runs and Test Cases lists.
    // Only on list screens - never mid-action (detail/confirm/output/note).
    if (key.tab) {
      if (screen === 'runs' || screen === 'runCases') switchToCases();
      else if (screen === 'cases' || screen === 'caseView') switchToRuns();
      return;
    }

    if (input === '?') {
      setShowHelp((v) => !v);
      return;
    }

    // Display settings: t cycles the theme (the whole TUI re-renders in the
    // new colours) and saves the pick to config.json, c cycles compact
    // auto/forced on/forced off and w toggles text wrapping on detail/case
    // screens, both session-only. l toggles AL-31 follow-pause. Note and
    // search input never reach here, so typing these letters still works
    // there.
    if (input === 't') {
      const next = nextTheme(themeName);
      setThemeName(next);
      try {
        manager?.setTuiTheme(next);
      } catch {
        // The session theme still applies; the next run falls back to config/env.
      }
      return;
    }
    if (input === 'c') {
      setCompactMode((v) => (v === 'auto' ? true : v === true ? false : 'auto'));
      return;
    }
    if (input === 'w') {
      setWrapOn((v) => !v);
      return;
    }
    if (input === 'l') {
      setFollowPaused((v) => !v);
      return;
    }

    if (screen === 'confirm') {
      if (input === 'y' || input === 'Y' || key.return) {
        const pending = pendingConfirm;
        setPendingConfirm(null);
        if (pending?.kind === 'command') {
          void executeConfirmedCommand();
        } else if (pending?.kind === 'mark-case') {
          applyMark('case', pending.status);
          // Whole-case verdict from detail: land back on the case list,
          // where applyMark has advanced the cursor to the next case.
          setScreen('runCases');
        }
        return;
      }
      if (input === 'n' || input === 'N' || key.escape) {
        setPendingConfirm(null);
        setScreen('detail');
      }
      return;
    }

    if (screen === 'output') {
      if (key.escape || key.return || input === 'q') setScreen('detail');
      return;
    }

    if (key.upArrow) {
      if (screen === 'projects') setSelectedProjectIdx((i) => Math.max(0, Math.min(i, projectsList.length - 1) - 1));
      if (screen === 'runs') setSelectedRunIdx((i) => Math.max(0, Math.min(i, runsList.length - 1) - 1));
      if (screen === 'cases') setSelectedGlobalCaseIdx((i) => Math.max(0, Math.min(i, filteredGlobalCases.length - 1) - 1));
      // AL-14: the run/setup list and the case list share one cursor - up from
      // the first case lands on the last run precondition, and vice versa.
      if (screen === 'runCases') {
        if (runPreIdx !== null) {
          if (runPreIdx > 0) setSelectedRunPreIdx(runPreIdx - 1);
          else {
            setSelectedRunPreIdx(null);
            setSelectedCaseIdx(0);
          }
        } else if (caseIdx > 0) setSelectedCaseIdx(caseIdx - 1);
        else if (runPreCount > 0) setSelectedRunPreIdx(runPreCount - 1);
      }
      if (screen === 'detail') {
        if (casePreIdx !== null) {
          if (casePreIdx > 0) setSelectedCasePreIdx(casePreIdx - 1);
          else {
            setSelectedCasePreIdx(null);
            setSelectedStepIdx(0);
          }
        } else if (stepIdx > 0) setSelectedStepIdx(stepIdx - 1);
        else if (casePreCount > 0) setSelectedCasePreIdx(casePreCount - 1);
      }
      return;
    }
    if (key.downArrow) {
      if (screen === 'projects') setSelectedProjectIdx((i) => Math.min(Math.max(0, projectsList.length - 1), i + 1));
      if (screen === 'runs') setSelectedRunIdx((i) => Math.min(Math.max(0, runsList.length - 1), i + 1));
      if (screen === 'cases') setSelectedGlobalCaseIdx((i) => Math.min(Math.max(0, filteredGlobalCases.length - 1), i + 1));
      if (screen === 'runCases') {
        if (runPreIdx !== null) {
          if (runPreIdx < runPreCount - 1) setSelectedRunPreIdx(runPreIdx + 1);
          else {
            setSelectedRunPreIdx(null);
            setSelectedCaseIdx(0);
          }
        } else setSelectedCaseIdx(Math.min(Math.max(0, filteredCases.length - 1), caseIdx + 1));
      }
      if (screen === 'detail' && currentCase) {
        if (casePreIdx !== null) {
          if (casePreIdx < casePreCount - 1) setSelectedCasePreIdx(casePreIdx + 1);
          else {
            setSelectedCasePreIdx(null);
            setSelectedStepIdx(0);
          }
        } else setSelectedStepIdx(Math.min(currentCase.steps.length - 1, stepIdx + 1));
      }
      return;
    }

    if (screen === 'projects') {
      if (key.escape || input === 'o') {
        if (manager) setScreen(projectsReturnTo === 'runCases' && !run ? 'runs' : projectsReturnTo);
        return;
      }
      if (input === 'q') {
        exit();
        return;
      }
      if (input === 'a') {
        setAddPathText('');
        setError(null);
        setScreen('addProject');
        return;
      }
      if (key.return && currentProjectEntry) pickProject(currentProjectEntry);
      return;
    }

    if (screen === 'runs') {
      if (input === 'o') {
        openProjects('runs');
        return;
      }
      if (input === 'q') {
        exit();
        return;
      }
      if (input === 'n') {
        createNewRun();
        return;
      }
      if (input === 'd' && manager && runsList[runIdx]) {
        try {
          const copy = manager.duplicateRun(runsList[runIdx]!.runId);
          const runs = manager.listRuns().map(summarizeRun);
          setRunsList(runs);
          const copyIdx = runs.findIndex((s) => s.runId === copy.id);
          setSelectedRunIdx(copyIdx >= 0 ? copyIdx : 0);
          setError(null);
        } catch (err) {
          setError(errorMessage(err));
        }
        return;
      }
      if (key.return && runsList[runIdx]) openRun(runsList[runIdx]!.runId);
      return;
    }

    if (screen === 'cases') {
      if (input === 'o') {
        openProjects('cases');
        return;
      }
      if (key.escape) {
        switchToRuns();
        return;
      }
      if (input === 'q') {
        exit();
        return;
      }
      if (input === '/') {
        setSearchMode(true);
        return;
      }
      if (key.return && currentGlobalCase) setScreen('caseView');
      return;
    }

    if (screen === 'caseView') {
      if (key.escape) {
        reloadGlobalCases();
        setScreen('cases');
        return;
      }
      if (input === 'q') exit();
      return;
    }

    if (screen === 'runCases') {
      if (input === 'o') {
        openProjects('runCases');
        return;
      }
      if (key.escape) {
        setScreen('runs');
        setRun(null);
        reloadRuns();
        return;
      }
      if (input === 'q') {
        exit();
        return;
      }
      if (input === '/') {
        setSearchMode(true);
        return;
      }
      if (input === ' ') {
        if (currentRunPrecondition) toggleRunPrecondition();
        return;
      }
      // On a run precondition, case keys (p/f/u/enter) do not act.
      if (currentRunPrecondition) return;
      if (input === 'p') {
        applyMark('case', 'passed');
        return;
      }
      if (input === 'f') {
        setPendingMark({ scope: 'case', status: 'failed', returnTo: 'runCases' });
        setNoteText('');
        setScreen('note');
        return;
      }
      if (input === 'u') {
        applyMark('case', 'pending');
        return;
      }
      if (input === 's') {
        applyMark('case', 'skipped');
        return;
      }
      if (input === 'b' && currentCase) {
        setPendingMark({ scope: 'case', status: 'blocked', returnTo: 'runCases' });
        setNoteText('');
        setScreen('note');
        return;
      }
      if ((input === 'n' || input === 'a') && currentCase) {
        setPendingComment({ kind: input === 'a' ? 'question' : 'comment', returnTo: 'runCases' });
        setNoteText('');
        setScreen('note');
        return;
      }
      if (input === 'h') {
        copyHandoff();
        return;
      }
      if (key.return && currentCase) {
        setSelectedStepIdx(0);
        setSelectedCasePreIdx(
          run ? firstUncheckedPrecondition(currentCase.preconditions, run.executions[currentCase.caseId]?.preconditions) : null,
        );
        setScreen('detail');
      }
      return;
    }

    if (screen === 'detail') {
      if (key.escape) {
        setScreen('runCases');
        return;
      }
      if (input === 'q') {
        exit();
        return;
      }
      if (input === ' ') {
        if (currentCasePrecondition) toggleCasePrecondition();
        return;
      }
      // On a case precondition, step keys (p/f/b/s/r/...) do not act.
      if (currentCasePrecondition) return;
      if (!currentCase || !currentStep) return;
      if (input === 'p') applyMark('step', 'passed');
      if (input === 's') applyMark('step', 'skipped');
      if (input === 'u') applyMark('step', 'pending');
      if (input === 'U') applyMark('case', 'pending');
      if (input === 'n' || input === 'a') {
        setPendingComment({ kind: input === 'a' ? 'question' : 'comment', returnTo: 'detail', stepId: currentStep.id });
        setNoteText('');
        setScreen('note');
      }
      if (input === 'h') copyHandoff();
      if (input === 'f' || input === 'b') {
        setPendingMark({ scope: 'step', status: input === 'f' ? 'failed' : 'blocked', returnTo: 'detail' });
        setNoteText('');
        setScreen('note');
      }
      if (input === 'P' || input === 'F') {
        setPendingConfirm({ kind: 'mark-case', status: input === 'P' ? 'passed' : 'failed' });
        setScreen('confirm');
      }
      if (input === 'r') {
        if (!currentStep.command) {
          setError(`Step ${currentStep.id} has no command to run - it is a manual step`);
          return;
        }
        // AL-14 commands-only gate, pre-checked so the confirm screen never
        // promises a run the core would refuse (the core gate still governs).
        const blockers = preconditionBlockers(run!, currentCase.caseId);
        if (blockers.length > 0) {
          const list = blockers
            .map((b) => `"${b.item.text}" (${b.scope === 'run' ? 'run-level' : `case ${currentCase.caseId}`})`)
            .join('; ');
          setError(`Cannot run command: unchecked precondition(s): ${list} - move to the item and press Space to check it`);
          return;
        }
        setPendingConfirm({ kind: 'command' });
        setScreen('confirm');
      }
    }
  });

  const padX = compact ? 0 : 1;
  const lineWidth = Math.max(20, compact ? termCols - 4 : termCols - 8);
  // Lines available for step blocks in detail/case views: the fixed chrome
  // (top bar, footer, borders, headings, the "...more" line, a possible error
  // line) leaves the rest of the terminal height for steps.
  const stepLineBudget = Math.max(3, termRows - 10);
  // AL-21 two-pane preview: on wide, non-compact terminals the list screens
  // (runs, cases, run cases) carry a right-hand preview pane that follows the
  // cursor; narrow and compact layouts keep the single-pane screens. List
  // renders size their lines to listWidth (lineWidth when single-pane) so
  // nothing wraps inside the narrower pane.
  const twoPane = !compact && termCols >= 120;
  const previewWidth = twoPane ? Math.max(36, Math.min(56, Math.floor((termCols - 8) * 0.4))) : 0;
  const listWidth = twoPane ? Math.max(24, termCols - 8 - previewWidth - 3) : lineWidth;
  const previewTextWidth = Math.max(20, previewWidth - 4);

  function renderTopBar() {
    // Tabs take 27 columns; "CaseManager - " plus the theme label the rest.
    const projectBudget = Math.max(6, termCols - 2 * padX - 27 - 14 - (3 + themeName.length));
    const shownProject = truncate(projectName, projectBudget);
    return (
      <Box flexDirection="row" justifyContent="space-between" paddingX={padX}>
        <Box flexDirection="row">
          <Text bold color={theme.heading}>CaseManager</Text>
          <Text color={theme.muted}> - {shownProject}</Text>
          <Text color={theme.muted}> · {themeName}</Text>
          {updateNoticeVersion ? <Text color={theme.warning}> - update v{updateNoticeVersion} available</Text> : null}
        </Box>
        <Box flexDirection="row">
          {screen === 'projects' || screen === 'addProject' ? (
            <>
              <Text color={theme.muted}>Test Runs</Text>
              <Text>  </Text>
              <Text color={theme.muted}>Test Cases</Text>
            </>
          ) : (
            <>
              {onCasesTab ? <Text color={theme.muted}>Test Runs</Text> : <Text bold inverse color={theme.selection}>[Test Runs]</Text>}
              <Text>  </Text>
              {onCasesTab ? <Text bold inverse color={theme.selection}>[Test Cases]</Text> : <Text color={theme.muted}>Test Cases</Text>}
            </>
          )}
        </Box>
      </Box>
    );
  }

  function hintsForScreen(): string {
    switch (screen) {
      case 'runs':
        return 'up/down - enter - n new - d duplicate - o projects - Tab Cases - t theme - ? - q';
      case 'cases':
        return 'up/down - enter view - / filter - o projects - Tab Test Runs - t theme - ? help - q quit';
      case 'projects':
        return 'up/down - enter switch - a add path - esc back - q quit';
      case 'addProject':
        return 'type path - enter open - esc cancel';
      case 'caseView':
        return 'esc back - w wrap - t theme - Tab Test Runs - ? help - q quit';
      case 'runCases':
        return 'space setup - enter open - p/f/b/s mark - n comment - a ask - h agent - u reset - esc/q';
      case 'detail':
        return 'space pre - p/f/b/s - u/U reset - n/a step note - h agent - r run - esc - q';
      case 'confirm':
        return 'y confirm - n/esc cancel';
      case 'output':
        return 'esc/enter back to case';
      case 'note':
        return 'enter save note - esc cancel';
    }
  }

  function renderFooter() {
    // AL-31: while batches wait, the counter takes the hints row; while
    // manually paused it shows how to resume. On compact terminals the
    // toast takes this same row (rendered in the compact branch) instead
    // of stealing a screen row.
    const footerLeft =
      pendingChanges > 0 ? `changes waiting: ${pendingChanges}` : followPaused ? 'follow paused - l resumes' : hintsForScreen();
    if (compact) {
      // Small terminal: the hints get the whole row (the project path in the
      // top bar and headings already says where we are).
      return (
        <Box flexDirection="row" paddingX={padX}>
          {toast ? (
            <Text color={theme.warning} bold>
              {truncate(toast, Math.max(10, termCols - 2 * padX))}
            </Text>
          ) : (
            <Text color={theme.muted}>{truncate(footerLeft, Math.max(10, termCols - 2 * padX))}</Text>
          )}
        </Box>
      );
    }
    if (!manager) {
      return (
        <Box flexDirection="row" paddingX={padX}>
          <Text color={theme.muted}>{truncate(footerLeft, Math.max(10, termCols - 2 * padX))}</Text>
        </Box>
      );
    }
    const projectPathText = truncate(manager?.projectRoot ?? '', 34);
    const rightWidth = projectName.length + 1 + projectPathText.length;
    const hints = truncate(footerLeft, Math.max(20, termCols - rightWidth - 6));
    return (
      <Box flexDirection="row" justifyContent="space-between" paddingX={padX}>
        <Text color={theme.muted}>{hints}</Text>
        <Text>
          <Text bold color={theme.heading}>{projectName}</Text>
          <Text color={theme.muted}>{` ${projectPathText}`}</Text>
        </Text>
      </Box>
    );
  }

  function renderHelp() {
    const compactLabel = compactMode === 'auto' ? `auto (${compact ? 'on' : 'off'})` : compactMode ? 'on' : 'off';
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>Help</Text>
        <Text color={theme.foreground}>Tab - switch between Test Runs and Test Cases (on list screens)</Text>
        <Text color={theme.foreground}>o - switch project (picker of every remembered project; a adds a project by path, enter switches in place)</Text>
        <Text color={theme.foreground}>up/down move - enter open/confirm - esc back/cancel - q quit - ? close help</Text>
        <Text color={theme.foreground}>Test Runs: n new run (from all cases), d duplicate highlighted run, / filter cases inside a run</Text>
        <Text color={theme.foreground}>Inside a run: p pass / f fail / b block (note) / s skip / u reset case from the list; n comment, a ask, h copy the agent prompt</Text>
        <Text color={theme.foreground}>Preconditions: run setup + case items sit above the lists - up/down crosses to them, Space checks/unchecks the item under the cursor (who/when recorded). Step commands (r) refuse until all are checked; manual marks do not</Text>
        <Text color={theme.foreground}>Test Cases: / filter cases, enter views a case definition (read-only)</Text>
        <Text color={theme.foreground}>Case detail: p/f/b/s mark step (advances) - u reset step - P/F whole case - U reset case - r run command</Text>
        <Text color={theme.foreground}>Display: t cycles 9 themes (dark, light, high-contrast, colourblind-safe, solarized-dark, solarized-light, nord, dracula, catppuccin) and saves the pick - c compact - w wrap (session only)</Text>
        <Text color={theme.foreground}>Live follow: l pauses/resumes reloading changes made elsewhere - while paused (and on note/confirm/output screens) changes wait as changes waiting: N and apply on resume, with a toast naming the first change</Text>
        <Text color={theme.muted}>{truncate(`Now: theme=${themeName} (saved to config) · compact=${compactLabel} · wrap=${wrapOn ? 'on' : 'off'} (c/w session only; defaults: config tuiTheme/tuiCompact/tuiWrap, env ${TUI_THEME_ENV})`, lineWidth)}</Text>
        <Text color={theme.foreground}>All changes are written immediately to .casemanager JSON files.</Text>
      </Box>
    );
  }

  function renderMarkupInline(spans: MarkupSpan[], base: { color?: string; bold?: boolean } = {}): React.ReactNode {
    return spans.map((sp, i) => {
      const mark = sp.mark ? markStyle(theme, sp.mark) : null;
      let color = base.color;
      if (mark) color = mark.foreground;
      else if (sp.code) color = theme.command;
      else if (sp.url) color = theme.heading;
      const text = sp.url ? `\x1b]8;;${sp.url}\x07${sp.text}\x1b]8;;\x07` : sp.text;
      return (
        <Text
          key={i}
          color={color}
          backgroundColor={mark?.background}
          bold={!!(base.bold || sp.bold)}
          italic={sp.italic}
          underline={!!sp.url}
        >
          {text}
        </Text>
      );
    });
  }

  function renderField(
    prefix: string,
    body: string,
    color: string | undefined,
    wrapWidth: number,
    nonWrapMax: number,
    key: string,
    markup = true,
  ): React.ReactNode {
    if (!wrapOn) {
      return (
        <Text key={key} color={color}>
          {prefix}
          {markup ? renderMarkupInline(truncateMarkup(body, Math.max(10, nonWrapMax))) : truncate(body, Math.max(10, nonWrapMax))}
        </Text>
      );
    }
    const indent = ' '.repeat(prefix.length);
    if (!markup) {
      return wrapText(body, Math.max(10, wrapWidth)).map((line, i) => (
        <Text key={`${key}-${i}`} color={color}>
          {i === 0 ? prefix : indent}
          {line}
        </Text>
      ));
    }
    return wrapMarkup(body, Math.max(10, wrapWidth)).map((spans, i) => (
      <Text key={`${key}-${i}`} color={color}>
        {i === 0 ? prefix : indent}
        {renderMarkupInline(spans)}
      </Text>
    ));
  }

  /** One precondition line (AL-14): [x]/[ ] shape plus id and text carry the state, colour only reinforces. */
  function renderPreconditionLine(checked: boolean, id: string, text: string, selected: boolean, suffix = '', width = lineWidth): React.ReactNode {
    return (
      <Text bold={selected} color={selected ? theme.selection : checked ? theme.status.passed : theme.foreground}>
        {selected ? '> ' : '  '}
        {checked ? '[x]' : '[ ]'} {id}{' '}
        {renderMarkupInline(truncateMarkup(text, Math.max(10, width - 14 - suffix.length)))}
        {suffix}
      </Text>
    );
  }

  /**
   * Step progress (AL-24) sized to the space left on its line: the bar takes
   * 4-20 cells, and compact layout drops the bar but keeps the fraction.
   * `reserved` is everything else on the line besides the fraction itself.
   */
  function stepProgressText(summary: RunSummary, reserved: number, width = lineWidth): string {
    const fraction = formatStepProgress(summary.terminalSteps, summary.totalSteps, 0);
    if (compact) return fraction;
    const barCells = Math.max(4, Math.min(20, width - reserved - fraction.length - 1));
    return formatStepProgress(summary.terminalSteps, summary.totalSteps, barCells);
  }

  /**
   * AL-21: list on the left, bordered preview pane on the right.
   * Single-pane (or an empty list with nothing to preview) returns the
   * list unchanged.
   */
  function twoPaneLayout(listNode: React.ReactNode, previewNode: React.ReactNode) {
    if (!twoPane || previewNode === null) return listNode;
    return (
      <Box flexDirection="row">
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {listNode}
        </Box>
        <Box flexDirection="column" width={previewWidth} flexShrink={0} borderStyle="single" borderLeft borderColor={theme.border} paddingLeft={1}>
          {previewNode}
        </Box>
      </Box>
    );
  }

  function loadRunById(runId: string): TestRun | null {
    if (!manager) return null;
    try {
      return manager.getRun(runId);
    } catch {
      return null;
    }
  }

  /** AL-21 runs preview: counts, base commit and first pending case of the highlighted run. */
  function renderRunPreview(summary: RunSummary) {
    const w = previewTextWidth;
    const fullRun = run?.id === summary.runId ? run : loadRunById(summary.runId);
    const c = summary.counts;
    const firstPending = fullRun
      ? fullRun.cases.find((snap) => deriveCaseStatus(snap.steps, fullRun.executions[snap.caseId]) === 'pending')
      : undefined;
    const firstPendingText = !fullRun
      ? c.pending === 0
        ? 'none'
        : 'unavailable'
      : firstPending
        ? `${firstPending.caseId} - ${markupPlainText(firstPending.titleSnapshot)}`
        : 'none';
    const pendingPrefix = firstPending ? `${firstPending.caseId} - ` : '';
    const fraction = formatStepProgress(summary.terminalSteps, summary.totalSteps, 0);
    const barCells = Math.max(4, Math.min(20, w - 'Steps: '.length - fraction.length - 1));
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>Preview</Text>
        <Text bold color={theme.foreground}>{truncate(summary.title, w)}</Text>
        <Text color={theme.foreground}>
          <RunStatusTag status={summary.status} theme={theme} /> {truncate(summary.runId, Math.max(10, w - 20))}
        </Text>
        <Text color={theme.muted}>{truncate(`Passed: ${c.passed} · Failed: ${c.failed} · Blocked: ${c.blocked}`, w)}</Text>
        <Text color={theme.muted}>{truncate(`Skipped: ${c.skipped} · Pending: ${c.pending} (of ${summary.totalCases})`, w)}</Text>
        {summary.status === 'completed' ? null : (
          <Text color={theme.muted}>Steps: {formatStepProgress(summary.terminalSteps, summary.totalSteps, barCells)}</Text>
        )}
        {fullRun?.timing ? <Text color={theme.muted}>Time: {timingSummary(fullRun.timing)}</Text> : null}
        <Text color={theme.muted}>Base commit:</Text>
        <Text color={theme.foreground}>{truncate(fullRun ? (fullRun.baseCommit ?? 'none recorded') : 'unavailable', w)}</Text>
        <Text color={theme.muted}>First pending:</Text>
        {firstPending ? (
          <Text color={theme.foreground}>
            {pendingPrefix}
            {renderMarkupInline(truncateMarkup(firstPending.titleSnapshot, Math.max(3, w - pendingPrefix.length)), { color: theme.foreground })}
          </Text>
        ) : (
          <Text color={theme.foreground}>{truncate(firstPendingText, w)}</Text>
        )}
      </Box>
    );
  }

  function renderRuns() {
    const [start, end] = windowRange(runIdx, runsList.length, listPageSize - gap);
    const headingText = `Test Runs (newest first)${compact ? '' : ` - ${projectName}`}`;
    const listNode = (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>
          {twoPane ? truncate(headingText, listWidth) : headingText}
        </Text>
        <Box flexDirection="column" marginTop={gap}>
        {runsList.length === 0 ? (
          <Text color={theme.muted}>No runs yet. Press n to create a run from all cases, or run: casemanager run create</Text>
        ) : (
          runsList.slice(start, end).map((s, i) => {
            const idx = start + i;
            const c = s.counts;
            const prefix = `${s.runId} `;
            const statusText = `${RUN_STATUS_SHAPES[s.status]} [${s.status}]`;
            const countsSuffix = ` (${c.passed}/${s.totalCases} passed, ${c.failed} failed, ${c.pending} pending)`;
            // Size the line as a whole (AL-24): reserve the title (up to 32
            // cells) first, let the bar take what is left (4-20 cells, none
            // in compact), then shrink the bar cell by cell - down to the
            // fraction alone - if the title would be squeezed below a
            // readable stub or the line would wrap. The usable width is the
            // box inner width (listWidth already leaves the frame/padding -
            // and the AL-21 preview pane - out, plus the 4 cells of slack the
            // old -5 budget kept). The title truncates to its budget -
            // truncate()'s 10-cell floor would overflow here.
            const fraction = formatStepProgress(s.terminalSteps, s.totalSteps, 0);
            const fixed = 2 + prefix.length + statusText.length + 1;
            const usable = listWidth + 4;
            // Completed runs carry no step progress (AL-24).
            const showProgress = s.status !== 'completed';
            let suffix = '';
            let titleText = '';
            if (twoPane) {
              // AL-21: the preview pane carries the highlighted run's counts
              // and step progress, so pane list lines keep only a short
              // counts suffix (dropped entirely when even that would squeeze
              // the title out) - the full suffix above cannot fit id +
              // status + title in a pane this narrow and would wrap.
              let paneSuffix = ` (${c.passed}/${s.totalCases} passed${c.failed ? `, ${c.failed} failed` : ''}, ${c.pending} pending)`;
              if (usable - fixed - paneSuffix.length < 10) paneSuffix = '';
              suffix = paneSuffix;
              const shown = Math.max(3, usable - fixed - suffix.length);
              titleText = s.title.length <= shown ? s.title : `${s.title.slice(0, Math.max(0, shown - 3))}...`;
            } else {
              let barCells = compact || !showProgress
                ? 0
                : Math.max(4, Math.min(20, usable - fixed - Math.min(s.title.length, 32) - countsSuffix.length - 2 - fraction.length - 1));
              for (;;) {
                suffix = showProgress ? `${countsSuffix}  ${formatStepProgress(s.terminalSteps, s.totalSteps, barCells)}` : countsSuffix;
                const titleBudget = usable - fixed - suffix.length;
                const shown = Math.max(3, titleBudget);
                titleText = s.title.length <= shown ? s.title : `${s.title.slice(0, Math.max(0, shown - 3))}...`;
                if (barCells === 0 || titleBudget >= 6) break;
                barCells -= 1;
              }
            }
            return (
              <Text key={s.runId} bold={idx === runIdx} color={idx === runIdx ? theme.selection : theme.foreground}>
                {idx === runIdx ? '> ' : '  '}
                {prefix}
                <RunStatusTag status={s.status} theme={theme} />
                {' '}
                {titleText}
                {suffix}
              </Text>
            );
          })
        )}
        </Box>
      </Box>
    );
    const highlighted = runsList[runIdx];
    return twoPaneLayout(listNode, highlighted ? renderRunPreview(highlighted) : null);
  }

  function renderGlobalCases() {
    const width = listWidth;
    const [start, end] = windowRange(globalCaseIdx, filteredGlobalCases.length, listPageSize - gap);
    const headingText = `Test Cases (${globalCases.length})${compact ? '' : ` - ${projectName}`}`;
    const listNode = (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>
          {twoPane ? truncate(headingText, listWidth) : headingText}
        </Text>
        {searchMode || searchText ? <Text color={theme.muted}>{searchMode ? `Filter: ${searchText}_ (enter/esc done)` : `Filter: ${searchText}`}</Text> : null}
        <Box flexDirection="column" marginTop={gap}>
        {filteredGlobalCases.length === 0 ? (
          <Text color={theme.muted}>{globalCases.length === 0 ? 'No cases yet. Create one with: casemanager case create --file <case.json>' : 'No cases match the filter.'}</Text>
        ) : (
          filteredGlobalCases.slice(start, end).map((c, i) => {
            const idx = start + i;
            const before = `${c.id} [${c.suite}]${c.tags.length ? ` (${c.tags.join(', ')})` : ''} `;
            const after = ` - ${c.steps.length} step(s)`;
            const budget = Math.max(10, width - 4);
            const titleBudget = budget - before.length - after.length;
            const activeColor = idx === globalCaseIdx ? theme.selection : theme.foreground;
            return (
              <Text key={c.id} bold={idx === globalCaseIdx} color={activeColor}>
                {idx === globalCaseIdx ? '> ' : '  '}
                {titleBudget >= 4 ? (
                  <>
                    {before}
                    {renderMarkupInline(truncateMarkup(c.title, titleBudget), { color: activeColor, bold: idx === globalCaseIdx })}
                    {after}
                  </>
                ) : (
                  truncate(`${before}${markupPlainText(c.title)}${after}`, budget)
                )}
              </Text>
            );
          })
        )}
        </Box>
      </Box>
    );
    return twoPaneLayout(listNode, renderCasePreview());
  }

  function renderCaseView() {
    if (!currentGlobalCase) return <Text color={theme.foreground}>No case selected.</Text>;
    return renderCaseViewBody(currentGlobalCase, lineWidth, false);
  }

  function renderCasePreview() {
    if (!currentGlobalCase) return null;
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>Preview</Text>
        {renderCaseViewBody(currentGlobalCase, previewTextWidth, true)}
      </Box>
    );
  }

  /**
   * Case definition body shared by the full case view and the AL-21 preview
   * pane. The preview fits steps to the terminal height and drops the
   * project line and the read-only footer.
   */
  function renderCaseViewBody(c: TestCase, width: number, preview: boolean) {
    const preItems = c.preconditions ?? [];
    // Precondition heading + items, plus the Steps heading when the block is shown.
    const preLines = preItems.length ? preItems.length + 2 : 0;
    const stepLines = (step: TestCase['steps'][number]): number => {
      if (!wrapOn) return gap + 1 + (step.expected ? 1 : 0) + (step.command ? 1 : 0);
      return (
        gap +
        wrapMarkup(step.action, Math.max(10, width - 4 - step.id.length)).length +
        (step.expected ? wrapMarkup(step.expected, Math.max(10, width - 16)).length : 0) +
        (step.command ? wrapText(step.command, Math.max(10, width - 16)).length : 0)
      );
    };
    // Headings + preconditions + the trailing notes take the rest of the budget.
    const [start, end] =
      preview || wrapOn
        ? fitRangeFromStart(c.steps.length, Math.max(1, stepLineBudget - 4 - preLines - 2 * gap), (i) => stepLines(c.steps[i]!))
        : windowRange(0, c.steps.length, Math.max(1, Math.floor((listPageSize - 3 * gap) / (1 + gap))));
    const field = (prefix: string, body: string, color: string | undefined, wrapWidth: number, nonWrapMax: number, key: string, markup = true) =>
      renderField(prefix, body, color, wrapWidth, nonWrapMax, key, markup);
    const headingPrefix = `${c.id} - `;
    const headingTitleBudget = Math.max(4, width - 4 - headingPrefix.length);
    const headingTitle = truncateMarkup(c.title, headingTitleBudget);
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>
          {headingPrefix}
          {renderMarkupInline(headingTitle, { color: theme.heading, bold: true })}
        </Text>
        <Text color={theme.muted}>
          Suite: {c.suite}
          {c.tags.length ? `  Tags: ${c.tags.join(', ')}` : ''}
        </Text>
        {compact || preview ? null : (
          <Text color={theme.muted}>Project: {projectName} ({truncate(manager?.projectRoot ?? '', Math.max(12, width - 12))})</Text>
        )}
        {preItems.length ? (
          <Box flexDirection="column" marginTop={gap}>
            <Text bold color={theme.heading}>Preconditions:</Text>
            {preItems.map((p) => field(`  - ${p.id}: `, p.text, theme.foreground, width - 16, width - 16, `pre-${p.id}`))}
          </Box>
        ) : null}
        <Box flexDirection="column" marginTop={gap}>
          {preItems.length ? <Text bold color={theme.heading}>Steps:</Text> : null}
          {c.steps.slice(start, end).map((step, i) => (
            <Box key={step.id} flexDirection="column" marginTop={i > 0 ? gap : 0}>
              {field(`  ${step.id}: `, step.action, theme.foreground, width - 4 - step.id.length, width - 12, 'action')}
              {step.expected ? field('      expected: ', step.expected, theme.muted, width - 16, width - 16, 'expected') : null}
              {step.command ? field('      command: ', step.command, theme.command, width - 16, width - 16, 'command', false) : null}
            </Box>
          ))}
          {end < c.steps.length ? <Text color={theme.muted}>... and {c.steps.length - end} more step(s) in the case file</Text> : null}
        </Box>
        {preview ? null : (
          <Box marginTop={gap}>
            <Text color={theme.muted}>Read-only view. To execute this case, open a run from Test Runs.</Text>
          </Box>
        )}
      </Box>
    );
  }

  function renderRunCases() {
    if (!run) return <Text color={theme.foreground}>Loading run...</Text>;
    const width = listWidth;
    const [start, end] = windowRange(caseIdx, filteredCases.length, listPageSize - gap * (run.preconditions?.length ? 2 : 1));
    const summary = summarizeRun(run);
    const c = summary.counts;
    const countsText = ` - ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending (of ${summary.totalCases})`;
    const countsBudget = Math.max(10, width - (4 + run.status.length));
    // Compact keeps the fraction on the counts line (truncating the counts,
    // never the fraction); wider layouts get their own Steps line below.
    const countsLine =
      compact && run.status !== 'completed'
        ? `${truncate(countsText, Math.max(4, countsBudget - formatStepProgress(summary.terminalSteps, summary.totalSteps, 0).length - 3))} - ${formatStepProgress(summary.terminalSteps, summary.totalSteps, 0)}`
        : truncate(countsText, countsBudget);
    const listNode = (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>
          Run {run.id} - {truncate(run.title, Math.max(10, width - 44))}
        </Text>
        <Text color={theme.muted}>
          <RunStatusTag status={run.status} theme={theme} />
          {countsLine}
        </Text>
        {compact || run.status === 'completed' ? null : (
          <Text color={theme.muted}>Steps: {stepProgressText(summary, 'Steps: '.length, width)}</Text>
        )}
        {run.timing ? <Text color={theme.muted}>Time: {timingSummary(run.timing)}</Text> : null}
        {compact ? null : (
          <Text color={theme.muted}>Project: {projectName} ({truncate(manager?.projectRoot ?? '', Math.max(10, width - 12 - projectName.length))})</Text>
        )}
        {searchMode || searchText ? <Text color={theme.muted}>{searchMode ? `Filter: ${searchText}_ (enter/esc done)` : `Filter: ${searchText}`}</Text> : null}
        {run.preconditions?.length ? (
          <Box flexDirection="column" marginTop={gap}>
            <Text bold color={theme.heading}>Run setup preconditions:</Text>
            {run.preconditions.map((p, i) => {
              const check = run.preconditionChecks?.[p.id];
              return (
                <React.Fragment key={p.id}>
                  {renderPreconditionLine(!!check, p.id, p.text, i === runPreIdx, check?.checkedBy ? ` (${check.checkedBy})` : '', width)}
                </React.Fragment>
              );
            })}
          </Box>
        ) : null}
        <Box flexDirection="column" marginTop={gap}>
        {run.preconditions?.length ? <Text bold color={theme.heading}>Cases:</Text> : null}
        {filteredCases.length === 0 ? (
          <Text color={theme.muted}>No cases match.</Text>
        ) : (
          filteredCases.slice(start, end).map((snap, i) => {
            const idx = start + i;
            const derived = deriveCaseStatus(snap.steps, run.executions[snap.caseId]);
            const selected = idx === caseIdx && runPreIdx === null;
            const caseTime = timingSummary(run.executions[snap.caseId]?.timing);
            const caseBefore = `${snap.caseId} - `;
            const caseAfter = caseTime ? ` - time ${caseTime}` : '';
            const budget = Math.max(10, width - 12);
            const titleBudget = budget - caseBefore.length - caseAfter.length;
            const activeColor = selected ? theme.selection : theme.foreground;
            return (
              <Text key={snap.caseId} bold={selected} color={activeColor}>
                {selected ? '> ' : '  '}
                <StatusTag status={derived} theme={theme} />{' '}
                {titleBudget >= 4 ? (
                  <>
                    {caseBefore}
                    {renderMarkupInline(truncateMarkup(snap.titleSnapshot, titleBudget), { color: activeColor, bold: selected })}
                    {caseAfter}
                  </>
                ) : (
                  truncate(`${caseBefore}${markupPlainText(snap.titleSnapshot)}${caseAfter}`, budget)
                )}
              </Text>
            );
          })
        )}
        </Box>
      </Box>
    );
    return twoPaneLayout(listNode, renderRunCasePreview());
  }

  function renderDetail() {
    if (!run || !currentCase) return <Text color={theme.foreground}>No case selected.</Text>;
    return renderRunCaseBody(currentCase, run.executions[currentCase.caseId], lineWidth, {
      selectedStep: stepIdx,
      selectedPre: casePreIdx,
      showProject: !compact,
    });
  }

  function renderRunCasePreview() {
    if (!run || !currentCase) return null;
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>Preview</Text>
        {renderRunCaseBody(currentCase, run.executions[currentCase.caseId], previewTextWidth, {
          selectedStep: -1,
          selectedPre: null,
          showProject: false,
        })}
      </Box>
    );
  }

  /**
   * Run-case detail body shared by the detail screen and the AL-21 preview
   * pane. The pane has no cursor of its own: selectedStep -1 anchors the
   * fit at the first step and nothing renders selected.
   */
  function renderRunCaseBody(
    currentCase: RunCaseSnapshot,
    execution: CaseExecution | undefined,
    width: number,
    opts: { selectedStep: number; selectedPre: number | null; showProject: boolean },
  ) {
    const stepIdx = opts.selectedStep;
    const casePreIdx = opts.selectedPre;
    const derived = deriveCaseStatus(currentCase.steps, execution);
    const stepLines = (step: TestCase['steps'][number]): number => {
      const stepExec = execution?.steps[step.id];
      if (!wrapOn) {
        return 1 + (step.expected ? 1 : 0) + (step.command ? 1 : 0) + (stepExec?.note ? 1 : 0) + (stepExec?.timing ? 1 : 0) + (stepExec?.commandRun ? 1 : 0);
      }
      return (
        wrapMarkup(step.action, Math.max(10, width - 18)).length +
        (step.expected ? wrapMarkup(step.expected, Math.max(10, width - 18)).length : 0) +
        (step.command ? wrapText(step.command, Math.max(10, width - 18)).length : 0) +
        (stepExec?.note ? wrapMarkup(stepExec.note, Math.max(10, width - 18)).length : 0) +
        (stepExec?.timing ? 1 : 0) +
        (stepExec?.commandRun ? 1 : 0)
      );
    };
    // Fit whole step blocks into the terminal height (selected step first),
    // instead of rendering a full page of steps and letting Ink clip the rest.
    // The precondition block above the steps spends from the same budget.
    const casePreItems = currentCase.preconditions ?? [];
    // Precondition heading + items, plus the Steps heading when the block is shown.
    // A shown block also costs its gap row above the steps.
    const casePreLines = casePreItems.length ? casePreItems.length + 2 + gap : 0;
    // Comments on this case, newest thread first (three at most per place), each followed by its replies:
    // a step's threads sit under that step, the rest under the steps. They spend from the same budget.
    type CommentLine = { key: string; prefix: string; body: string; color: string | undefined; bold?: boolean; inverse?: boolean };
    const allComments = run?.comments ?? [];
    const spinner = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[tick % 10]!;
    const threadLines = (threads: typeof allComments, indent: string): CommentLine[] => {
      const lines: CommentLine[] = [];
      for (const cm of threads) {
        const replies = allComments.filter((x) => x.replyTo === cm.id);
        const waiting = !cm.resolved && replies.length === 0;
        lines.push({
          key: cm.id,
          prefix: `${indent}${cm.resolved ? '[done]' : waiting ? spinner : '[open]'} ${cm.kind} ${cm.id} ${cm.author || '-'}: `,
          body: cm.text,
          color: cm.resolved ? theme.muted : theme.warning,
        });
        for (const r of replies) {
          // A fresh reply blinks (1.5s), holds green (1s), then settles to the normal colour (1s).
          const age = Date.now() - (arrivedAt.current.get(r.id) ?? 0);
          const blinkOn = age < 1500 && Math.floor(age / 250) % 2 === 0;
          lines.push({
            key: r.id,
            prefix: `${indent}    -> ${r.id} ${r.author || '-'}: `,
            body: r.text,
            color: age < 2500 ? theme.status.passed : theme.foreground,
            bold: age < 2500,
            inverse: blinkOn,
          });
        }
      }
      return lines;
    };
    // Stored oldest first, so reversing gives newest first.
    const caseThreads = allComments.filter((x) => !x.replyTo && x.caseId === currentCase.caseId).reverse();
    const stepIds = new Set(currentCase.steps.map((s) => s.id));
    const stepCommentLines = new Map<string, CommentLine[]>();
    for (const step of currentCase.steps) {
      const lines = threadLines(caseThreads.filter((x) => x.stepId === step.id).slice(0, 3), '      ');
      if (lines.length) stepCommentLines.set(step.id, lines);
    }
    const commentLines = threadLines(caseThreads.filter((x) => !x.stepId || !stepIds.has(x.stepId)).slice(0, 3), '');
    // Gap rows: header to body, and above the case note/comments; each step
    // pays for the gap above it and, with comments, the one above them.
    const [start, end] = fitStepRange(currentCase.steps.length, stepIdx, Math.max(1, stepLineBudget - 4 - casePreLines - commentLines.length - 2 * gap), (i) => {
      const talk = stepCommentLines.get(currentCase.steps[i]!.id)?.length ?? 0;
      return stepLines(currentCase.steps[i]!) + talk + gap + (talk ? gap : 0);
    });
    const renderCommentLine = (l: CommentLine) => (
      <Text key={l.key} color={l.color} bold={l.bold} inverse={l.inverse}>
        {l.prefix}
        {renderMarkupInline(truncateMarkup(l.body, Math.max(3, width - l.prefix.length)), { color: l.color, bold: l.bold })}
      </Text>
    );
    const field = (prefix: string, body: string, color: string | undefined, key: string, markup = true) =>
      renderField(prefix, body, color, Math.max(10, width - prefix.length - 2), Math.max(10, width - prefix.length - 2), key, markup);
    // Manual slice, not truncate(): its 10-cell floor would push the heading
    // past a narrow preview pane when the case id is long.
    const titleBudget = width - (`${STATUS_SHAPES[derived]} [${STATUS_LABELS[derived]}]`.length + 1 + currentCase.caseId.length + 3);
    const shownTitle =
      markupPlainText(currentCase.titleSnapshot).length <= titleBudget
        ? parseMarkup(currentCase.titleSnapshot)
        : truncateMarkup(currentCase.titleSnapshot, Math.max(3, titleBudget));
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>
          <StatusTag status={derived} theme={theme} /> {currentCase.caseId} -{' '}
          {renderMarkupInline(shownTitle, { color: theme.heading, bold: true })}
        </Text>
        <Text color={theme.muted}>
          Suite: {currentCase.suite}
          {currentCase.tags.length ? `  Tags: ${currentCase.tags.join(', ')}` : ''}
        </Text>
        {execution?.timing ? <Text color={theme.muted}>Time: {timingSummary(execution.timing)}</Text> : null}
        {opts.showProject ? (
          <Text color={theme.muted}>Project: {projectName} ({truncate(manager?.projectRoot ?? '', Math.max(12, width - 12))})</Text>
        ) : null}
        {casePreItems.length ? (
          <Box flexDirection="column" marginTop={gap}>
            <Text bold color={theme.heading}>Preconditions:</Text>
            {casePreItems.map((p, i) => {
              const check = execution?.preconditions?.[p.id];
              return (
                <React.Fragment key={p.id}>
                  {renderPreconditionLine(!!check, p.id, p.text, i === casePreIdx, check?.checkedBy ? ` (${check.checkedBy})` : '', width)}
                </React.Fragment>
              );
            })}
          </Box>
        ) : null}
        <Box flexDirection="column" marginTop={gap}>
        {casePreItems.length ? <Text bold color={theme.heading}>Steps:</Text> : null}
        {currentCase.steps.slice(start, end).map((step, i) => {
          const idx = start + i;
          const stepExec = execution?.steps[step.id];
          const status = stepExec?.status ?? 'pending';
          const selected = idx === stepIdx && casePreIdx === null;
          const actionPrefix = `${step.id}: `;
          const actionColor = selected ? theme.selection : theme.foreground;
          const actionLines = wrapOn
            ? wrapMarkup(step.action, Math.max(10, width - 18))
            : [truncateMarkup(step.action, Math.max(10, width - 18))];
          return (
            <Box key={step.id} flexDirection="column" marginTop={i > 0 ? gap : 0}>
              <Text bold={selected} color={actionColor}>
                {selected ? '> ' : '  '}
                <StatusTag status={status} theme={theme} /> {actionPrefix}
                {renderMarkupInline(actionLines[0] ?? [], { bold: selected, color: actionColor })}
              </Text>
              {actionLines.slice(1).map((line, li) => (
                <Text key={`action-cont-${li}`} bold={selected} color={actionColor}>
                  {' '.repeat(11 + actionPrefix.length)}
                  {renderMarkupInline(line, { bold: selected, color: actionColor })}
                </Text>
              ))}
              {step.expected ? field('      expected: ', step.expected, theme.muted, 'expected') : null}
              {step.command ? field('      command: ', step.command, theme.command, 'command', false) : null}
              {stepExec?.note ? field('      note: ', stepExec.note, theme.muted, 'note') : null}
              {stepExec?.timing ? <Text color={theme.muted}>{'      '}time: {timingSummary(stepExec.timing)}</Text> : null}
              {stepExec?.commandRun ? (
                <Text color={theme.muted}>
                  {'      '}
                  last run: exit={stepExec.commandRun.exitCode ?? 'null'} {stepExec.commandRun.durationMs}ms{stepExec.commandRun.timedOut ? ' TIMED OUT' : ''}
                </Text>
              ) : null}
              {stepCommentLines.has(step.id) ? (
                <Box flexDirection="column" marginTop={gap}>
                  {stepCommentLines.get(step.id)!.map(renderCommentLine)}
                </Box>
              ) : null}
            </Box>
          );
        })}
        {start > 0 || end < currentCase.steps.length ? (
          <Text color={theme.muted}>
            ... steps {start + 1}-{end} of {currentCase.steps.length} shown
          </Text>
        ) : null}
        </Box>
        {execution?.note || commentLines.length ? (
        <Box flexDirection="column" marginTop={gap}>
        {execution?.note ? (
          wrapOn ? (
            wrapMarkup(execution.note, Math.max(10, width - 12)).map((spans, i) => (
              <Text key={`case-note-${i}`} color={theme.foreground}>
                {i === 0 ? 'Case note: ' : '           '}
                {renderMarkupInline(spans, { color: theme.foreground })}
              </Text>
            ))
          ) : (
            <Text color={theme.foreground}>
              Case note: {renderMarkupInline(truncateMarkup(execution.note, width - 12), { color: theme.foreground })}
            </Text>
          )
        ) : null}
        {commentLines.map(renderCommentLine)}
        </Box>
        ) : null}
      </Box>
    );
  }

  function renderConfirm() {
    if (pendingConfirm?.kind === 'command' && currentStep?.command) {
      return (
        <Box flexDirection="column">
          <Text bold color={theme.heading}>Run this command?</Text>
          <Text color={theme.command}>{truncate(currentStep.command, lineWidth)}</Text>
          <Text color={theme.muted}>Working directory: {truncate(manager?.projectRoot ?? '', lineWidth - 20)}</Text>
        </Box>
      );
    }
    if (pendingConfirm?.kind === 'mark-case') {
      return (
        <Box flexDirection="column">
          <Text bold color={theme.heading}>Mark the whole case as {pendingConfirm.status}?</Text>
          <Text color={theme.muted}>This applies the status to every step of {currentCase?.caseId}.</Text>
        </Box>
      );
    }
    return <Text color={theme.foreground}>Nothing to confirm.</Text>;
  }

  function renderOutput() {
    if (running) return <Text color={theme.foreground}>Running command...</Text>;
    if (!lastCommandRun) return <Text color={theme.muted}>No command run yet.</Text>;
    const lines = lastCommandRun.output ? lastCommandRun.output.split('\n') : [];
    const shown = lines.slice(0, Math.max(5, listPageSize + 2));
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>$ {truncate(lastCommandRun.command, Math.max(10, lineWidth - 4))}</Text>
        <Text color={lastCommandRun.timedOut || lastCommandRun.exitCode !== 0 ? theme.error : theme.status.passed} bold>
          {lastCommandRun.timedOut || lastCommandRun.exitCode !== 0 ? 'x' : '+'} exit={lastCommandRun.exitCode ?? 'null'} duration={lastCommandRun.durationMs}ms{lastCommandRun.timedOut ? ' TIMED OUT' : ''}
          {lastCommandRun.outputTruncated ? ' (output truncated in stored record)' : ''}
        </Text>
        {shown.length === 0 ? (
          <Text color={theme.muted}>(no output)</Text>
        ) : (
          shown.map((line, i) => (
            <Text key={i} color={theme.foreground}>
              {truncate(line, lineWidth) || ' '}
            </Text>
          ))
        )}
        {lines.length > shown.length ? <Text color={theme.muted}>... ({lines.length - shown.length} more lines in the stored record)</Text> : null}
        <Text color={theme.muted}>Marking stays manual (p/f/b/s on the detail screen).</Text>
      </Box>
    );
  }

  function renderNote() {
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>
          {pendingComment
            ? `${pendingComment.kind === 'question' ? 'Question' : 'Comment'} on ${pendingComment.stepId ? `step ${pendingComment.stepId}` : `case ${currentCase?.caseId ?? ''}`}:`
            : `Note for ${pendingMark?.status ?? 'result'} on ${pendingMark?.scope === 'case' ? 'whole case' : `step ${currentStep?.id ?? ''}`}:`}
        </Text>
        <Text color={theme.foreground}>
          {'> '}
          {noteText}
          _
        </Text>
      </Box>
    );
  }

  function renderProjects() {
    const [start, end] = windowRange(projectIdx, projectsList.length, listPageSize);
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>Projects</Text>
        <Text color={theme.muted}>Every project remembered on this machine - enter switches in place, one TUI instance for all of them</Text>
        {projectsList.length === 0 ? (
          <Text color={theme.muted}>No projects remembered yet. Press a to add a project folder.</Text>
        ) : (
          projectsList.slice(start, end).map((p, i) => {
            const idx = start + i;
            const isCurrent = manager !== null && sameProjectPath(p.path, manager.projectRoot);
            const label = `${projectNameOf(p.path)} - ${p.path}${isCurrent ? ' (current)' : ''}${p.lastUsedAt ? ` - last used ${p.lastUsedAt.slice(0, 10)}` : ''}`;
            return (
              <Text key={p.path} bold={idx === projectIdx} color={idx === projectIdx ? theme.selection : theme.foreground}>
                {idx === projectIdx ? '> ' : '  '}
                {truncate(label, Math.max(10, lineWidth - 4))}
              </Text>
            );
          })
        )}
        <Text color={theme.muted}>a add project by path{manager ? ' - esc back' : ''}</Text>
      </Box>
    );
  }

  function renderAddProject() {
    return (
      <Box flexDirection="column">
        <Text bold color={theme.heading}>Add a project</Text>
        <Text color={theme.muted}>Type or paste the project folder (a folder inside the project works too), then Enter:</Text>
        <Text color={theme.foreground}>
          {'> '}
          {addPathText}
          _
        </Text>
        <Text color={theme.muted}>The folder must hold a .casemanager folder - run casemanager init there first if it does not.</Text>
      </Box>
    );
  }

  function renderBody() {
    if (showHelp) return renderHelp();
    switch (screen) {
      case 'runs':
        return renderRuns();
      case 'cases':
        return renderGlobalCases();
      case 'caseView':
        return renderCaseView();
      case 'runCases':
        return renderRunCases();
      case 'detail':
        return renderDetail();
      case 'confirm':
        return renderConfirm();
      case 'output':
        return renderOutput();
      case 'projects':
        return renderProjects();
      case 'addProject':
        return renderAddProject();
      case 'note':
        return renderNote();
    }
  }

  return (
    <Box flexDirection="column" height={termRows} width={termCols} backgroundColor={theme.background}>
      {renderTopBar()}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} borderStyle="single" borderColor={theme.border} paddingX={padX} backgroundColor={theme.background}>
        {renderBody()}
      </Box>
      {error ? (
        <Text color={theme.error} bold>
          x Error: {truncate(error, Math.max(12, termCols - 10))}
        </Text>
      ) : null}
      {toast && !compact ? (
        <Box flexDirection="row" paddingX={padX}>
          <Text color={theme.warning} bold>
            {truncate(toast, Math.max(10, termCols - 2 * padX))}
          </Text>
        </Box>
      ) : null}
      {renderFooter()}
    </Box>
  );
}

export async function startTui(manager: CaseManager | null, opts: { runId?: string } & Record<string, unknown> = {}): Promise<void> {
  const out = (opts.stdout as { write: (chunk: string) => unknown } | undefined) ?? process.stdout;
  const renderOpts: Record<string, unknown> = { patchConsole: false, exitOnCtrlC: false };
  if (opts.stdout) renderOpts.stdout = opts.stdout;
  if (opts.stdin) renderOpts.stdin = opts.stdin;
  // Full-screen app: render inside the terminal alternate screen (like
  // OpenCode) and restore the previous screen content on exit.
  out.write('\x1b[?1049h');
  try {
    const instance = render(
      <App
        manager={manager}
        initialRunId={opts.runId as string | undefined}
        initialTheme={opts.theme as string | undefined}
        registryHome={opts.registryHome as string | undefined}
      />,
      renderOpts as never,
    );
    await instance.waitUntilExit();
  } finally {
    out.write('\x1b[?1049l');
  }
}
