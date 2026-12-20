#!/usr/bin/env node
import { Command } from 'commander';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { CaseManager, deriveCaseStatus, formatDurationMs, formatStepProgress, summarizeRun, type RunSummary } from '../core/manager.js';
import { rememberProject } from '../core/projects.js';
import { INSTALL_COMMAND, checkForUpdate } from '../core/update.js';
import type { ExecutionTiming, Status, TestRun } from '../core/types.js';

const TERMINAL_CHOICES = ['passed', 'failed', 'blocked', 'skipped'] as const;
const STATUS_CHOICES = [...TERMINAL_CHOICES, 'pending'] as const;
type MarkStatus = (typeof TERMINAL_CHOICES)[number];
type AnyStatus = (typeof STATUS_CHOICES)[number];

function statusTag(status: Status): string {
  const labels: Record<Status, string> = { pending: 'PEND', passed: 'PASS', failed: 'FAIL', blocked: 'BLOCK', skipped: 'SKIP' };
  return `[${labels[status]}]`;
}

function timingLabel(timing: ExecutionTiming | undefined): string | null {
  if (!timing) return null;
  if (timing.finishedAt === null || timing.durationMs === null) return `running since ${timing.startedAt}`;
  return `${formatDurationMs(timing.durationMs)} (${timing.startedAt} -> ${timing.finishedAt})`;
}

/**
 * Step progress (AL-24) for one CLI line: the bar widens with the space left
 * on the line (4-20 cells), the fraction always survives. Piped output has no
 * columns, so it falls back to 80.
 */
function stepProgress(summary: RunSummary, usedChars: number): string {
  const width = process.stdout.columns ?? 80;
  const fraction = formatStepProgress(summary.terminalSteps, summary.totalSteps, 0);
  const barCells = Math.max(4, Math.min(20, width - usedChars - fraction.length - 2));
  return formatStepProgress(summary.terminalSteps, summary.totalSteps, barCells);
}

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

async function askConfirm(command: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  // On stdin EOF the question callback never fires; treat close as a decline
  // instead of letting the process exit silently with a pending promise.
  return new Promise<boolean>((resolvePromise) => {
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      rl.close();
      resolvePromise(value);
    };
    rl.on('close', () => finish(false));
    void rl.question(`Run command: ${command}\nRun it? [y/N] `).then((answer) => {
      finish(['y', 'yes'].includes(answer.trim().toLowerCase()));
    });
  });
}

function readVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function readInputFile(path: string): unknown {
  const text = path === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(path), 'utf8');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Input file ${path} is not valid JSON`);
  }
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

const program = new Command();
program
  .name('casemanager')
  .description('Console test case / test run manager (committable JSON, CLI + MCP + TUI + web)')
  .version(readVersion())
  .option('--project <path>', 'project root containing .casemanager/ (overrides CASEMANAGER_PROJECT and walk-up discovery)');

function getManager(): CaseManager {
  const manager = CaseManager.open({ project: program.opts<{ project?: string }>().project });
  // Every CLI-opened project joins the user-level registry the TUI picker
  // browses. Best-effort: a read-only home folder must not break the command.
  try {
    rememberProject(manager.projectRoot);
  } catch {
    // Registry is a convenience listing only; the command still works.
  }
  return manager;
}

program
  .command('init')
  .argument('[path]', 'target project folder (default: --project or the current directory)')
  .description('Create .casemanager/ with a default config and one sample case')
  .action((pathArg: string | undefined) => {
    const target = resolve(pathArg ?? program.opts<{ project?: string }>().project ?? process.cwd());
    const { sampleCase } = CaseManager.initProject(target);
    try {
      rememberProject(target);
    } catch {
      // Registry is a convenience listing only; init still succeeded.
    }
    console.log(`Initialized ${join(target, '.casemanager')}`);
    console.log(`Sample case: ${sampleCase.id} (${join(target, '.casemanager', 'cases', `${sampleCase.id}.json`)})`);
    console.log('Warning: step command output is stored in these JSON files - never run a step that prints secrets.');
  });

const caseCmd = program.command('case').description('Manage test cases');

caseCmd
  .command('list')
  .description('List test cases')
  .option('--suite <name>', 'only cases in this suite')
  .option('--tag <tag>', 'only cases carrying this tag')
  .option('--search <text>', 'substring search over id, title, suite, tags and step actions')
  .option('--json', 'machine-readable output')
  .action((opts: { suite?: string; tag?: string; search?: string; json?: boolean }) => {
    const cases = getManager().listCases({ suite: opts.suite, tag: opts.tag, search: opts.search });
    if (opts.json) {
      console.log(JSON.stringify(cases, null, 2));
      return;
    }
    if (cases.length === 0) {
      console.log('No cases found.');
      return;
    }
    for (const c of cases) {
      console.log(`${c.id}  [${c.suite}]${c.tags.length ? ` (${c.tags.join(', ')})` : ''}  ${c.title} - ${c.steps.length} step(s)`);
    }
  });

caseCmd
  .command('show')
  .argument('<id>', 'case id')
  .description('Show one test case in full')
  .option('--json', 'machine-readable output')
  .action((id: string, opts: { json?: boolean }) => {
    const testCase = getManager().getCase(id);
    if (opts.json) {
      console.log(JSON.stringify(testCase, null, 2));
      return;
    }
    console.log(`${testCase.id} - ${testCase.title}`);
    console.log(`Suite: ${testCase.suite}${testCase.tags.length ? `  Tags: ${testCase.tags.join(', ')}` : ''}`);
    if (testCase.preconditions?.length) {
      console.log('Preconditions:');
      for (const p of testCase.preconditions) console.log(`  - ${p.id}: ${p.text}`);
    }
    testCase.steps.forEach((s, i) => {
      console.log(`  ${i + 1}. [${s.id}] ${s.action}`);
      if (s.expected) console.log(`     expected: ${s.expected}`);
      if (s.command) console.log(`     command:  ${s.command}`);
    });
  });

caseCmd
  .command('create')
  .description('Create a test case from a JSON file (canonical) or from flags')
  .option('--file <path>', 'case JSON file, or - for stdin')
  .option('--title <title>', 'case title')
  .option('--suite <name>', 'suite (default: default)')
  .option('--tag <tag>', 'tag (repeatable)', collect, [] as string[])
  .option('--precondition <text>', 'precondition setup item (repeatable; each becomes one checkable item)', collect, [] as string[])
  .option('--step <action>', 'step action (repeatable)', collect, [] as string[])
  .option('--json', 'machine-readable output')
  .action((opts: { file?: string; title?: string; suite?: string; tag: string[]; precondition: string[]; step: string[]; json?: boolean }) => {
    const manager = getManager();
    let input: unknown;
    if (opts.file) {
      input = readInputFile(opts.file);
    } else {
      if (!opts.title) throw new Error('case create needs --file <case.json|-> or --title "..." with at least one --step');
      if (opts.step.length === 0) throw new Error('case create with flags needs at least one --step "<action>"');
      input = {
        title: opts.title,
        ...(opts.suite ? { suite: opts.suite } : {}),
        ...(opts.tag.length ? { tags: opts.tag } : {}),
        ...(opts.precondition.length ? { preconditions: opts.precondition } : {}),
        steps: opts.step.map((action) => ({ action })),
      };
    }
    const created = manager.createCase(input);
    if (opts.json) console.log(JSON.stringify(created, null, 2));
    else console.log(`Created case ${created.id} - ${created.title}`);
  });

caseCmd
  .command('update')
  .argument('<id>', 'case id')
  .description('Replace a case from a JSON file (id and createdAt are preserved)')
  .requiredOption('--file <path>', 'case JSON file, or - for stdin')
  .option('--json', 'machine-readable output')
  .action((id: string, opts: { file: string; json?: boolean }) => {
    const updated = getManager().updateCase(id, readInputFile(opts.file));
    if (opts.json) console.log(JSON.stringify(updated, null, 2));
    else console.log(`Updated case ${updated.id} - ${updated.title}`);
  });

caseCmd
  .command('delete')
  .argument('<id>', 'case id')
  .description('Delete a case file (existing runs keep their snapshot)')
  .option('--yes', 'confirm the deletion')
  .action((id: string, opts: { yes?: boolean }) => {
    if (!opts.yes) throw new Error(`Refusing to delete case "${id}" without --yes`);
    getManager().deleteCase(id);
    console.log(`Deleted case ${id}`);
  });

const runCmd = program.command('run').description('Manage test runs and executions');

runCmd
  .command('create')
  .description('Create a run, snapshotting the selected cases (default: all cases in the project)')
  .option('--title <title>', 'run title')
  .option('--suite <name>', 'only cases in this suite')
  .option('--tag <tag>', 'only cases carrying this tag (repeatable)', collect, [] as string[])
  .option('--case <id...>', 'explicit case ids (space separated)')
  .option('--precondition <text>', 'run-level setup precondition (repeatable; step commands stay gated until checked)', collect, [] as string[])
  .option('--json', 'machine-readable output')
  .action((opts: { title?: string; suite?: string; tag: string[]; case?: string[]; precondition: string[]; json?: boolean }) => {
    const run = getManager().createRun({
      title: opts.title,
      caseIds: opts.case,
      suite: opts.suite,
      tags: opts.tag.length ? opts.tag : undefined,
      preconditions: opts.precondition.length ? opts.precondition : undefined,
    });
    if (opts.json) console.log(JSON.stringify(run, null, 2));
    else console.log(`Created run ${run.id} - ${run.title} (${run.cases.length} case(s))`);
  });

runCmd
  .command('duplicate')
  .argument('<runId>', 'run id to duplicate')
  .description('Duplicate a run: new pending run with the same case snapshots, no executions carried over')
  .option('--title <title>', 'title for the copy (default: "<source title> (copy)")')
  .option('--json', 'machine-readable output')
  .action((runId: string, opts: { title?: string; json?: boolean }) => {
    const copy = getManager().duplicateRun(runId, { title: opts.title });
    if (opts.json) console.log(JSON.stringify(copy, null, 2));
    else console.log(`Duplicated run ${runId} as ${copy.id} - ${copy.title} (${copy.cases.length} case(s))`);
  });

runCmd
  .command('list')
  .description('List runs, newest first')
  .option('--json', 'machine-readable output')
  .action((opts: { json?: boolean }) => {
    const runs = getManager().listRuns().map(summarizeRun);
    if (opts.json) {
      console.log(JSON.stringify(runs, null, 2));
      return;
    }
    if (runs.length === 0) {
      console.log('No runs yet. Create one with: casemanager run create');
      return;
    }
    for (const s of runs) {
      const c = s.counts;
      const line = `${s.runId}  [${s.status}]  ${s.title}  -  ${s.totalCases} case(s): ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending`;
      // Completed runs carry no step progress (AL-24): their counts say it all.
      console.log(s.status === 'completed' ? line : `${line}  ${stepProgress(s, line.length)}`);
    }
  });

runCmd
  .command('show')
  .argument('<runId>', 'run id')
  .description('Show a run with per-case derived statuses')
  .option('--json', 'machine-readable output')
  .action((runId: string, opts: { json?: boolean }) => {
    const run = getManager().getRun(runId);
    if (opts.json) {
      console.log(JSON.stringify(detailedRun(run), null, 2));
      return;
    }
    const summary = summarizeRun(run);
    const runTiming = timingLabel(run.timing);
    console.log(`Run ${run.id} - ${run.title}`);
    console.log(
      `Status: ${run.status}  Created: ${run.createdAt}${run.finishedAt ? `  Finished: ${run.finishedAt}` : ''}${runTiming ? `  Time: ${runTiming}` : ''}${run.baseCommit ? `  Base commit: ${run.baseCommit}` : ''}`,
    );
    if (run.status !== 'completed') {
      console.log(`Steps: ${stepProgress(summary, 'Steps: '.length)}`);
    }
    if (run.preconditions?.length) {
      console.log('Run setup preconditions:');
      for (const p of run.preconditions) {
        const check = run.preconditionChecks?.[p.id];
        console.log(`  ${check ? '[x]' : '[ ]'} ${p.id} ${p.text}${check ? ` (checked by ${check.checkedBy || '?'} at ${check.checkedAt})` : ''}`);
      }
    }
    for (const snap of run.cases) {
      const derived = deriveCaseStatus(snap.steps, run.executions[snap.caseId]);
      const snapPre = snap.preconditions ?? [];
      const execution = run.executions[snap.caseId];
      const preSuffix = snapPre.length
        ? ` - preconditions ${snapPre.filter((p) => execution?.preconditions?.[p.id]).length}/${snapPre.length} checked`
        : '';
      const caseTiming = timingLabel(execution?.timing);
      console.log(`  ${statusTag(derived)} ${snap.caseId} - ${snap.titleSnapshot}${preSuffix}${caseTiming ? ` - time ${caseTiming}` : ''}`);
      for (const step of snap.steps) {
        const stepTiming = timingLabel(execution?.steps[step.id]?.timing);
        if (stepTiming) console.log(`      ${step.id}: ${stepTiming}`);
      }
    }
    const c = summary.counts;
    console.log(`Summary: ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending (of ${summary.totalCases})`);
  });

runCmd
  .command('stats')
  .description('Statistics over runs (totals, terminal pass rates, per-case tallies with flaky flags); --since keeps only runs created at or after a commit')
  .option('--since <sha>', 'only runs whose baseCommit is this commit or a descendant of it in git history')
  .option('--json', 'machine-readable output')
  .action((opts: { since?: string; json?: boolean }) => {
    const stats = getManager().getRunStatistics({ sinceCommit: opts.since });
    if (opts.json) {
      console.log(JSON.stringify(stats, null, 2));
      return;
    }
    const fmtRate = (rate: number | null, terminal: number): string =>
      rate === null ? 'n/a (no terminal results)' : `${Math.round(rate * 1000) / 10}% of ${terminal} terminal`;
    const fmtCounts = (label: string, c: typeof stats.cases): string =>
      `${label}: ${c.total} total - ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending (pass rate ${fmtRate(c.passRate, c.terminal)})`;
    console.log(`Run statistics (${stats.sinceCommit ? `since ${stats.sinceCommit}` : 'all runs'})`);
    const e = stats.excluded;
    console.log(
      `Runs: ${stats.runsInScope} in scope of ${stats.totalRuns} total` +
        (stats.sinceCommit
          ? ` (excluded: ${e.noBaseCommit} no base commit, ${e.unresolvableBaseCommit} unresolvable base commit, ${e.notDescendant} before commit)`
          : ''),
    );
    console.log(
      `Runs by status: ${stats.runsByStatus.completed} completed, ${stats.runsByStatus['in-progress']} in-progress, ${stats.runsByStatus.pending} pending`,
    );
    console.log(fmtCounts('Cases', stats.cases));
    console.log(fmtCounts('Steps', stats.steps));
    const fmtTiming = (label: string, t: typeof stats.timing.runs): string =>
      `${label}: ${t.samples === 0 ? 'no timed samples' : `avg ${formatDurationMs(t.averageMs ?? 0)}, min ${formatDurationMs(t.minMs ?? 0)}, max ${formatDurationMs(t.maxMs ?? 0)}, total ${formatDurationMs(t.totalMs)} over ${t.samples} sample(s)`}`;
    console.log(fmtTiming('Timing runs', stats.timing.runs));
    console.log(fmtTiming('Timing cases', stats.timing.cases));
    console.log(fmtTiming('Timing steps', stats.timing.steps));
    if (stats.perCase.length === 0) {
      console.log('Per case: none');
      return;
    }
    console.log('Per case:');
    for (const c of stats.perCase) {
      const timingSuffix =
        c.timing.samples > 0
          ? ` - timing avg ${formatDurationMs(c.timing.averageMs ?? 0)}${c.timing.lastDurationMs !== null ? `, last ${formatDurationMs(c.timing.lastDurationMs)}` : ''}`
          : '';
      console.log(
        `  ${c.caseId} - ${c.title} [${c.suite}] - ${c.appearances} run(s): ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending - last ${c.lastStatus} in ${c.lastRunId}${c.flaky ? ' - FLAKY' : ''}${timingSuffix}`,
      );
    }
  });

runCmd
  .command('finish')
  .argument('<runId>', 'run id')
  .description('Mark a run completed (recording a result afterwards reopens it)')
  .action((runId: string) => {
    const run = getManager().finishRun(runId);
    console.log(`Finished run ${run.id} - ${run.title}`);
  });

const timingCmd = program.command('timing').description('Start or stop execution timers for a run, case or step (marks and commands start/stop them automatically)');

function resolveTimingTarget(runId: string, opts: { case?: string; step?: string }): { caseId?: string; stepId?: string } {
  if (opts.step && !opts.case) throw new Error('--step requires --case');
  return { caseId: opts.case, stepId: opts.step };
}

timingCmd
  .command('start')
  .argument('<runId>', 'run id')
  .description('Start (or restart) the timer for the run, a case (--case) or a step (--case and --step)')
  .option('--case <caseId>', 'case in the run')
  .option('--step <stepId>', 'step in the case (requires --case)')
  .option('--json', 'machine-readable output (the updated run, detailed)')
  .action((runId: string, opts: { case?: string; step?: string; json?: boolean }) => {
    const { caseId, stepId } = resolveTimingTarget(runId, opts);
    const manager = getManager();
    const updated = stepId
      ? manager.startStepTiming(runId, caseId!, stepId)
      : caseId
        ? manager.startCaseTiming(runId, caseId)
        : manager.startRunTiming(runId);
    if (opts.json) {
      console.log(JSON.stringify(detailedRun(updated), null, 2));
      return;
    }
    const scope = stepId ? `step ${stepId} of case ${caseId}` : caseId ? `case ${caseId}` : `run ${runId}`;
    console.log(`Started timing for ${scope} in run ${runId}`);
  });

timingCmd
  .command('stop')
  .argument('<runId>', 'run id')
  .description('Stop the timer for the run, a case (--case) or a step (--case and --step)')
  .option('--case <caseId>', 'case in the run')
  .option('--step <stepId>', 'step in the case (requires --case)')
  .option('--json', 'machine-readable output (the updated run, detailed)')
  .action((runId: string, opts: { case?: string; step?: string; json?: boolean }) => {
    const { caseId, stepId } = resolveTimingTarget(runId, opts);
    const manager = getManager();
    const updated = stepId
      ? manager.stopStepTiming(runId, caseId!, stepId)
      : caseId
        ? manager.stopCaseTiming(runId, caseId)
        : manager.stopRunTiming(runId);
    if (opts.json) {
      console.log(JSON.stringify(detailedRun(updated), null, 2));
      return;
    }
    const scope = stepId ? `step ${stepId} of case ${caseId}` : caseId ? `case ${caseId}` : `run ${runId}`;
    console.log(`Stopped timing for ${scope} in run ${runId}`);
  });

program
  .command('execute')
  .argument('<runId>', 'run id')
  .argument('<caseId>', 'case id in the run')
  .argument('<stepId>', 'step id in the case')
  .description('Run a step command (confirmed), optionally marking the step afterwards')
  .option('--yes', 'skip the confirmation prompt')
  .option('--mark <status>', `mark the step afterwards with: ${TERMINAL_CHOICES.join(', ')}`)
  .option('--note <text>', 'note stored with the --mark result')
  .option('--executor <name>', 'executor name stored on the case execution')
  .action(async (runId: string, caseId: string, stepId: string, opts: { yes?: boolean; mark?: string; note?: string; executor?: string }) => {
    const manager = getManager();
    const preview = await manager.runStepCommand(runId, caseId, stepId, { confirm: false });
    if (preview.requiresConfirmation !== true) throw new Error('Unexpected preview result');
    let confirmed = opts.yes === true;
    if (!confirmed && manager.loadConfig().confirmCommands) {
      confirmed = await askConfirm(preview.command);
    } else if (!confirmed) {
      confirmed = true;
    }
    if (!confirmed) {
      console.log('Not run.');
      return;
    }
    const outcome = await manager.runStepCommand(runId, caseId, stepId, { confirm: true, executor: opts.executor });
    if (outcome.requiresConfirmation) throw new Error('Command was not confirmed');
    const { commandRun } = outcome;
    console.log(`$ ${commandRun.command}`);
    if (commandRun.output) console.log(commandRun.output);
    console.log(
      `exit=${commandRun.exitCode ?? 'null'} duration=${commandRun.durationMs}ms${commandRun.timedOut ? ' TIMED OUT' : ''}${commandRun.outputTruncated ? ' (output truncated)' : ''}`,
    );
    if (opts.mark) {
      if (!(TERMINAL_CHOICES as readonly string[]).includes(opts.mark)) {
        throw new Error(`Invalid --mark "${opts.mark}": expected one of ${TERMINAL_CHOICES.join(', ')}`);
      }
      manager.recordStepResult(runId, caseId, stepId, opts.mark as MarkStatus, { note: opts.note, executor: opts.executor });
      console.log(`Marked step ${stepId} of ${caseId} as ${opts.mark}`);
    }
    if (commandRun.timedOut || commandRun.exitCode !== 0) process.exitCode = 2;
  });

program
  .command('mark')
  .argument('<runId>', 'run id')
  .argument('<caseId>', 'case id in the run')
  .argument('[stepId]', 'step id (omit to mark the whole case)')
  .description('Record a step or case result')
  .requiredOption('--status <status>', `status: ${STATUS_CHOICES.join(', ')} (pending resets the step/case to unmarked)`)
  .option('--note <text>', 'note stored with the result')
  .option('--executor <name>', 'executor name stored on the case execution')
  .action((runId: string, caseId: string, stepId: string | undefined, opts: { status: string; note?: string; executor?: string }) => {
    if (!(STATUS_CHOICES as readonly string[]).includes(opts.status)) {
      throw new Error(`Invalid --status "${opts.status}": expected one of ${STATUS_CHOICES.join(', ')}`);
    }
    const manager = getManager();
    const status = opts.status as AnyStatus;
    if (stepId) {
      manager.recordStepResult(runId, caseId, stepId, status, { note: opts.note, executor: opts.executor });
      console.log(`Marked step ${stepId} of ${caseId} in run ${runId} as ${status}`);
    } else {
      manager.recordCaseResult(runId, caseId, status, { note: opts.note, executor: opts.executor });
      console.log(`Marked case ${caseId} in run ${runId} as ${status} (all steps)`);
    }
  });

const commentCmd = program.command('comment').description('Store comments and questions on a run');

commentCmd
  .command('add')
  .argument('<runId>', 'run id')
  .argument('<text>', 'comment text')
  .option('--question', 'store as a question (open until answered or resolved)')
  .option('--case <caseId>', 'anchor to a case in the run')
  .option('--step <stepId>', 'anchor to a step (needs --case)')
  .option('--reply-to <commentId>', 'answer a comment; replying to a question resolves it')
  .option('--author <name>', 'author name')
  .action((runId: string, text: string, opts: { question?: boolean; case?: string; step?: string; replyTo?: string; author?: string }) => {
    const run = getManager().addRunComment(runId, {
      text,
      kind: opts.question ? 'question' : 'comment',
      caseId: opts.case,
      stepId: opts.step,
      replyTo: opts.replyTo,
      author: opts.author,
    });
    console.log(`Added ${run.comments![run.comments!.length - 1]!.id} to run ${runId}`);
  });

commentCmd
  .command('resolve')
  .argument('<runId>', 'run id')
  .argument('<commentId>', 'comment id')
  .option('--reopen', 'reopen instead of resolving')
  .action((runId: string, commentId: string, opts: { reopen?: boolean }) => {
    getManager().setRunCommentResolved(runId, commentId, !opts.reopen);
    console.log(`${opts.reopen ? 'Reopened' : 'Resolved'} ${commentId} in run ${runId}`);
  });

commentCmd
  .command('list')
  .argument('<runId>', 'run id')
  .action((runId: string) => {
    const comments = getManager().getRun(runId).comments ?? [];
    if (comments.length === 0) console.log('No comments.');
    for (const c of comments) {
      const at = c.caseId ? ` [${c.caseId}${c.stepId ? `/${c.stepId}` : ''}]` : '';
      console.log(`${c.id} ${c.resolved ? 'resolved' : 'open'} ${c.kind}${at}${c.replyTo ? ` (reply to ${c.replyTo})` : ''} ${c.author || '-'}: ${c.text}`);
    }
  });

program
  .command('install-skill')
  .description('Install the casemanager agent skill into the AI coding tools found on this machine (Claude Code, OpenCode, Codex CLI, Cursor, Gemini CLI, GitHub Copilot CLI)')
  .option('--harness <list>', 'comma-separated tools to install for (claude, opencode, codex, cursor, gemini, copilot) or "all"; installs even if the tool is not detected')
  .option('--scope <scope>', 'user (each tool\'s own skills folder) or project (the tool\'s project folder, e.g. .claude/skills)', 'user')
  .option('--dir <path>', 'install into <path>/casemanager only, for any tool (overrides the other options)')
  .option('--list', 'show which tools were detected and where the skill would go; install nothing')
  .option('--keep', 'leave an installed skill that differs from this version untouched (default: replace it, saving the old copy as SKILL.md.bak)')
  .option('--force', 'accepted for compatibility; replacing is the default')
  .action(async (opts: { harness?: string; scope: string; dir?: string; list?: boolean; keep?: boolean; force?: boolean }) => {
    if (opts.scope !== 'user' && opts.scope !== 'project') throw new Error(`Invalid --scope "${opts.scope}": expected user or project`);
    const { HARNESSES, copySkill, isInstalled, skillTarget } = await import('../core/skills.js');
    const source = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills', 'casemanager', 'SKILL.md');
    if (!existsSync(source)) throw new Error(`Skill file not found at ${source} (this install does not ship it)`);
    const scope = opts.scope;
    const projectRoot = scope === 'project' && !opts.dir ? getManager().projectRoot : '';
    const report = (label: string, target: string) => {
      const status = copySkill(source, target, opts.keep === true);
      const text =
        status === 'installed' ? 'installed' : status === 'updated' ? 'updated (previous copy saved as SKILL.md.bak)' : status === 'up-to-date' ? 'already up to date' : 'kept - differs from this version (run without --keep to replace it)';
      console.log(`${label}: ${text} (${target})`);
    };
    if (opts.dir) {
      report('custom dir', join(resolve(opts.dir), 'casemanager', 'SKILL.md'));
    } else {
      const detected = HARNESSES.filter((h) => isInstalled(h));
      if (opts.list) {
        for (const h of HARNESSES) console.log(`${h.id.padEnd(9)} ${h.label.padEnd(20)} ${detected.includes(h) ? 'detected    ' : 'not detected'}  ${skillTarget(h, scope, projectRoot || process.cwd())}`);
        return;
      }
      let chosen = detected;
      if (opts.harness) {
        const ids = opts.harness.split(',').map((x) => x.trim()).filter(Boolean);
        chosen = ids.includes('all') ? [...HARNESSES] : ids.map((id) => {
          const h = HARNESSES.find((x) => x.id === id);
          if (!h) throw new Error(`Unknown --harness "${id}": expected ${HARNESSES.map((x) => x.id).join(', ')} or all`);
          return h;
        });
      }
      if (chosen.length === 0) {
        throw new Error('No supported AI coding tool detected (looked for ' + HARNESSES.map((h) => h.command).join(', ') + '). Name one with --harness <id>, or use --dir <path>. See --list.');
      }
      for (const h of chosen) report(h.label, skillTarget(h, scope, projectRoot));
    }
  });

program
  .command('listen')
  .argument('<runId>', 'run id')
  .description('Watch a run and print one line per event an agent should act on (new comments/replies, failed or blocked steps, "send to agent" requests, and when the last TUI/web session closes)')
  .option('--agent-name <name>', 'author/executor name the agent uses; its own changes never wake it', 'claude')
  .option('--interval <ms>', 'check interval in milliseconds', '1000')
  .option('--start-timeout <seconds>', 'give up if no TUI/web session appears within this many seconds', '120')
  .option('--no-session-check', 'do not wait for or react to TUI/web sessions; listen until killed')
  .action(async (runId: string, opts: { agentName: string; interval: string; startTimeout: string; sessionCheck: boolean }) => {
    const manager = getManager();
    const { detectAgentEvents, pendingAgentItems } = await import('../core/listen.js');
    const { liveSessions } = await import('../core/sessions.js');
    const interval = Math.max(50, Number(opts.interval) || 1000);
    const startTimeoutMs = Math.max(0, Number(opts.startTimeout) || 120) * 1000;
    let prev = manager.getRun(runId);
    const startedAt = Date.now();
    let sessionSeen = false;
    console.log(`LISTENING run ${runId} (agent name "${opts.agentName}", every ${interval}ms)`);
    for (const line of pendingAgentItems(prev, opts.agentName)) console.log(line);
    for (;;) {
      await new Promise((r) => setTimeout(r, interval));
      try {
        const next = manager.getRun(runId);
        for (const line of detectAgentEvents(prev, next, opts.agentName)) console.log(line);
        prev = next;
      } catch {
        // a run file caught mid-write: try again on the next tick
      }
      if (!opts.sessionCheck) continue;
      if (liveSessions(manager.projectRoot).length > 0) {
        sessionSeen = true;
      } else if (sessionSeen) {
        console.log(`SESSION-ENDED all TUI/web sessions closed - final pass: casemanager handoff ${runId}`);
        return;
      } else if (Date.now() - startedAt > startTimeoutMs) {
        console.log(`NO-SESSION no TUI/web session started within ${Math.round(startTimeoutMs / 1000)}s`);
        return;
      }
    }
  });

program
  .command('handoff')
  .argument('<runId>', 'run id')
  .description('Print a ready-to-paste prompt that hands the run to an agent (answer comments, fix failures, or conclude)')
  .action((runId: string) => {
    console.log(getManager().buildAgentHandoff(runId));
  });

program
  .command('check-precondition')
  .argument('<runId>', 'run id')
  .argument('<preconditionId>', 'precondition id (p1, p2, ... or a custom id from the case/run)')
  .description('Check a precondition in a run (or clear the check with --uncheck); step commands stay gated until run-level and case preconditions are all checked')
  .option('--case <caseId>', 'case-level precondition of this case in the run (omit for a run-level precondition)')
  .option('--uncheck', 'clear the check instead of setting it')
  .option('--executor <name>', 'who is checking it (stored on the check record)')
  .option('--json', 'machine-readable output (the updated run, detailed)')
  .action((runId: string, preconditionId: string, opts: { case?: string; uncheck?: boolean; executor?: string; json?: boolean }) => {
    const manager = getManager();
    const checked = opts.uncheck !== true;
    const updated = opts.case
      ? manager.setCasePreconditionChecked(runId, opts.case, preconditionId, checked, { executor: opts.executor })
      : manager.setRunPreconditionChecked(runId, preconditionId, checked, { executor: opts.executor });
    if (opts.json) {
      console.log(JSON.stringify(detailedRun(updated), null, 2));
      return;
    }
    const scope = opts.case ? `case precondition ${preconditionId} of ${opts.case}` : `run-level precondition ${preconditionId}`;
    console.log(`${checked ? 'Checked' : 'Unchecked'} ${scope} in run ${runId}`);
  });

program
  .command('watch')
  .argument('<runId>', 'run id to wait for')
  .description('Wait until a run completes, then print its summary as JSON and exit 0 (exit 2 on timeout)')
  .option('--timeout <seconds>', 'give up after this many seconds (default: wait forever)')
  .action(async (runId: string, opts: { timeout?: string }) => {
    const timeoutSec = opts.timeout === undefined ? 0 : Number(opts.timeout);
    if (!Number.isFinite(timeoutSec) || timeoutSec < 0) {
      throw new Error(`Invalid --timeout "${opts.timeout}": expected non-negative seconds`);
    }
    try {
      const { summary } = await getManager().waitForRunCompletion(runId, { timeoutMs: Math.round(timeoutSec * 1000) });
      console.log(JSON.stringify(summary, null, 2));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = 2;
        return;
      }
      throw err;
    }
  });

program
  .command('check-update')
  .description('Check npm for a newer version and print the install command if one is available (never auto-installs)')
  .option('--json', 'machine-readable output')
  .action(async (opts: { json?: boolean }) => {
    const result = await checkForUpdate({ force: true });
    if (result.error && result.latestVersion === null) {
      throw new Error(`Could not check for updates: ${result.error}`);
    }
    if (result.error) {
      console.error(`Warning: ${result.error} - showing the last cached check result.`);
    }
    if (opts.json) {
      console.log(JSON.stringify({ ...result, installCommand: INSTALL_COMMAND }, null, 2));
      return;
    }
    if (result.updateAvailable && result.latestVersion) {
      console.log(`Update available: ${result.latestVersion} (current ${result.currentVersion})`);
      console.log(`Install: ${INSTALL_COMMAND}`);
    } else {
      console.log(`You're up to date (${result.currentVersion}).`);
    }
  });

