#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { realpathSync, watch } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import * as z from 'zod/v4';
import { CaseManager, deriveCaseStatus, summarizeRun } from '../core/manager.js';
import { jsonDirSignature } from '../core/store.js';
import type { Status, TestRun } from '../core/types.js';
import { getCurrentVersion } from '../core/update.js';

function textResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

const stepInputSchema = z.object({
  id: z.string().min(1).optional().describe('Stable step id within the case (assigned s1, s2, ... when omitted)'),
  action: z.string().min(1).describe('What the tester does at this step'),
  expected: z.string().optional().describe('Expected result, read by a human or agent'),
  command: z.string().min(1).optional().describe('Optional shell command; runs only after explicit confirmation and its captured output is stored as evidence'),
});

const statusSchema = z
  .enum(['passed', 'failed', 'blocked', 'skipped', 'pending'])
  .describe('Step/case result. pending resets the step/case back to unmarked. Exit codes never set this automatically');

const preconditionInputSchema = z
  .union([
    z.string().min(1).describe('Legacy single free-text precondition (stored as one checklist item)'),
    z.array(
      z.union([
        z.string().min(1).describe('One precondition setup item (ids p1, p2, ... are assigned)'),
        z.object({
          id: z.string().min(1).optional().describe('Stable precondition id within the case/run (assigned p1, p2, ... when omitted)'),
          text: z.string().min(1).describe('The setup item to check off before step commands run'),
        }),
      ]),
    ),
  ])
  .describe('Precondition checklist: a legacy string, plain texts, or {id?, text} items');

function detailedRun(run: TestRun) {
  return {
    ...run,
    summary: summarizeRun(run),
    cases: run.cases.map((snap) => ({
      ...snap,
      derivedStatus: deriveCaseStatus(snap.steps, run.executions[snap.caseId]),
      execution: run.executions[snap.caseId] ?? null,
    })),
  };
}

