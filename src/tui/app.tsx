import React, { useEffect, useRef, useState } from 'react';
import { Box, Text, render, useApp, useInput, useStdout } from 'ink';
import { watch, type FSWatcher } from 'node:fs';
import { userInfo } from 'node:os';
import { CaseManager, deriveCaseStatus, summarizeRun, type RunSummary } from '../core/manager.js';
import { checkForUpdate } from '../core/update.js';
import type { CommandRun, Status, TerminalStatus, TestCase, TestRun } from '../core/types.js';

type Screen = 'runs' | 'cases' | 'runCases' | 'caseView' | 'detail' | 'confirm' | 'output' | 'note';
type PendingConfirm = { kind: 'command' } | { kind: 'mark-case'; status: TerminalStatus } | null;
type PendingMark = { scope: 'step' | 'case'; status: TerminalStatus; returnTo: 'detail' | 'runCases' } | null;

const STATUS_LABELS: Record<Status, string> = { pending: 'PEND', passed: 'PASS', failed: 'FAIL', blocked: 'BLOCK', skipped: 'SKIP' };

const STATUS_COLORS: Record<Status, string> = {
  pending: 'gray',
  passed: 'green',
  failed: 'red',
  blocked: 'yellow',
  skipped: 'gray',
};

/** Text label stays the signal; colour is reinforcement, never the only cue. */
function StatusTag({ status }: { status: Status }) {
  return (
    <Text color={STATUS_COLORS[status]} bold={status === 'passed' || status === 'failed' || status === 'blocked'}>
      {`[${STATUS_LABELS[status]}]`}
    </Text>
  );
}

