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

export const CreateCaseInputSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).optional(),
  id: z.string().min(1).optional(),
  title: z.string().min(1),
  suite: z.string().min(1).default('default'),
  tags: z.array(z.string()).default([]),
  preconditions: z.string().optional(),
  steps: z.array(CaseStepInputSchema).min(1),
});
export type CreateCaseInput = z.infer<typeof CreateCaseInputSchema>;

export const TestCaseSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  suite: z.string().min(1),
  tags: z.array(z.string()),
  preconditions: z.string().optional(),
  steps: z.array(CaseStepSchema).min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type TestCase = z.infer<typeof TestCaseSchema>;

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
  commandRun: CommandRunSchema.optional(),
});
export type StepExecution = z.infer<typeof StepExecutionSchema>;

export const CaseExecutionSchema = z.object({
  note: z.string(),
  executor: z.string(),
  steps: z.record(z.string(), StepExecutionSchema),
});
export type CaseExecution = z.infer<typeof CaseExecutionSchema>;

export const RunCaseSnapshotSchema = z.object({
  caseId: z.string().min(1),
  titleSnapshot: z.string().min(1),
  suite: z.string().min(1),
  tags: z.array(z.string()),
  steps: z.array(CaseStepSchema).min(1),
});
export type RunCaseSnapshot = z.infer<typeof RunCaseSnapshotSchema>;

export const RunSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  title: z.string().min(1),
  status: RunStatusSchema,
  createdAt: z.string().min(1),
  finishedAt: z.string().nullable(),
  baseCommit: z.string().nullable(),
  cases: z.array(RunCaseSnapshotSchema).min(1),
  executions: z.record(z.string(), CaseExecutionSchema),
});
export type TestRun = z.infer<typeof RunSchema>;