export function createMcpServer(managerOrResolve: CaseManager | (() => CaseManager)): McpServer {
  const resolveManager = typeof managerOrResolve === 'function' ? managerOrResolve : () => managerOrResolve;
  let initialManager: CaseManager | undefined;
  try {
    initialManager = resolveManager();
  } catch {
    // Uninitialized inferred project: the server still starts; tool calls
    // re-resolve and report the missing .casemanager/config.json.
    initialManager = undefined;
  }
  const server = new McpServer({ name: 'casemanager', version: getCurrentVersion() });
  const scope = initialManager
    ? `All tools operate on the single CaseManager project at ${initialManager.projectRoot} (its .casemanager folder).`
    : `All tools operate on the CaseManager project found walking up from ${resolve(process.cwd())} (its .casemanager folder). No .casemanager/config.json exists there yet - tool calls fail until that project runs "casemanager init".`;

  // Completion notifications: watch run files and notify this client once
  // when a run transitions to completed (whoever marked the last step - this
  // session, another terminal, or the TUI). Whether the host surfaces the
  // notification to the model is host-dependent; the wire message is sent
  // either way.
  const knownStatuses = new Map<string, TestRun['status']>();
  try {
    for (const existing of resolveManager().listRuns()) knownStatuses.set(existing.id, existing.status);
  } catch {
    // A malformed run file should not stop the server; the first successful reload below re-baselines.
  }
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  const checkRuns = async () => {
    let runs: TestRun[];
    try {
      runs = resolveManager().listRuns();
    } catch (err) {
      console.error(`casemanager MCP watcher: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const currentIds = new Set(runs.map((r) => r.id));
    for (const key of [...knownStatuses.keys()]) {
      if (!currentIds.has(key)) knownStatuses.delete(key);
    }
    for (const run of runs) {
      const previous = knownStatuses.get(run.id);
      knownStatuses.set(run.id, run.status);
      if (run.status === 'completed' && previous !== 'completed') {
        try {
          await server.server.notification({
            method: 'casemanager/run_completed',
            params: {
              runId: run.id,
              title: run.title,
              status: run.status,
              finishedAt: run.finishedAt,
              summary: summarizeRun(run),
            },
          });
          console.error(`casemanager MCP: sent run_completed notification for ${run.id}`);
        } catch (err) {
          console.error(`casemanager MCP: failed to send run_completed for ${run.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  };
  if (initialManager) {
    const runsDir = initialManager.store.runsDir;
    let watcher: ReturnType<typeof watch> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    // Poll fallback (see jsonDirSignature): fs.watch never recovers when
    // runs/ is missing at startup or removed/recreated while watched, so
    // completions from runs created in those states would never notify.
    let lastSignature = jsonDirSignature([runsDir]);
    const scheduleCheck = () => {
      if (notifyTimer) clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        lastSignature = jsonDirSignature([runsDir]);
        void checkRuns();
      }, 150);
      notifyTimer.unref?.();
    };
    try {
      watcher = watch(runsDir, (_event, filename) => {
        if (filename && !String(filename).endsWith('.json')) return;
        scheduleCheck();
      });
      watcher.on('error', () => {
        // Dead watcher: the poll below still notices changes.
      });
    } catch {
      watcher = undefined;
    }
    poll = setInterval(() => {
      const next = jsonDirSignature([runsDir]);
      if (next !== lastSignature) {
        lastSignature = next;
        scheduleCheck();
      }
    }, 1000);
    poll.unref?.();
    const previousOnClose = server.server.onclose;
    server.server.onclose = () => {
      if (notifyTimer) clearTimeout(notifyTimer);
      if (poll) clearInterval(poll);
      try {
        watcher?.close();
      } catch {
        // already closed
      }
      previousOnClose?.();
    };
  }

  server.registerTool(
    'get_project_summary',
    {
      description: `${scope} Return a quick project overview: case counts by suite, run count and the last run summary. NOT statistics over recorded results - for stats, pass rates, flaky cases or trends since a commit use get_run_statistics instead.`,
    },
    async () => textResult(resolveManager().getSummary()),
  );

  server.registerTool(
    'get_run_statistics',
    {
      description: `${scope} Return statistics over recorded test-run results - use this when asked for stats or statistics, pass rates, flaky cases, execution times or progress since a commit: run counts by status, case/step totals with terminal pass rates, duration aggregates (samples, total, average, min, max) for runs/cases/steps over stopped timings, and per-case tallies (appearances, status counts, last result, flaky flag when both passed and failed were seen, timing aggregates and last duration). Set sinceCommit to keep only runs whose baseCommit is that commit or a descendant of it in git history; excluded runs are reported by reason. For a quick overview only (suite totals, run count, last run) use get_project_summary instead.`,
      inputSchema: z.object({
        sinceCommit: z.string().min(1).optional(),
      }),
    },
    async ({ sinceCommit }) => textResult(resolveManager().getRunStatistics({ sinceCommit })),
  );

  server.registerTool(
    'get_runs_cases_summary',
    {
      description: `${scope} Provide a summary for specific test runs and/or test cases. Pass runIds for each run's status, timing, case/step counts and per-case derived statuses; pass caseIds for each case definition summary plus status and timing tallies across runs (scoped to runIds when provided, otherwise all runs). At least one of runIds or caseIds is required. Use get_project_summary for the whole project or get_run_statistics for aggregate pass rates since a commit.`,
      inputSchema: z.object({
        runIds: z.array(z.string().min(1)).optional().describe('Run ids to summarize'),
        caseIds: z.array(z.string().min(1)).optional().describe('Case ids to summarize'),
      }),
    },
    async ({ runIds, caseIds }) => {
      const manager = resolveManager();
      const requestedRunIds = [...new Set(runIds ?? [])];
      const requestedCaseIds = [...new Set(caseIds ?? [])];
      if (requestedRunIds.length === 0 && requestedCaseIds.length === 0) {
        throw new Error('Provide at least one run id in runIds or one case id in caseIds');
      }
      const selectedRuns = requestedRunIds.map((id) => manager.getRun(id));
      const runSummaries = selectedRuns.map((run) => {
        const summary = summarizeRun(run);
        return {
          ...summary,
          createdAt: run.createdAt,
          finishedAt: run.finishedAt,
          baseCommit: run.baseCommit,
          timing: run.timing ?? null,
          cases: run.cases.map((snap) => {
            const execution = run.executions[snap.caseId];
            let terminalSteps = 0;
            for (const step of snap.steps) {
              if ((execution?.steps[step.id]?.status ?? 'pending') !== 'pending') terminalSteps += 1;
            }
            return {
              caseId: snap.caseId,
              title: snap.titleSnapshot,
              status: deriveCaseStatus(snap.steps, execution),
              totalSteps: snap.steps.length,
              terminalSteps,
              timing: execution?.timing ?? null,
            };
          }),
        };
      });
      const sourceRuns = selectedRuns.length > 0 ? selectedRuns : manager.listRuns();
      const orderedRuns = [...sourceRuns].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const caseSummaries = requestedCaseIds.map((id) => {
        const testCase = manager.getCase(id);
        const counts: Record<Status, number> = { pending: 0, passed: 0, failed: 0, blocked: 0, skipped: 0 };
        let appearances = 0;
        let lastStatus: Status | null = null;
        let lastRunId: string | null = null;
        let lastDurationMs: number | null = null;
        for (const run of orderedRuns) {
          const snap = run.cases.find((c) => c.caseId === id);
          if (!snap) continue;
          const execution = run.executions[id];
          const status = deriveCaseStatus(snap.steps, execution);
          if (appearances === 0) {
            lastStatus = status;
            lastRunId = run.id;
            lastDurationMs = execution?.timing?.durationMs ?? null;
          }
          appearances += 1;
          counts[status] += 1;
        }
        return {
          caseId: testCase.id,
          title: testCase.title,
          suite: testCase.suite,
          tags: testCase.tags,
          steps: testCase.steps.length,
          commands: testCase.steps.filter((s) => s.command !== undefined).length,
          preconditions: (testCase.preconditions ?? []).length,
          appearances,
          ...counts,
          lastStatus,
          lastRunId,
          flaky: counts.passed > 0 && counts.failed > 0,
          lastDurationMs,
        };
      });
      const runTotals: {
        selected: number;
        pending: number;
        'in-progress': number;
        completed: number;
        totalCases: number;
        totalSteps: number;
        terminalSteps: number;
      } = { selected: runSummaries.length, pending: 0, 'in-progress': 0, completed: 0, totalCases: 0, totalSteps: 0, terminalSteps: 0 };
      for (const summary of runSummaries) {
        runTotals[summary.status] += 1;
        runTotals.totalCases += summary.totalCases;
        runTotals.totalSteps += summary.totalSteps;
        runTotals.terminalSteps += summary.terminalSteps;
      }
      const caseTotals: { selected: number } & Record<Status, number> = {
        selected: caseSummaries.length,
        pending: 0,
        passed: 0,
        failed: 0,
        blocked: 0,
        skipped: 0,
      };
      for (const summary of caseSummaries) {
        if (summary.lastStatus) caseTotals[summary.lastStatus] += 1;
      }
      return textResult({
        projectRoot: manager.projectRoot,
        runs: runSummaries,
        cases: caseSummaries,
        totals: { runs: runTotals, cases: caseTotals },
      });
    },
  );

  server.registerTool(
    'list_cases',
    {
      description: `${scope} List test case definitions, optionally filtered by suite, tag or free-text search.`,
      inputSchema: z.object({
        suite: z.string().optional(),
        tag: z.string().optional(),
        search: z.string().optional(),
      }),
    },
    async ({ suite, tag, search }) => textResult(resolveManager().listCases({ suite, tag, search })),
  );

  server.registerTool(
    'get_case',
    { description: `${scope} Read one full test case definition by id.`, inputSchema: z.object({ id: z.string().min(1) }) },
    async ({ id }) => textResult(resolveManager().getCase(id)),
  );

  server.registerTool(
    'create_case',
    {
      description: `${scope} Create a test case. The id is slugified from the title (suffixed on collision) unless supplied.`,
      inputSchema: z.object({
        id: z.string().min(1).optional(),
        title: z.string().min(1),
        suite: z.string().min(1).optional(),
        tags: z.array(z.string()).optional(),
        preconditions: preconditionInputSchema.optional(),
        steps: z.array(stepInputSchema).min(1),
      }),
    },
    async (args) => textResult(resolveManager().createCase(args)),
  );

  server.registerTool(
    'update_case',
    {
      description: `${scope} Replace a test case definition in full (id and createdAt are preserved; runs keep their own snapshots).`,
      inputSchema: z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        suite: z.string().min(1).optional(),
        tags: z.array(z.string()).optional(),
        preconditions: preconditionInputSchema.optional(),
        steps: z.array(stepInputSchema).min(1),
      }),
    },
    async ({ id, ...rest }) => textResult(resolveManager().updateCase(id, rest)),
  );

  server.registerTool(
    'delete_case',
    {
      description: `${scope} Delete a test case definition file. Existing runs keep their snapshots. Requires confirm: true - without it, returns a preview and deletes nothing.`,
      inputSchema: z.object({ id: z.string().min(1), confirm: z.boolean().describe('Must be true to actually delete') }),
    },
    async ({ id, confirm }) => {
      resolveManager().getCase(id);
      if (!confirm) return textResult({ requiresConfirmation: true, id, action: 'delete_case' });
      resolveManager().deleteCase(id);
      return textResult({ deleted: id });
    },
  );

  server.registerTool(
    'create_run',
    {
      description: `${scope} Create a test run from explicit caseIds, or from suite/tags filters, or all cases by default. Steps and case preconditions are snapshotted into the run; preconditions optionally captures a run-level setup checklist.`,
      inputSchema: z.object({
        title: z.string().optional(),
        caseIds: z.array(z.string()).optional(),
        suite: z.string().optional(),
        tags: z.array(z.string()).optional(),
        preconditions: preconditionInputSchema.optional(),
      }),
    },
    async (args) => textResult(resolveManager().createRun(args)),
  );

  server.registerTool(
    'list_runs',
    { description: `${scope} List run summaries, newest first.`, inputSchema: z.object({ limit: z.number().int().positive().optional() }) },
    async ({ limit }) => textResult(resolveManager().listRuns(limit).map(summarizeRun)),
  );

  server.registerTool(
    'get_run',
    {
      description: `${scope} Read a run: with caseId, just that case's snapshot, derived status and execution record; without, the full run with per-case derived statuses and summary counts.`,
      inputSchema: z.object({ runId: z.string().min(1), caseId: z.string().optional() }),
    },
    async ({ runId, caseId }) => {
      const run = resolveManager().getRun(runId);
      if (!caseId) return textResult(detailedRun(run));
      const snap = run.cases.find((c) => c.caseId === caseId);
      if (!snap) throw new Error(`Case "${caseId}" is not part of run "${run.id}"`);
      return textResult({
        ...snap,
        derivedStatus: deriveCaseStatus(snap.steps, run.executions[caseId]),
        execution: run.executions[caseId] ?? null,
      });
    },
  );

  server.registerTool(
    'record_step_result',
    {
      description: `${scope} Record a result for one step (passed/failed/blocked/skipped, or pending to reset it to unmarked), with an optional note.`,
      inputSchema: z.object({
        runId: z.string().min(1),
        caseId: z.string().min(1),
        stepId: z.string().min(1),
        status: statusSchema,
        note: z.string().optional(),
        executor: z.string().optional(),
      }),
    },
    async ({ runId, caseId, stepId, status, note, executor }) =>
      textResult(resolveManager().recordStepResult(runId, caseId, stepId, status, { note, executor })),
  );

  server.registerTool(
    'record_case_result',
    {
      description: `${scope} Record a result for a whole case: applies the status to every step of the case in the run snapshot (pending resets the case to unmarked).`,
      inputSchema: z.object({
        runId: z.string().min(1),
        caseId: z.string().min(1),
        status: statusSchema,
        note: z.string().optional(),
        executor: z.string().optional(),
      }),
    },
    async ({ runId, caseId, status, note, executor }) => textResult(resolveManager().recordCaseResult(runId, caseId, status, { note, executor })),
  );

  server.registerTool(
    'add_comment',
    {
      description: `${scope} Store a comment or question on a run, optionally anchored to a case (caseId) or step (caseId + stepId). Pass replyTo (a comment id) to answer: the reply inherits the anchor, and replying to a question resolves it unless resolve is false. Comments are returned by get_run.`,
      inputSchema: z.object({
        runId: z.string().min(1),
        text: z.string().min(1),
        kind: z.enum(['comment', 'question']).optional().describe('Defaults to comment; ignored for replies'),
        caseId: z.string().min(1).optional(),
        stepId: z.string().min(1).optional(),
        replyTo: z.string().min(1).optional(),
        resolve: z.boolean().optional(),
        author: z.string().optional(),
      }),
    },
    async ({ runId, ...input }) => textResult(resolveManager().addRunComment(runId, input)),
  );

  server.registerTool(
    'resolve_comment',
    {
      description: `${scope} Mark a run comment or question resolved (or reopen it with resolved: false).`,
      inputSchema: z.object({ runId: z.string().min(1), commentId: z.string().min(1), resolved: z.boolean().default(true) }),
    },
    async ({ runId, commentId, resolved }) => textResult(resolveManager().setRunCommentResolved(runId, commentId, resolved)),
  );

  server.registerTool(
    'get_run_handoff',
    {
      description: `${scope} Return the hand-off brief for a run: open comments/questions, failed or blocked cases, and the steps to answer, fix or conclude the run.`,
      inputSchema: z.object({ runId: z.string().min(1) }),
    },
    async ({ runId }) => ({ content: [{ type: 'text' as const, text: resolveManager().buildAgentHandoff(runId) }] }),
  );

  server.registerTool(
    'run_step_command',
    {
      description: `${scope} Run a step's shell command in the project root and store the captured (truncated) output, exit code and duration on the step execution. The step status is NOT changed automatically. Requires confirm: true - without it, returns the command preview and runs nothing. Refuses while run-level or this case's preconditions are unchecked in the run (check them with set_precondition_checked first); manual marking is not gated.`,
      inputSchema: z.object({
        runId: z.string().min(1),
        caseId: z.string().min(1),
        stepId: z.string().min(1),
        confirm: z.boolean().optional().describe('Must be true to actually run the command'),
        executor: z.string().optional(),
      }),
    },
    async ({ runId, caseId, stepId, confirm, executor }) => {
      const outcome = await resolveManager().runStepCommand(runId, caseId, stepId, { confirm: confirm === true, executor });
      if (outcome.requiresConfirmation) {
        return textResult({ requiresConfirmation: true, command: outcome.command, caseId, stepId });
      }
      return textResult({ requiresConfirmation: false, commandRun: outcome.commandRun, run: detailedRun(outcome.run) });
    },
  );

  server.registerTool(
    'set_precondition_checked',
    {
      description: `${scope} Check or uncheck a precondition in a run. Omit caseId for a run-level precondition, pass caseId for a case-level precondition of that case in the run. Step commands refuse until run-level and the case's preconditions are checked; manual marking (record_step_result / record_case_result) is not gated.`,
      inputSchema: z.object({
        runId: z.string().min(1),
        caseId: z.string().optional().describe('Case in the run whose precondition this is; omit for a run-level precondition'),
        preconditionId: z.string().min(1).describe('Precondition id (p1, p2, ... or a custom id from creation)'),
        checked: z.boolean().describe('true to check it off, false to clear the check'),
        executor: z.string().optional().describe('Who is checking it (stored on the check record)'),
      }),
    },
    async ({ runId, caseId, preconditionId, checked, executor }) =>
      textResult(
        caseId
          ? resolveManager().setCasePreconditionChecked(runId, caseId, preconditionId, checked, { executor })
          : resolveManager().setRunPreconditionChecked(runId, preconditionId, checked, { executor }),
      ),
  );

  server.registerTool(
    'finish_run',
    {
      description: `${scope} Mark a run completed (sets finishedAt and stops running timers). Recording a result afterwards reopens it.`,
      inputSchema: z.object({ runId: z.string().min(1) }),
    },
    async ({ runId }) => textResult(resolveManager().finishRun(runId)),
  );

  const timingTargetSchema = z.object({
    runId: z.string().min(1),
    caseId: z.string().min(1).optional().describe('Case in the run; omit for the run-level timer'),
    stepId: z.string().min(1).optional().describe('Step in the case (requires caseId)'),
  });

  server.registerTool(
    'start_timing',
    {
      description: `${scope} Explicitly start (or restart) the execution timer for a run, a case (caseId) or a step (caseId + stepId). Marks and command runs start timers automatically; use this to override the start time.`,
      inputSchema: timingTargetSchema,
    },
    async ({ runId, caseId, stepId }) => {
      if (stepId && !caseId) throw new Error('stepId requires caseId');
      const manager = resolveManager();
      const run = stepId
        ? manager.startStepTiming(runId, caseId!, stepId)
        : caseId
          ? manager.startCaseTiming(runId, caseId)
          : manager.startRunTiming(runId);
      return textResult(detailedRun(run));
    },
  );

  server.registerTool(
    'stop_timing',
    {
      description: `${scope} Explicitly stop the execution timer for a run, a case (caseId) or a step (caseId + stepId), recording finishedAt and durationMs. Idempotent when already stopped; fails when the target timer never started.`,
      inputSchema: timingTargetSchema,
    },
    async ({ runId, caseId, stepId }) => {
      if (stepId && !caseId) throw new Error('stepId requires caseId');
      const manager = resolveManager();
      const run = stepId
        ? manager.stopStepTiming(runId, caseId!, stepId)
        : caseId
          ? manager.stopCaseTiming(runId, caseId)
          : manager.stopRunTiming(runId);
      return textResult(detailedRun(run));
    },
  );

  server.registerTool(
    'delete_run',
    {
      description: `${scope} Permanently delete a test run file (a mistaken or stale run that should be cleaned up). Case definitions are not affected. Requires confirm: true - without it, returns a preview and deletes nothing.`,
      inputSchema: z.object({ runId: z.string().min(1), confirm: z.boolean().describe('Must be true to actually delete') }),
    },
    async ({ runId, confirm }) => {
      resolveManager().getRun(runId);
      if (!confirm) return textResult({ requiresConfirmation: true, runId, action: 'delete_run' });
      resolveManager().deleteRun(runId);
      return textResult({ deleted: runId });
    },
  );

  return server;
}

