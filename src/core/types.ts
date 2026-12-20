import { z } from 'zod';

export const SCHEMA_VERSION = 1;

export const StatusSchema = z.enum(['pending', 'passed', 'failed', 'blocked', 'skipped']);
export type Status = z.infer<typeof StatusSchema>;
export type TerminalStatus = Exclude<Status, 'pending'>;
export const TERMINAL_STATUSES: readonly TerminalStatus[] = ['passed', 'failed', 'blocked', 'skipped'];

export const RunStatusSchema = z.enum(['pending', 'in-progress', 'completed']);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const TuiThemeSchema = z.enum([
  'dark',
  'light',
  'high-contrast',
  'colourblind-safe',
  'solarized-dark',
  'solarized-light',
  'nord',
  'dracula',
  'catppuccin',
]);
export type TuiThemeName = z.infer<typeof TuiThemeSchema>;

export const ConfigSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  confirmCommands: z.boolean(),
  commandTimeoutMs: z.number().int().positive(),
  maxOutputChars: z.number().int().positive(),
  // Optional TUI display settings; absent means: dark theme, truncated detail
  // text, compact layout decided by terminal size. Older config files without
  // these keys stay valid.
  tuiTheme: TuiThemeSchema.optional(),
  tuiWrap: z.boolean().optional(),
  tuiCompact: z.boolean().optional(),
});
export type ProjectConfig = z.infer<typeof ConfigSchema>;

export const DEFAULT_CONFIG: ProjectConfig = {
  schemaVersion: SCHEMA_VERSION,
  confirmCommands: true,
  commandTimeoutMs: 120000,
  maxOutputChars: 8000,
};

export const CaseStepSchema = z.object({
  id: z.string().min(1),
  action: z.string().min(1),
  expected: z.string().optional(),
  command: z.string().min(1).optional(),
});
export type CaseStep = z.infer<typeof CaseStepSchema>;

const CaseStepInputSchema = z.object({
  id: z.string().min(1).optional(),
  action: z.string().min(1),
  expected: z.string().optional(),
  command: z.string().min(1).optional(),
});
export type CaseStepInput = z.infer<typeof CaseStepInputSchema>;

/** One setup item in a precondition checklist (AL-14). Ids are assigned p1, p2, ... when omitted, like step ids. */
export const PreconditionItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
});
export type PreconditionItem = z.infer<typeof PreconditionItemSchema>;

const PreconditionItemInputSchema = z.union([
  z.string().min(1),
  z.object({ id: z.string().min(1).optional(), text: z.string().min(1) }),
]);
export type PreconditionItemInput = z.infer<typeof PreconditionItemInputSchema>;

/** Accepted precondition input: a legacy free-text string, plain texts, or {id?, text} items. */
export type PreconditionInput = string | PreconditionItemInput[];

/** One recorded check of a precondition item in a run: presence in the checks record means checked. */
export const PreconditionCheckSchema = z.object({
  checkedBy: z.string(),
  checkedAt: z.string().min(1),
});
export type PreconditionCheck = z.infer<typeof PreconditionCheckSchema>;

/**
 * Normalize any accepted precondition input to stored {id, text} items.
 * A single string becomes one item (p1) - the migration path for legacy
 * free-text preconditions. An empty list means no preconditions.
 */
export function normalizePreconditions(input: PreconditionInput | undefined): PreconditionItem[] | undefined {
  if (input === undefined) return undefined;
  const list = typeof input === 'string' ? [input] : input;
  if (list.length === 0) return undefined;
  const seen = new Set<string>();
  return list.map((item, index) => {
    const id = typeof item === 'string' ? `p${index + 1}` : (item.id ?? `p${index + 1}`);
    const text = typeof item === 'string' ? item : item.text;
    if (seen.has(id)) throw new Error(`Duplicate precondition id "${id}"`);
    seen.add(id);
    return { id, text };
  });
}

