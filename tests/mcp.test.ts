import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CaseManager } from '../src/core/manager.ts';

const repoRoot = join(import.meta.dirname, '..');
const serverJs = join(repoRoot, 'dist', 'mcp', 'server.js');
const cliJs = join(repoRoot, 'dist', 'cli', 'main.js');

// Keep CLI runs out of the real user-level project registry.
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

interface JsonRpcResponse {
  jsonrpc: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

class McpClient {
  readonly notifications: JsonRpcResponse[] = [];
  private child: ChildProcess;
  private pending = new Map<number, { resolve: (r: JsonRpcResponse) => void; reject: (e: Error) => void }>();
  private nextId = 1;

  constructor(projectDir: string, serverPath: string = serverJs, opts: { omitProject?: boolean; cwd?: string } = {}) {
    const args = opts.omitProject ? [serverPath] : [serverPath, '--project', projectDir];
    this.child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: opts.cwd });
    const rl = createInterface({ input: this.child.stdout! });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      let msg: JsonRpcResponse;
      try {
        msg = JSON.parse(line) as JsonRpcResponse;
      } catch {
        throw new Error(`Non-JSON line on MCP stdout: ${line}`);
      }
      if (msg.method !== undefined && msg.id === undefined) {
        this.notifications.push(msg);
      }
      if (typeof msg.id === 'number') {
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter.resolve(msg);
        }
      }
    });
  }

  request(method: string, params: Record<string, unknown>): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP request ${method} timed out`)), 20000);
      this.pending.set(id, {
        resolve: (r) => {
          clearTimeout(timer);
          resolvePromise(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.child.stdin!.write(`${payload}\n`);
    });
  }

  notify(method: string): void {
    this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const res = await this.request('tools/call', { name, arguments: args });
    assert.equal(res.error, undefined, `tools/call ${name} returned a protocol error`);
    const result = res.result as { content?: Array<{ type: string; text?: string }>; isError?: boolean };
    const text = result.content?.[0]?.text;
    assert.equal(typeof text, 'string', `tools/call ${name} must return text content`);
    if (result.isError) throw new Error(`Tool ${name} error: ${text}`);
    return JSON.parse(text!) as unknown;
  }

  close(): void {
    this.child.stdin!.end();
    this.child.kill();
  }
}

test('MCP server over stdio: initialize, tools/list, and a full case-run-mark loop persisted to disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-'));
  const init = spawn(process.execPath, [cliJs, '--project', dir, 'init'], { encoding: 'utf8' });
  await new Promise<void>((resolvePromise, reject) => {
    init.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`cli init exited ${code}`))));
  });

  const client = new McpClient(dir);
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result, 'initialize must return a result');
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version: string };
    const serverInfo = (initRes.result as { serverInfo?: { version?: string } }).serverInfo;
    assert.equal(serverInfo?.version, pkg.version, 'initialize must report the package version, not a hard-coded one');
    client.notify('notifications/initialized');

    const listRes = await client.request('tools/list', {});
    const tools = (listRes.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    for (const expected of [
      'get_project_summary',
      'get_run_statistics',
      'get_runs_cases_summary',
      'list_cases',
      'get_case',
      'create_case',
      'update_case',
      'delete_case',
      'create_run',
      'list_runs',
      'get_run',
      'record_step_result',
      'record_case_result',
      'run_step_command',
      'set_precondition_checked',
      'finish_run',
      'delete_run',
      'start_timing',
      'stop_timing',
    ]) {
      assert.ok(tools.includes(expected), `tools/list must include ${expected}`);
    }
    // The two aggregate tools must point at each other, so an agent asked
    // for 'stats' lands on get_run_statistics, not the quick overview.
    const descriptions = new Map(
      (listRes.result as { tools: Array<{ name: string; description?: string }> }).tools.map((t) => [t.name, t.description ?? '']),
    );
    assert.match(descriptions.get('get_run_statistics') ?? '', /get_project_summary instead/);
    assert.match(descriptions.get('get_project_summary') ?? '', /get_run_statistics instead/);

    const created = (await client.callTool('create_case', {
      title: 'MCP case',
      suite: 'mcp',
      steps: [
        { action: 'Manual ping check' },
        { action: 'Run the ping command', expected: 'prints mcp-ran', command: `node -e "console.log('mcp-ran')"` },
      ],
    })) as { id: string };
    assert.equal(created.id, 'mcp-case');

    const listed = (await client.callTool('list_cases', { suite: 'mcp' })) as Array<{ id: string }>;
    assert.deepEqual(listed.map((c) => c.id), ['mcp-case']);

    const run = (await client.callTool('create_run', { title: 'MCP run', caseIds: ['mcp-case'] })) as { id: string; status: string };
    assert.equal(run.status, 'pending');

    const timingStarted = (await client.callTool('start_timing', {
      runId: run.id,
      caseId: 'mcp-case',
      stepId: 's1',
    })) as { timing: { finishedAt: string | null }; executions: Record<string, { steps: Record<string, { timing?: { finishedAt: string | null } }> }> };
    assert.equal(timingStarted.timing.finishedAt, null);
    assert.equal(timingStarted.executions['mcp-case']!.steps['s1']!.timing!.finishedAt, null);
    const timingStopped = (await client.callTool('stop_timing', {
      runId: run.id,
      caseId: 'mcp-case',
      stepId: 's1',
    })) as { executions: Record<string, { steps: Record<string, { timing?: { finishedAt: string | null; durationMs: number | null } }> }> };
    assert.ok(timingStopped.executions['mcp-case']!.steps['s1']!.timing!.finishedAt);
    assert.equal(typeof timingStopped.executions['mcp-case']!.steps['s1']!.timing!.durationMs, 'number');

    const preview = (await client.callTool('run_step_command', { runId: run.id, caseId: 'mcp-case', stepId: 's2' })) as {
      requiresConfirmation: boolean;
      command: string;
    };
    assert.equal(preview.requiresConfirmation, true);
    assert.match(preview.command, /mcp-ran/);

    const ran = (await client.callTool('run_step_command', { runId: run.id, caseId: 'mcp-case', stepId: 's2', confirm: true })) as {
      requiresConfirmation: boolean;
      commandRun: { exitCode: number; output: string };
    };
    assert.equal(ran.requiresConfirmation, false);
    assert.equal(ran.commandRun.exitCode, 0);
    assert.match(ran.commandRun.output, /mcp-ran/);

    const afterMark = (await client.callTool('record_case_result', {
      runId: run.id,
      caseId: 'mcp-case',
      status: 'passed',
      executor: 'mcp-test',
    })) as { status: string };
    assert.equal(afterMark.status, 'completed');

    const runFile = join(dir, '.casemanager', 'runs', `${run.id}.json`);
    assert.ok(existsSync(runFile));
    const onDisk = JSON.parse(readFileSync(runFile, 'utf8')) as {
      status: string;
      executions: Record<string, { steps: Record<string, { status: string; commandRun?: { output: string } }> }>;
    };
    assert.equal(onDisk.status, 'completed');
    assert.equal(onDisk.executions['mcp-case']!.steps['s1']!.status, 'passed');
    assert.equal(onDisk.executions['mcp-case']!.steps['s2']!.status, 'passed');
    assert.match(onDisk.executions['mcp-case']!.steps['s2']!.commandRun!.output, /mcp-ran/);

    const summary = (await client.callTool('get_project_summary', {})) as { totalCases: number };
    assert.ok(summary.totalCases >= 2);

    const selected = (await client.callTool('get_runs_cases_summary', {
      runIds: [run.id],
      caseIds: ['mcp-case'],
    })) as {
      runs: Array<{ runId: string; status: string; timing?: { finishedAt?: string | null }; cases: Array<{ caseId: string; status: string }> }>;
      cases: Array<{ caseId: string; appearances: number; passed: number; lastStatus: string; flaky: boolean }>;
      totals: { runs: { completed: number }; cases: { passed: number } };
    };
    assert.equal(selected.runs.length, 1);
    assert.equal(selected.runs[0]!.runId, run.id);
    assert.equal(selected.runs[0]!.status, 'completed');
    assert.ok(selected.runs[0]!.timing?.finishedAt);
    assert.equal(selected.runs[0]!.cases[0]!.caseId, 'mcp-case');
    assert.equal(selected.runs[0]!.cases[0]!.status, 'passed');
    assert.equal(selected.cases.length, 1);
    assert.equal(selected.cases[0]!.caseId, 'mcp-case');
    assert.equal(selected.cases[0]!.appearances, 1);
    assert.equal(selected.cases[0]!.passed, 1);
    assert.equal(selected.cases[0]!.lastStatus, 'passed');
    assert.equal(selected.cases[0]!.flaky, false);
    assert.equal(selected.totals.runs.completed, 1);
    assert.equal(selected.totals.cases.passed, 1);

    await assert.rejects(client.callTool('get_runs_cases_summary', {}), /at least one run id/);
  } finally {
    client.close();
  }
});

test('MCP server sends a run_completed notification when a run completes externally', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-notify-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({ title: 'Notify case', steps: [{ action: 'Only step' }] });

  const client = new McpClient(dir);
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result);
    client.notify('notifications/initialized');

    const run = manager.createRun({ caseIds: [c.id] });
    await new Promise((r) => setTimeout(r, 300));
    manager.recordCaseResult(run.id, c.id, 'passed');

    const deadline = Date.now() + 8000;
    let hit: JsonRpcResponse | undefined;
    while (Date.now() < deadline && !hit) {
      hit = client.notifications.find((n) => n.method === 'casemanager/run_completed' && (n.params as { runId?: string } | undefined)?.runId === run.id);
      if (!hit) await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(hit, 'expected a casemanager/run_completed notification');
    const params = hit.params as { status: string; summary: { counts: Record<string, number> } };
    assert.equal(params.status, 'completed');
    assert.equal(params.summary.counts.passed, 1);
  } finally {
    client.close();
  }
});

test('MCP delete_run: preview without confirm deletes nothing, confirm deletes, unknown run errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-delete-run-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({ title: 'Delete run case', steps: [{ action: 'Only step' }] });
  const run = manager.createRun({ caseIds: [c.id] });
  const runFile = join(dir, '.casemanager', 'runs', `${run.id}.json`);

  const client = new McpClient(dir);
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result);
    client.notify('notifications/initialized');

    const preview = (await client.callTool('delete_run', { runId: run.id, confirm: false })) as {
      requiresConfirmation: boolean;
      runId: string;
      action: string;
    };
    assert.deepEqual(preview, { requiresConfirmation: true, runId: run.id, action: 'delete_run' });
    assert.ok(existsSync(runFile), 'preview must not delete the run file');
    assert.equal(manager.getRun(run.id).id, run.id);

    const deleted = (await client.callTool('delete_run', { runId: run.id, confirm: true })) as { deleted: string };
    assert.deepEqual(deleted, { deleted: run.id });
    assert.equal(existsSync(runFile), false);
    assert.throws(() => manager.getRun(run.id), /not found/);
    assert.equal(manager.getCase(c.id).id, c.id, 'case definition survives run deletion');

    await assert.rejects(client.callTool('delete_run', { runId: 'no-such-run', confirm: true }), /not found/);
  } finally {
    client.close();
  }
});

test('MCP server sends run_completed when runs/ was missing at startup or recreated while running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-poll-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({ title: 'Poll notify case', steps: [{ action: 'Only step' }] });
  const runsDir = join(dir, '.casemanager', 'runs');
  // No runs/ folder at startup (fresh clone with no runs yet): fs.watch on it
  // cannot attach, and must not stay blind to runs created later. The second
  // run covers runs/ removed and recreated while the watcher is live.
  rmSync(runsDir, { recursive: true, force: true });

  const client = new McpClient(dir);
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result);
    client.notify('notifications/initialized');

    const waitFor = async (runId: string): Promise<JsonRpcResponse> => {
      const deadline = Date.now() + 8000;
      let hit: JsonRpcResponse | undefined;
      while (Date.now() < deadline && !hit) {
        hit = client.notifications.find((n) => n.method === 'casemanager/run_completed' && (n.params as { runId?: string } | undefined)?.runId === runId);
        if (!hit) await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(hit, `expected a casemanager/run_completed notification for ${runId}`);
      return hit;
    };

    const first = manager.createRun({ caseIds: [c.id] });
    await new Promise((r) => setTimeout(r, 300));
    manager.recordCaseResult(first.id, c.id, 'passed');
    await waitFor(first.id);

    rmSync(runsDir, { recursive: true, force: true });
    mkdirSync(runsDir, { recursive: true });
    const second = manager.createRun({ caseIds: [c.id] });
    await new Promise((r) => setTimeout(r, 300));
    manager.recordCaseResult(second.id, c.id, 'passed');
    const hit = await waitFor(second.id);
    const params = hit.params as { status: string; summary: { counts: Record<string, number> } };
    assert.equal(params.status, 'completed');
    assert.equal(params.summary.counts.passed, 1);
  } finally {
    client.close();
  }
});

test('MCP server starts when launched through a junction/symlink path (npm link regression)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-link-'));
  const init = spawn(process.execPath, [cliJs, '--project', dir, 'init'], { encoding: 'utf8' });
  await new Promise<void>((resolvePromise, reject) => {
    init.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`cli init exited ${code}`))));
  });

  // Simulate `npm link`: the entry point is reached through a directory
  // junction whose realpath differs from argv[1]. The server must still
  // recognise itself as the main module instead of exiting immediately.
  const linkPath = join(dir, 'mcp-link');
  symlinkSync(join(repoRoot, 'dist', 'mcp'), linkPath, 'junction');
  const client = new McpClient(dir, join(linkPath, 'server.js'));
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result, 'initialize must answer when launched via junction path');
    client.notify('notifications/initialized');
    const listRes = await client.request('tools/list', {});
    const tools = (listRes.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    assert.ok(tools.includes('list_cases'));
  } finally {
    client.close();
  }
});

test('MCP precondition checklists: create with items, command gated until set_precondition_checked (AL-14)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-pre-'));
  const init = spawn(process.execPath, [cliJs, '--project', dir, 'init'], { encoding: 'utf8' });
  await new Promise<void>((resolvePromise, reject) => {
    init.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`cli init exited ${code}`))));
  });

  const client = new McpClient(dir);
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result);
    client.notify('notifications/initialized');

    const created = (await client.callTool('create_case', {
      title: 'MCP guarded case',
      suite: 'mcp',
      preconditions: ['Server is up'],
      steps: [{ action: 'Run it', command: `node -e "console.log('mcp-guarded-ran')"` }],
    })) as { id: string; preconditions: Array<{ id: string; text: string }> };
    assert.deepEqual(created.preconditions, [{ id: 'p1', text: 'Server is up' }]);

    const run = (await client.callTool('create_run', {
      title: 'MCP guarded run',
      caseIds: ['mcp-guarded-case'],
      preconditions: ['Build deployed'],
    })) as { id: string; preconditions: Array<{ id: string; text: string }> };
    assert.deepEqual(run.preconditions, [{ id: 'p1', text: 'Build deployed' }]);

    await assert.rejects(
      () => client.callTool('run_step_command', { runId: run.id, caseId: 'mcp-guarded-case', stepId: 's1', confirm: true }),
      /unchecked precondition/,
    );

    const afterCaseCheck = (await client.callTool('set_precondition_checked', {
      runId: run.id,
      caseId: 'mcp-guarded-case',
      preconditionId: 'p1',
      checked: true,
      executor: 'mcp-test',
    })) as { executions: Record<string, { preconditions: Record<string, { checkedBy: string }> }> };
    assert.equal(afterCaseCheck.executions['mcp-guarded-case']!.preconditions['p1']!.checkedBy, 'mcp-test');

    // Run-level item still unchecked: commands stay gated.
    await assert.rejects(
      () => client.callTool('run_step_command', { runId: run.id, caseId: 'mcp-guarded-case', stepId: 's1', confirm: true }),
      /Build deployed/,
    );

    await client.callTool('set_precondition_checked', { runId: run.id, preconditionId: 'p1', checked: true, executor: 'mcp-test' });
    const ran = (await client.callTool('run_step_command', { runId: run.id, caseId: 'mcp-guarded-case', stepId: 's1', confirm: true })) as {
      commandRun: { output: string };
    };
    assert.match(ran.commandRun.output, /mcp-guarded-ran/);
  } finally {
    client.close();
  }
});

test('MCP get_run_statistics: totals + per-case over seeded runs; bogus sinceCommit errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-stats-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Stats MCP case',
    suite: 'mcp-stats',
    steps: [{ action: 'one' }, { action: 'two' }],
  });
  const run1 = manager.createRun({ caseIds: [c.id] });
  manager.recordCaseResult(run1.id, c.id, 'passed');
  const run2 = manager.createRun({ caseIds: [c.id] });
  manager.recordCaseResult(run2.id, c.id, 'failed');

  const client = new McpClient(dir);
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result, 'initialize must return a result');
    client.notify('notifications/initialized');

    const stats = (await client.callTool('get_run_statistics', {})) as {
      sinceCommit: string | null;
      totalRuns: number;
      runsInScope: number;
      cases: { passed: number; failed: number; passRate: number | null };
      perCase: Array<{ caseId: string; passed: number; failed: number; flaky: boolean }>;
    };
    assert.equal(stats.sinceCommit, null);
    assert.equal(stats.totalRuns, 2);
    assert.equal(stats.runsInScope, 2);
    assert.equal(stats.cases.passed, 1);
    assert.equal(stats.cases.failed, 1);
    assert.equal(stats.cases.passRate, 0.5);
    const entry = stats.perCase.find((e) => e.caseId === c.id);
    assert.ok(entry, 'per-case entry for the seeded case');
    assert.equal(entry.passed, 1);
    assert.equal(entry.failed, 1);
    assert.equal(entry.flaky, true);

    await assert.rejects(
      () => client.callTool('get_run_statistics', { sinceCommit: 'no-such-commit-xyz' }),
      /Cannot resolve commit "no-such-commit-xyz"/,
    );
  } finally {
    client.close();
  }
});

test('MCP server without --project in an uninitialized directory starts, reports init per tool call, then works once initialized', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-mcp-noproj-'));

  const client = new McpClient(dir, serverJs, { omitProject: true, cwd: dir });
  try {
    const initRes = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'casemanager-test', version: '0' },
    });
    assert.ok(initRes.result, 'initialize must answer even though no .casemanager/config.json exists yet');
    client.notify('notifications/initialized');

    const listRes = await client.request('tools/list', {});
    const tools = (listRes.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    assert.ok(tools.includes('list_cases'));

    await assert.rejects(() => client.callTool('list_cases', {}), /casemanager init/);

    // Initializing the inferred project while the server runs: the next tool
    // call resolves it without a restart.
    const init = spawn(process.execPath, [cliJs, 'init'], { cwd: dir, encoding: 'utf8' });
    await new Promise<void>((resolvePromise, reject) => {
      init.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`cli init exited ${code}`))));
    });
    const listed = (await client.callTool('list_cases', {})) as Array<{ id: string }>;
    assert.ok(listed.length >= 1, 'list_cases must work after init in the inferred directory');
  } finally {
    client.close();
  }
});