export function startMcpServer(project?: string): void {
  let cached: CaseManager | undefined;
  if (project !== undefined) {
    // An explicit --project is a config claim: fail fast when it is wrong.
    cached = CaseManager.open({ project });
  } else {
    try {
      cached = CaseManager.open({});
    } catch {
      // No project walking up from cwd yet: stay up and let each tool call
      // resolve (and report "casemanager init") until one is initialized.
    }
  }
  const resolveManager = (): CaseManager => (cached ??= CaseManager.open({ project }));
  serveStdio(() => createMcpServer(resolveManager));
  console.error(
    cached
      ? `casemanager MCP server listening on stdio for project ${cached.projectRoot}`
      : `casemanager MCP server listening on stdio (no CaseManager project found walking up from ${process.cwd()} yet; run "casemanager init" there to enable tools)`,
  );
}

function parseProjectArg(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--project') return argv[i + 1];
    if (arg.startsWith('--project=')) return arg.slice('--project='.length);
  }
  return undefined;
}

// Compare real paths, not raw URLs: when launched through an `npm link`
// junction (or a symlinked install), argv[1] keeps the link path while
// import.meta.url resolves to the real location - a raw URL comparison
// mismatches and the server would exit immediately without serving.
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const entryPath = realpathSync(resolve(entry));
    const modulePath = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32' ? entryPath.toLowerCase() === modulePath.toLowerCase() : entryPath === modulePath;
  } catch {
    return false;
  }
}

if (isMainModule()) startMcpServer(parseProjectArg(process.argv.slice(2)));