program
  .command('summary')
  .description('Project totals: cases by suite, runs, last run result')
  .option('--json', 'machine-readable output')
  .action((opts: { json?: boolean }) => {
    const summary = getManager().getSummary();
    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }
    console.log(`Project: ${summary.projectRoot}`);
    console.log(`Cases: ${summary.totalCases} (${Object.entries(summary.suites).map(([s, n]) => `${s}: ${n}`).join(', ') || 'none'})`);
    console.log(`Runs: ${summary.totalRuns}`);
    if (summary.lastRun) {
      const c = summary.lastRun.counts;
      console.log(`Last run ${summary.lastRun.runId} [${summary.lastRun.status}]: ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ${c.skipped} skipped, ${c.pending} pending`);
    }
  });

program
  .command('web')
  .description('Serve the web UI (all TUI operations) on http://127.0.0.1 by default')
  .option('--port <n>', 'port to listen on (default: 3000; 0 = ephemeral)')
  .option('--host <addr>', 'interface to bind (default: 127.0.0.1, this machine only)')
  .action(async (opts: { port?: string; host?: string }) => {
    const port = opts.port === undefined ? undefined : Number(opts.port);
    if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) {
      throw new Error(`Invalid --port "${opts.port}": expected an integer between 0 and 65535`);
    }
    const { serveWeb } = await import('../web/server.js');
    const manager = getManager();
    const { registerSession } = await import('../core/sessions.js');
    registerSession(manager.projectRoot, 'web');
    await serveWeb(manager, { port, host: opts.host });
  });