function truncate(text: string, max: number): string {
  const limit = Math.max(10, max);
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;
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

function loadBoot(manager: CaseManager, initialRunId?: string): BootData {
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
  manager: CaseManager;
  initialRunId?: string;
}

export function App({ manager, initialRunId }: TuiProps) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const size = stdout as unknown as { columns?: number; rows?: number } | undefined;
  const termCols = size?.columns ?? 80;
  const termRows = size?.rows ?? 24;
  // Header + footer + borders + list heading leave this many rows for list items.
  const listPageSize = Math.min(40, Math.max(3, termRows - 9));
  const executor = currentExecutor();
  const projectName = projectNameOf(manager.projectRoot);

  const [boot] = useState<BootData>(() => loadBoot(manager, initialRunId));
  const [screen, setScreen] = useState<Screen>(boot.run ? 'runCases' : 'runs');
  const [runsList, setRunsList] = useState<RunSummary[]>(boot.runs);
  const [globalCases, setGlobalCases] = useState<TestCase[]>(boot.cases);
  const [run, setRun] = useState<TestRun | null>(boot.run);
  const [error, setError] = useState<string | null>(boot.error);
  const [selectedRunIdx, setSelectedRunIdx] = useState(0);
  const [selectedGlobalCaseIdx, setSelectedGlobalCaseIdx] = useState(0);
  const [selectedCaseIdx, setSelectedCaseIdx] = useState(0);
  const [selectedStepIdx, setSelectedStepIdx] = useState(0);
  const [searchText, setSearchText] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm>(null);
  const [pendingMark, setPendingMark] = useState<PendingMark>(null);
  const [noteText, setNoteText] = useState('');
  const [running, setRunning] = useState(false);
  const [lastCommandRun, setLastCommandRun] = useState<CommandRun | null>(null);

  const [updateNoticeVersion, setUpdateNoticeVersion] = useState<string | null>(null);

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

  // Auto-reload: watch the .casemanager JSON files and refresh lists (and the
  // open run) when they change underneath us - an agent via MCP, a CLI in
  // another terminal, or an editor saving a case. Selection indices are
  // preserved (they clamp on render); our own writes also trigger this, which
  // is harmless because the files on disk are already the source of truth.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reload = () => {
      reloadRuns();
      reloadGlobalCases();
      const runId = currentRunIdRef.current;
      if (!runId) return;
      try {
        setRun(manager.getRun(runId));
      } catch (err) {
        if (errorMessage(err).includes('not found')) {
          setRun(null);
          setScreen('runs');
          setPendingMark(null);
          setPendingConfirm(null);
          setNoteText('');
          setLastCommandRun(null);
        } else {
          setError(errorMessage(err));
        }
      }
    };
    const onChange = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(reload, 150);
      timer.unref?.();
    };
    const watchers: FSWatcher[] = [];
    for (const dir of [manager.store.dataDir, manager.store.casesDir, manager.store.runsDir]) {
      try {
        watchers.push(
          watch(dir, (_event, filename) => {
            if (filename && !String(filename).endsWith('.json')) return;
            onChange();
          }),
        );
      } catch {
        // Watcher unavailable (e.g. dir removed): the TUI still works, it just
        // refreshes on reopen instead of live.
      }
    }
    return () => {
      if (timer) clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
    };
    // Mount once for the session: manager and setters are stable, the open
    // run id is read through currentRunIdRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  function reloadRuns() {
    try {
      setRunsList(manager.listRuns().map(summarizeRun));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function reloadGlobalCases() {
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

  function openRun(runId: string) {
    try {
      setRun(manager.getRun(runId));
      setSelectedCaseIdx(0);
      setScreen('runCases');
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function createNewRun() {
    try {
      const created = manager.createRun({});
      reloadRuns();
      setRun(created);
      setSelectedCaseIdx(0);
      setSearchText('');
      setScreen('runCases');
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function applyMark(scope: 'step' | 'case', status: Status, note?: string) {
    if (!run || !currentCase) return;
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

  async function executeConfirmedCommand() {
    if (!run || !currentCase || !currentStep?.command) return;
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
    if (screen === 'note') {
      if (key.escape) {
        const back = pendingMark?.returnTo ?? 'detail';
        setPendingMark(null);
        setNoteText('');
        setScreen(back);
        return;
      }
      if (key.return) {
        if (pendingMark) applyMark(pendingMark.scope, pendingMark.status, noteText);
        const back = pendingMark?.returnTo ?? 'detail';
        setPendingMark(null);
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
        setSelectedGlobalCaseIdx(0);
        return;
      }
      if (key.tab) return;
      if (!key.ctrl && !key.meta && input) {
        setSearchText((v) => v + input);
        setSelectedCaseIdx(0);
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
      if (screen === 'runs') setSelectedRunIdx((i) => Math.max(0, Math.min(i, runsList.length - 1) - 1));
      if (screen === 'cases') setSelectedGlobalCaseIdx((i) => Math.max(0, Math.min(i, filteredGlobalCases.length - 1) - 1));
      if (screen === 'runCases') setSelectedCaseIdx((i) => Math.max(0, Math.min(i, filteredCases.length - 1) - 1));
      if (screen === 'detail') setSelectedStepIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.downArrow) {
      if (screen === 'runs') setSelectedRunIdx((i) => Math.min(Math.max(0, runsList.length - 1), i + 1));
      if (screen === 'cases') setSelectedGlobalCaseIdx((i) => Math.min(Math.max(0, filteredGlobalCases.length - 1), i + 1));
      if (screen === 'runCases') setSelectedCaseIdx((i) => Math.min(Math.max(0, filteredCases.length - 1), i + 1));
      if (screen === 'detail' && currentCase) setSelectedStepIdx((i) => Math.min(currentCase.steps.length - 1, i + 1));
      return;
    }

    if (screen === 'runs') {
      if (input === 'q') {
        exit();
        return;
      }
      if (input === 'n') {
        createNewRun();
        return;
      }
      if (input === 'd' && runsList[runIdx]) {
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
      if (key.return && currentCase) {
        setSelectedStepIdx(0);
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
      if (!currentCase || !currentStep) return;
      if (input === 'p') applyMark('step', 'passed');
      if (input === 's') applyMark('step', 'skipped');
      if (input === 'u') applyMark('step', 'pending');
      if (input === 'U') applyMark('case', 'pending');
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
        setPendingConfirm({ kind: 'command' });
        setScreen('confirm');
      }
    }
  });

  const lineWidth = Math.max(20, termCols - 8);

  function renderTopBar() {
    return (
      <Box flexDirection="row" justifyContent="space-between" paddingX={1}>
        <Box flexDirection="row">
          <Text bold color="cyan">CaseManager</Text>
          <Text dimColor> - {projectName}</Text>
          {updateNoticeVersion ? <Text color="yellow"> - update v{updateNoticeVersion} available</Text> : null}
        </Box>
        <Box flexDirection="row">
          {onCasesTab ? <Text dimColor>Test Runs</Text> : <Text bold inverse color="cyan">[Test Runs]</Text>}
          <Text>  </Text>
          {onCasesTab ? <Text bold inverse color="cyan">[Test Cases]</Text> : <Text dimColor>Test Cases</Text>}
        </Box>
      </Box>
    );
  }

  function hintsForScreen(): string {
    switch (screen) {
      case 'runs':
        return 'up/down - enter - n new - d duplicate - Tab Cases - ? - q';
      case 'cases':
        return 'up/down - enter view - / filter - Tab Test Runs - ? help - q quit';
      case 'caseView':
        return 'esc back - Tab Test Runs - ? help - q quit';
      case 'runCases':
        return 'enter open - p pass - f fail - u reset - Tab Cases - esc - q';
      case 'detail':
        return 'p/f/b/s mark - u/U reset - P/F case - r run - esc - q';
      case 'confirm':
        return 'y confirm - n/esc cancel';
      case 'output':
        return 'esc/enter back to case';
      case 'note':
        return 'enter save note - esc cancel';
    }
  }

  function renderFooter() {
    const projectPathText = truncate(manager.projectRoot, 34);
    const rightWidth = projectName.length + 1 + projectPathText.length;
    const hints = truncate(hintsForScreen(), Math.max(20, termCols - rightWidth - 6));
    return (
      <Box flexDirection="row" justifyContent="space-between" paddingX={1}>
        <Text dimColor>{hints}</Text>
        <Text>
          <Text bold color="cyan">{projectName}</Text>
          <Text dimColor>{` ${projectPathText}`}</Text>
        </Text>
      </Box>
    );
  }

  function renderHelp() {
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">Help</Text>
        <Text>Tab - switch between Test Runs and Test Cases (on list screens)</Text>
        <Text>up/down move - enter open/confirm - esc back/cancel - q quit - ? close help</Text>
        <Text>Test Runs: n new run (from all cases), d duplicate highlighted run, / filter cases inside a run</Text>
        <Text>Inside a run: p pass case / f fail case (note) / u reset case right from the list - marks advance to the next case</Text>
        <Text>Test Cases: / filter cases, enter views a case definition (read-only)</Text>
        <Text>Case detail: p/f/b/s mark step (advances) - u reset step - P/F whole case - U reset case - r run command</Text>
        <Text>All changes are written immediately to .casemanager JSON files.</Text>
      </Box>
    );
  }

  function renderRuns() {
    const [start, end] = windowRange(runIdx, runsList.length, listPageSize);
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">Test Runs (newest first) - {projectName}</Text>
        {runsList.length === 0 ? (
          <Text dimColor>No runs yet. Press n to create a run from all cases, or run: casemanager run create</Text>
        ) : (
          runsList.slice(start, end).map((s, i) => {
            const idx = start + i;
            const c = s.counts;
            const prefix = `${s.runId} `;
            const statusText = `[${s.status}]`;
            const suffix = ` (${c.passed}/${s.totalCases} passed, ${c.failed} failed, ${c.pending} pending)`;
            const statusColor = s.status === 'completed' ? 'green' : s.status === 'in-progress' ? 'yellow' : 'gray';
            return (
              <Text key={s.runId} bold={idx === runIdx} color={idx === runIdx ? 'cyan' : undefined}>
                {idx === runIdx ? '> ' : '  '}
                {prefix}
                <Text color={idx === runIdx ? undefined : statusColor} bold={idx !== runIdx}>
                  {statusText}
                </Text>
                {' '}
                {truncate(s.title, Math.max(6, lineWidth - prefix.length - statusText.length - suffix.length - 5))}
                {suffix}
              </Text>
            );
          })
        )}
      </Box>
    );
  }

  function renderGlobalCases() {
    const [start, end] = windowRange(globalCaseIdx, filteredGlobalCases.length, listPageSize);
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">Test Cases ({globalCases.length}) - {projectName}</Text>
        {searchMode || searchText ? <Text dimColor>{searchMode ? `Filter: ${searchText}_ (enter/esc done)` : `Filter: ${searchText}`}</Text> : null}
        {filteredGlobalCases.length === 0 ? (
          <Text dimColor>{globalCases.length === 0 ? 'No cases yet. Create one with: casemanager case create --file <case.json>' : 'No cases match the filter.'}</Text>
        ) : (
          filteredGlobalCases.slice(start, end).map((c, i) => {
            const idx = start + i;
            return (
              <Text key={c.id} bold={idx === globalCaseIdx} color={idx === globalCaseIdx ? 'cyan' : undefined}>
                {idx === globalCaseIdx ? '> ' : '  '}
                {truncate(`${c.id} [${c.suite}]${c.tags.length ? ` (${c.tags.join(', ')})` : ''} ${c.title} - ${c.steps.length} step(s)`, lineWidth - 4)}
              </Text>
            );
          })
        )}
      </Box>
    );
  }

  function renderCaseView() {
    if (!currentGlobalCase) return <Text>No case selected.</Text>;
    const c = currentGlobalCase;
    const [start, end] = windowRange(0, c.steps.length, listPageSize);
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">{truncate(`${c.id} - ${c.title}`, lineWidth - 4)}</Text>
        <Text dimColor>
          Suite: {c.suite}
          {c.tags.length ? `  Tags: ${c.tags.join(', ')}` : ''}
        </Text>
        <Text dimColor>Project: {projectName} ({truncate(manager.projectRoot, Math.max(12, lineWidth - 12))})</Text>
        {c.preconditions ? <Text>Preconditions: {truncate(c.preconditions, lineWidth - 16)}</Text> : null}
        {c.steps.slice(start, end).map((step) => (
          <Box key={step.id} flexDirection="column">
            <Text>
              {'  '}
              {step.id}: {truncate(step.action, lineWidth - 12)}
            </Text>
            {step.expected ? <Text dimColor>      expected: {truncate(step.expected, lineWidth - 16)}</Text> : null}
            {step.command ? <Text color="yellow">      command: {truncate(step.command, lineWidth - 16)}</Text> : null}
          </Box>
        ))}
        {end < c.steps.length ? <Text dimColor>... and {c.steps.length - end} more step(s) in the case file</Text> : null}
        <Text dimColor>Read-only view. To execute this case, open a run from Test Runs.</Text>
      </Box>
    );
  }

  function renderRunCases() {
    if (!run) return <Text>Loading run...</Text>;
    const [start, end] = windowRange(caseIdx, filteredCases.length, listPageSize);
    const summary = summarizeRun(run);
    const c = summary.counts;
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">
          Run {run.id} - {truncate(run.title, Math.max(10, lineWidth - 44))}
        </Text>
        <Text dimColor>
          Status: {run.status} - {c.passed} passed, {c.failed} failed, {c.blocked} blocked, {c.skipped} skipped, {c.pending} pending (of {summary.totalCases})
        </Text>
        <Text dimColor>Project: {projectName} ({truncate(manager.projectRoot, Math.max(12, lineWidth - 12))})</Text>
        {searchMode || searchText ? <Text dimColor>{searchMode ? `Filter: ${searchText}_ (enter/esc done)` : `Filter: ${searchText}`}</Text> : null}
        {filteredCases.length === 0 ? (
          <Text dimColor>No cases match.</Text>
        ) : (
          filteredCases.slice(start, end).map((snap, i) => {
            const idx = start + i;
            const derived = deriveCaseStatus(snap.steps, run.executions[snap.caseId]);
            return (
              <Text key={snap.caseId} bold={idx === caseIdx} color={idx === caseIdx ? 'cyan' : undefined}>
                {idx === caseIdx ? '> ' : '  '}
                <StatusTag status={derived} /> {truncate(`${snap.caseId} - ${snap.titleSnapshot}`, lineWidth - 10)}
              </Text>
            );
          })
        )}
      </Box>
    );
  }

  function renderDetail() {
    if (!run || !currentCase) return <Text>No case selected.</Text>;
    const execution = run.executions[currentCase.caseId];
    const derived = deriveCaseStatus(currentCase.steps, execution);
    const [start, end] = windowRange(stepIdx, currentCase.steps.length, listPageSize);
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">
          <StatusTag status={derived} /> {currentCase.caseId} - {truncate(currentCase.titleSnapshot, Math.max(10, lineWidth - 16))}
        </Text>
        <Text dimColor>
          Suite: {currentCase.suite}
          {currentCase.tags.length ? `  Tags: ${currentCase.tags.join(', ')}` : ''}
        </Text>
        <Text dimColor>Project: {projectName} ({truncate(manager.projectRoot, Math.max(12, lineWidth - 12))})</Text>
        {currentCase.steps.slice(start, end).map((step, i) => {
          const idx = start + i;
          const stepExec = execution?.steps[step.id];
          const status = stepExec?.status ?? 'pending';
          return (
            <Box key={step.id} flexDirection="column">
              <Text bold={idx === stepIdx} color={idx === stepIdx ? 'cyan' : undefined}>
                {idx === stepIdx ? '> ' : '  '}
                <StatusTag status={status} /> {step.id}: {truncate(step.action, Math.max(10, lineWidth - 18))}
              </Text>
              {step.expected ? <Text dimColor>      expected: {truncate(step.expected, Math.max(10, lineWidth - 18))}</Text> : null}
              {step.command ? <Text color="yellow">      command: {truncate(step.command, Math.max(10, lineWidth - 18))}</Text> : null}
              {stepExec?.note ? <Text dimColor>      note: {truncate(stepExec.note, Math.max(10, lineWidth - 18))}</Text> : null}
              {stepExec?.commandRun ? (
                <Text dimColor>
                  {'      '}
                  last run: exit={stepExec.commandRun.exitCode ?? 'null'} {stepExec.commandRun.durationMs}ms{stepExec.commandRun.timedOut ? ' TIMED OUT' : ''}
                </Text>
              ) : null}
            </Box>
          );
        })}
        {end < currentCase.steps.length ? <Text dimColor>... steps {end + 1}-{currentCase.steps.length} below selection window</Text> : null}
        {execution?.note ? <Text>Case note: {truncate(execution.note, lineWidth - 12)}</Text> : null}
      </Box>
    );
  }

  function renderConfirm() {
    if (pendingConfirm?.kind === 'command' && currentStep?.command) {
      return (
        <Box flexDirection="column">
          <Text bold color="cyan">Run this command?</Text>
          <Text color="yellow">{truncate(currentStep.command, lineWidth)}</Text>
          <Text dimColor>Working directory: {truncate(manager.projectRoot, lineWidth - 20)}</Text>
        </Box>
      );
    }
    if (pendingConfirm?.kind === 'mark-case') {
      return (
        <Box flexDirection="column">
          <Text bold color="cyan">Mark the whole case as {pendingConfirm.status}?</Text>
          <Text dimColor>This applies the status to every step of {currentCase?.caseId}.</Text>
        </Box>
      );
    }
    return <Text>Nothing to confirm.</Text>;
  }

  function renderOutput() {
    if (running) return <Text>Running command...</Text>;
    if (!lastCommandRun) return <Text dimColor>No command run yet.</Text>;
    const lines = lastCommandRun.output ? lastCommandRun.output.split('\n') : [];
    const shown = lines.slice(0, Math.max(5, listPageSize + 2));
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">$ {truncate(lastCommandRun.command, Math.max(10, lineWidth - 4))}</Text>
        <Text color={lastCommandRun.timedOut || lastCommandRun.exitCode !== 0 ? 'red' : 'green'}>
          exit={lastCommandRun.exitCode ?? 'null'} duration={lastCommandRun.durationMs}ms{lastCommandRun.timedOut ? ' TIMED OUT' : ''}
          {lastCommandRun.outputTruncated ? ' (output truncated in stored record)' : ''}
        </Text>
        {shown.length === 0 ? <Text dimColor>(no output)</Text> : shown.map((line, i) => <Text key={i}>{truncate(line, lineWidth) || ' '}</Text>)}
        {lines.length > shown.length ? <Text dimColor>... ({lines.length - shown.length} more lines in the stored record)</Text> : null}
        <Text dimColor>Marking stays manual (p/f/b/s on the detail screen).</Text>
      </Box>
    );
  }

  function renderNote() {
    return (
      <Box flexDirection="column">
        <Text bold color="cyan">
          Note for {pendingMark?.status ?? 'result'} on {pendingMark?.scope === 'case' ? 'whole case' : `step ${currentStep?.id ?? ''}`}:
        </Text>
        <Text>
          {'> '}
          {noteText}
          _
        </Text>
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
      case 'note':
        return renderNote();
    }
  }

  return (
    <Box flexDirection="column" height={termRows} width={termCols}>
      {renderTopBar()}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} borderStyle="single" borderColor="blue" paddingX={1}>
        {renderBody()}
      </Box>
      {error ? <Text color="red">Error: {truncate(error, Math.max(12, termCols - 10))}</Text> : null}
      {renderFooter()}
    </Box>
  );
}

export async function startTui(manager: CaseManager, opts: { runId?: string } & Record<string, unknown> = {}): Promise<void> {
  const out = (opts.stdout as { write: (chunk: string) => unknown } | undefined) ?? process.stdout;
  const renderOpts: Record<string, unknown> = { patchConsole: false, exitOnCtrlC: false };
  if (opts.stdout) renderOpts.stdout = opts.stdout;
  if (opts.stdin) renderOpts.stdin = opts.stdin;
  // Full-screen app: render inside the terminal alternate screen (like
  // OpenCode) and restore the previous screen content on exit.
  out.write('\x1b[?1049h');
  try {
    const instance = render(<App manager={manager} initialRunId={opts.runId as string | undefined} />, renderOpts as never);
    await instance.waitUntilExit();
  } finally {
    out.write('\x1b[?1049l');
  }
}