export const CreateCaseInputSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).optional(),
  id: z.string().min(1).optional(),
  title: z.string().min(1),
  suite: z.string().min(1).default('default'),
  tags: z.array(z.string()).default([]),
  preconditions: z.union([z.string().min(1), z.array(PreconditionItemInputSchema)]).optional(),
  steps: z.array(CaseStepInputSchema).min(1),
});
export type CreateCaseInput = z.infer<typeof CreateCaseInputSchema>;

export const TestCaseSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  suite: z.string().min(1),
  tags: z.array(z.string()),
  // Stored form is always the item list; the store normalizes legacy
  // free-text/string-list files to items before parsing (AL-14).
  preconditions: z.array(PreconditionItemSchema).min(1).optional(),
  steps: z.array(CaseStepSchema).min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type TestCase = z.infer<typeof TestCaseSchema>;

export const ExecutionTimingSchema = z.object({
  startedAt: z.string().min(1),
  finishedAt: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
});
export type ExecutionTiming = z.infer<typeof ExecutionTimingSchema>;

export const CommandRunSchema = z.object({
  command: z.string().min(1),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  timedOut: z.boolean(),
  outputTruncated: z.boolean(),
  output: z.string(),
  confirmed: z.boolean(),
  ranAt: z.string().min(1),
});
export type CommandRun = z.infer<typeof CommandRunSchema>;

export const StepExecutionSchema = z.object({
  status: StatusSchema,
  note: z.string(),
  updatedAt: z.string().optional(),
  timing: ExecutionTimingSchema.optional(),
  commandRun: CommandRunSchema.optional(),
});
export type StepExecution = z.infer<typeof StepExecutionSchema>;

export const CaseExecutionSchema = z.object({
  note: z.string(),
  executor: z.string(),
  timing: ExecutionTimingSchema.optional(),
  steps: z.record(z.string(), StepExecutionSchema),
  // Checked-off case preconditions in this run, keyed by precondition id (AL-14).
  preconditions: z.record(z.string(), PreconditionCheckSchema).optional(),
});
export type CaseExecution = z.infer<typeof CaseExecutionSchema>;

export const RunCaseSnapshotSchema = z.object({
  caseId: z.string().min(1),
  titleSnapshot: z.string().min(1),
  suite: z.string().min(1),
  tags: z.array(z.string()),
  preconditions: z.array(PreconditionItemSchema).min(1).optional(),
  steps: z.array(CaseStepSchema).min(1),
});
export type RunCaseSnapshot = z.infer<typeof RunCaseSnapshotSchema>;

export const RunCommentKindSchema = z.enum(['comment', 'question', 'issue']);
export type RunCommentKind = z.infer<typeof RunCommentKindSchema>;

/** A stored note on a run, optionally anchored to a case or step. A reply carries replyTo and inherits the anchor. */
export const RunCommentSchema = z.object({
  id: z.string().min(1),
  kind: RunCommentKindSchema,
  text: z.string().min(1),
  author: z.string(),
  createdAt: z.string().min(1),
  caseId: z.string().min(1).optional(),
  stepId: z.string().min(1).optional(),
  replyTo: z.string().min(1).optional(),
  resolved: z.boolean(),
});
export type RunComment = z.infer<typeof RunCommentSchema>;

export const RunSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  status: RunStatusSchema,
  createdAt: z.string().min(1),
  finishedAt: z.string().nullable(),
  timing: ExecutionTimingSchema.optional(),
  baseCommit: z.string().nullable(),
  // Optional run-level setup checklist captured at creation (AL-14), and the
  // checks recorded against it, keyed by precondition id.
  preconditions: z.array(PreconditionItemSchema).min(1).optional(),
  preconditionChecks: z.record(z.string(), PreconditionCheckSchema).optional(),
  cases: z.array(RunCaseSnapshotSchema).min(1),
  executions: z.record(z.string(), CaseExecutionSchema),
  comments: z.array(RunCommentSchema).optional(),
  // Set by a UI's "send to agent" action; a listening agent wakes when it changes.
  agentRequestedAt: z.string().optional(),
});
export type TestRun = z.infer<typeof RunSchema>;