program
  .command('tui')
  .description('Open the terminal UI: browse runs/cases, run step commands, mark results')
  .option('--run <runId>', 'open this run directly')
  .option('--theme <name>', 'TUI theme: dark (default), light, high-contrast, colourblind-safe, solarized-dark, solarized-light, nord, dracula or catppuccin (overrides CASEMANAGER_TUI_THEME and config tuiTheme; t cycles themes in the TUI)')
  .action(async (opts: { run?: string; theme?: string }) => {
    const { parseThemeName } = await import('../tui/theme.js');
    for (const [source, value] of [
      ['--theme', opts.theme],
      ['CASEMANAGER_TUI_THEME', process.env.CASEMANAGER_TUI_THEME],
    ] as const) {
      if (value !== undefined && !parseThemeName(value)) {
        throw new Error(`Invalid ${source} value "${value}": use dark, light, high-contrast, colourblind-safe, solarized-dark, solarized-light, nord, dracula or catppuccin`);
      }
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error('The TUI needs a real terminal (stdin/stdout is not a TTY). Use the CLI commands instead: casemanager case list, casemanager run show <runId>, casemanager mark ..., casemanager execute ...');
    }
    // Launched outside any project (and with no explicit --project): start
    // with no active project and land on the project picker, so one TUI
    // instance can browse every remembered project. An explicit --project
    // (flag or CASEMANAGER_PROJECT) or --run keeps the old fail-fast error.
    let manager: CaseManager | null = null;
    try {
      manager = getManager();
    } catch (err) {
      const explicit = program.opts<{ project?: string }>().project ?? process.env.CASEMANAGER_PROJECT;
      if (explicit || opts.run) throw err;
      manager = null;
    }
    if (manager) {
      const { registerSession } = await import('../core/sessions.js');
      registerSession(manager.projectRoot, 'tui');
    }
    const { startTui } = await import('../tui/app.js');
    await startTui(manager, { runId: opts.run, theme: opts.theme });
  });

program
  .command('mcp')
  .description('Start the MCP server on stdio (equivalent to the casemanager-mcp bin)')
  .action(async () => {
    const { startMcpServer } = await import('../mcp/server.js');
    startMcpServer(program.opts<{ project?: string }>().project);
  });

program.parseAsync().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  // Not process.exit(): abrupt exit can crash on handles (e.g. an in-flight
  // fetch) that are still closing on Windows. Let the loop drain instead.
  process.exitCode = 1;
});
