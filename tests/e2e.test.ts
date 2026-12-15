import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const repoRoot = join(import.meta.dirname, '..');
const cliJs = join(repoRoot, 'dist', 'cli', 'main.js');
const serverJs = join(repoRoot, 'dist', 'mcp', 'server.js');

// Keep CLI runs out of the real user-level project registry.
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

function runCli(args: string[], cwd: string) {
  const res = spawnSync(process.execPath, [cliJs, ...args], { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `casemanager ${args.join(' ')} failed: ${res.stderr}`);
  return res;
}

class McpRequester {
  private child: ChildProcess;
  private waiters = new Map<number, { resolve: (msg: Record<string, unknown>) => void; timer: NodeJS.Timeout }>();
  private nextId = 1;

  constructor(projectDir: string) {
    this.child = spawn(process.execPath, [serverJs, '--project', projectDir], { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.child.stdout! }).on('line', (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line) as { id?: number } & Record<string, unknown>;
      if (typeof msg.id === 'number') {
        const waiter = this.waiters.get(msg.id);
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.resolve(msg);
        }
        this.waiters.delete(msg.id);
      }
    });
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++;
    const response = new Promise<Record<string, unknown>>((resolvePromise) => {
      const timer = setTimeout(() => resolvePromise({ error: { message: `timeout calling ${name}` } }), 20000);
      timer.unref();
      this.waiters.set(id, { resolve: resolvePromise, timer });
    });
    this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`);
    const msg = await response;
    const result = msg.result as { content?: Array<{ text?: string }>; isError?: boolean } | undefined;
    assert.ok(!msg.error && result && !result.isError, `tool ${name} failed: ${JSON.stringify(msg)}`);
    return JSON.parse(result.content![0]!.text!) as unknown;
  }

  async start(): Promise<void> {
    const id = this.nextId++;
    const response = new Promise<Record<string, unknown>>((resolvePromise) => {
      const timer = setTimeout(() => resolvePromise({ error: { message: 'timeout on initialize' } }), 20000);
      timer.unref();
      this.waiters.set(id, { resolve: resolvePromise, timer });
    });
    this.child.stdin!.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'casemanager-e2e', version: '0' } },
      })}\n`,
    );
    const msg = await response;
    assert.ok(!msg.error, `initialize failed: ${JSON.stringify(msg)}`);
    this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  }

  close(): void {
    this.child.stdin!.end();
    this.child.kill();
  }
}

test('end to end across surfaces: CLI init/create, MCP create/run/mark, CLI execute/mark, consistent files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-e2e-'));

  runCli(['--project', dir, 'init'], dir);
  const alphaFile = join(dir, 'alpha.json');
  writeFileSync(
    alphaFile,
    JSON.stringify({
      title: 'Alpha e2e case',
      suite: 'e2e',
      steps: [
        { action: 'Check the banner manually', expected: 'banner visible' },
        { action: 'Run the probe', expected: 'prints e2e-ok', command: `node -e "console.log('e2e-ok')"` },
      ],
    }),
    'utf8',
  );
  const alpha = JSON.parse(runCli(['--project', dir, 'case', 'create', '--file', alphaFile, '--json'], dir).stdout) as { id: string };
  assert.equal(alpha.id, 'alpha-e2e-case');

  const mcp = new McpRequester(dir);
  let runId: string;
  try {
    await mcp.start();
    const beta = (await mcp.callTool('create_case', {
      title: 'Beta e2e case',
      suite: 'e2e',
      steps: [{ action: 'Only a manual step' }],
    })) as { id: string };
    assert.equal(beta.id, 'beta-e2e-case');

    const run = (await mcp.callTool('create_run', { title: 'E2E mixed run', caseIds: [alpha.id, beta.id] })) as { id: string };
    runId = run.id;

    await mcp.callTool('record_step_result', {
      runId,
      caseId: alpha.id,
      stepId: 's1',
      status: 'passed',
      note: 'banner seen',
      executor: 'e2e-agent',
    });
  } finally {
    mcp.close();
  }

  // The CLI sees exactly what MCP wrote, and finishes alpha's command step.
  const execRes = runCli(['--project', dir, 'execute', runId!, alpha.id, 's2', '--yes', '--mark', 'passed'], dir);
  assert.match(execRes.stdout, /e2e-ok/);

  let shown = JSON.parse(runCli(['--project', dir, 'run', 'show', runId!, '--json'], dir).stdout) as {
    status: string;
    summary: { counts: Record<string, number> };
    cases: Array<{ caseId: string; derivedStatus: string }>;
  };
  assert.equal(shown.status, 'in-progress');
  assert.deepEqual(
    shown.cases.map((c) => [c.caseId, c.derivedStatus]),
    [
      ['alpha-e2e-case', 'passed'],
      ['beta-e2e-case', 'pending'],
    ],
  );

  runCli(['--project', dir, 'mark', runId!, 'beta-e2e-case', '--status', 'passed'], dir);

  shown = JSON.parse(runCli(['--project', dir, 'run', 'show', runId!, '--json'], dir).stdout) as typeof shown;
  assert.equal(shown.status, 'completed');
  assert.equal(shown.summary.counts.passed, 2);

  const summary = JSON.parse(runCli(['--project', dir, 'summary', '--json'], dir).stdout) as {
    totalRuns: number;
    lastRun: { runId: string; status: string } | null;
  };
  assert.equal(summary.totalRuns, 1);
  assert.equal(summary.lastRun!.runId, runId!);
  assert.equal(summary.lastRun!.status, 'completed');
});
