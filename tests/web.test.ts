import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';
import { startWebServer, type WebServerHandle } from '../src/web/server.ts';

// The passive update check must not reach the network during tests.
process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';
// Keep CLI runs out of the real user-level project registry.
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));

const repoRoot = join(import.meta.dirname, '..');
const cliJs = join(repoRoot, 'dist', 'cli', 'main.js');

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-web-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({
    title: 'Web guarded case',
    suite: 'web',
    preconditions: ['Server is up', 'User is logged in'],
    steps: [
      { action: 'Manual look', expected: 'looks fine' },
      { action: 'Run echo', expected: 'prints web-ran', command: `node -e "console.log('web-ran')"` },
    ],
  });
  const web = await startWebServer(manager, { port: 0, host: '127.0.0.1' });
  return { dir, manager, c, web, base: web.url };
}

async function api(base: string, path: string, init?: RequestInit) {
  const res = await fetch(base + path, init);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    // non-JSON body (the HTML page)
  }
  return { status: res.status, body, text, headers: res.headers };
}

function postJson(payload: unknown): RequestInit {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) };
}

test('web server: serves the page and meta (executor, 9 themes, display defaults)', async () => {
  const { web, manager } = await setup();
  try {
    const page = await fetch(web.url + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') ?? '', /text\/html/);
    const html = await page.text();
    assert.match(html, /CaseManager/);
    assert.match(html, /\/api\/runs/);
    assert.match(html, /function timingText/);
    // The confirm modal starts hidden; author display:flex must not override the hidden attribute.
    assert.match(html, /#modalOverlay\[hidden\]\{display:none\}/);

    const meta = (await api(web.url, '/api/meta')).body as {
      executor: string;
      themeNames: string[];
      initialTheme: string;
      projectRoot: string;
    };
    assert.equal(meta.executor.length > 0, true);
    assert.equal(meta.themeNames.length, 9);
    assert.ok(meta.themeNames.includes('catppuccin'));
    assert.equal(meta.initialTheme, 'dark');
    assert.equal(meta.projectRoot, manager.projectRoot);

    const missing = await api(web.url, '/api/runs/no-such-run');
    assert.equal(missing.status, 404);
    assert.match((missing.body as { error: string }).error, /not found/);
    const unknownRoute = await api(web.url, '/api/nope');
    assert.equal(unknownRoute.status, 404);
  } finally {
    await web.close();
  }
});

test('web API: picking a theme persists it to config and it becomes the next initial theme', async () => {
  const { web, manager } = await setup();
  try {
    const picked = await api(web.url, '/api/theme', postJson({ theme: 'nord' }));
    assert.equal(picked.status, 200, picked.text);
    assert.equal((picked.body as { theme: string }).theme, 'nord');
    assert.equal(manager.loadConfig().tuiTheme, 'nord', 'picked theme written to config.json');
    assert.equal(manager.loadConfig().commandTimeoutMs, 120000, 'other config keys untouched');

    const meta = (await api(web.url, '/api/meta')).body as { initialTheme: string };
    assert.equal(meta.initialTheme, 'nord');

    const bogus = await api(web.url, '/api/theme', postJson({ theme: 'bogus-theme' }));
    assert.equal(bogus.status, 400);
    assert.match((bogus.body as { error: string }).error, /Invalid theme/);
    assert.equal(manager.loadConfig().tuiTheme, 'nord', 'invalid pick leaves the saved theme alone');

    const wrongMethod = await api(web.url, '/api/theme');
    assert.equal(wrongMethod.status, 405);
  } finally {
    await web.close();
  }
});

test('web API: runs, precondition gate, marking, commands, duplicate - same core persistence as TUI', async () => {
  const { web, manager, c } = await setup();
  try {
    const runs = (await api(web.url, '/api/runs')).body as Array<{ id: string }>;
    assert.equal(runs.length, 0);

    const created = await api(web.url, '/api/runs', postJson({ title: 'Web run', caseIds: [c.id], preconditions: ['Build deployed'] }));
    assert.equal(created.status, 200, created.text);
    const run = created.body as {
      id: string;
      preconditions?: Array<{ id: string; text: string }>;
      cases: Array<{ caseId: string; preconditions?: Array<{ id: string }> }>;
    };
    assert.deepEqual(run.preconditions, [{ id: 'p1', text: 'Build deployed' }]);
    assert.equal(run.cases[0]!.preconditions!.length, 2);
    const runId = run.id;

    // Command preview is gated while anything is unchecked.
    const gated = await api(web.url, `/api/runs/${runId}/cases/${c.id}/steps/s2/command`, postJson({}));
    assert.equal(gated.status, 400);
    assert.match((gated.body as { error: string }).error, /unchecked precondition/);

    // Manual marking is not gated (commands-only), and persists to the run file.
    const marked = await api(web.url, `/api/runs/${runId}/cases/${c.id}/steps/s1/result`, postJson({ status: 'passed', executor: 'web-test' }));
    assert.equal(marked.status, 200, marked.text);
    assert.equal(manager.getRun(runId).executions[c.id]!.steps['s1']!.status, 'passed');
    const markedRun = marked.body as {
      timing?: { finishedAt: string | null };
      executions: Record<string, { timing?: { finishedAt: string | null }; steps: Record<string, { timing?: { finishedAt: string | null } }> }>;
    };
    assert.equal(markedRun.timing?.finishedAt, null);
    assert.equal(markedRun.executions[c.id]?.timing?.finishedAt, null);
    assert.ok(markedRun.executions[c.id]?.steps['s1']?.timing?.finishedAt);

    // Check run-level then both case items; the command then runs confirmed.
    const runCheck = await api(web.url, `/api/runs/${runId}/preconditions/p1`, postJson({ checked: true, executor: 'web-test' }));
    assert.equal(runCheck.status, 200, runCheck.text);
    assert.equal(manager.getRun(runId).preconditionChecks!['p1']!.checkedBy, 'web-test');
    for (const preId of ['p1', 'p2']) {
      const res = await api(web.url, `/api/runs/${runId}/cases/${c.id}/preconditions/${preId}`, postJson({ checked: true, executor: 'web-test' }));
      assert.equal(res.status, 200, res.text);
    }

    const preview = await api(web.url, `/api/runs/${runId}/cases/${c.id}/steps/s2/command`, postJson({ confirm: false }));
    assert.equal(preview.status, 200, preview.text);
    assert.equal((preview.body as { requiresConfirmation: boolean }).requiresConfirmation, true);

    const ran = await api(web.url, `/api/runs/${runId}/cases/${c.id}/steps/s2/command`, postJson({ confirm: true, executor: 'web-test' }));
    assert.equal(ran.status, 200, ran.text);
    const ranBody = ran.body as { commandRun: { exitCode: number; output: string }; run: { executions: Record<string, { steps: Record<string, { timing?: { finishedAt: string | null } }> }> } };
    assert.equal(ranBody.commandRun.exitCode, 0);
    assert.match(ranBody.commandRun.output, /web-ran/);
    assert.equal(ranBody.run.executions[c.id]?.steps['s2']?.timing?.finishedAt, null);

    // Uncheck gates again.
    await api(web.url, `/api/runs/${runId}/cases/${c.id}/preconditions/p1`, postJson({ checked: false }));
    const gatedAgain = await api(web.url, `/api/runs/${runId}/cases/${c.id}/steps/s2/command`, postJson({ confirm: true }));
    assert.equal(gatedAgain.status, 400);

    // Duplicate copies snapshots/items unchecked, like the TUI `d`.
    const copyRes = await api(web.url, `/api/runs/${runId}/duplicate`, postJson({}));
    assert.equal(copyRes.status, 200, copyRes.text);
    const copy = copyRes.body as { id: string; title: string; executions: unknown; preconditionChecks?: unknown };
    assert.equal(copy.title.includes('(copy)'), true);
    assert.deepEqual(copy.executions, {});
    assert.equal(copy.preconditionChecks, undefined);

    // Cases tab data: list with search + one full case.
    const cases = (await api(web.url, '/api/cases?search=guarded')).body as Array<{ id: string }>;
    assert.deepEqual(cases.map((x) => x.id), [c.id]);
    const one = (await api(web.url, `/api/cases/${c.id}`)).body as { preconditions: Array<{ id: string }> };
    assert.equal(one.preconditions.length, 2);

    // Bad JSON and unknown precondition are clean 400s, not crashes.
    const bad = await fetch(web.url + `/api/runs/${runId}/preconditions/p1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{nope',
    });
    assert.equal(bad.status, 400);
    const unknownPre = await api(web.url, `/api/runs/${runId}/preconditions/p99`, postJson({ checked: true }));
    assert.equal(unknownPre.status, 400);
    assert.match((unknownPre.body as { error: string }).error, /does not exist/);
  } finally {
    await web.close();
  }
});

test('web server: SSE reload event fires when the run file changes externally', async () => {
  const { web, manager, c } = await setup();
  const controller = new AbortController();
  try {
    const run = manager.createRun({ caseIds: [c.id] });
    const res = await fetch(web.url + '/api/events', { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const readPromise = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
        if (received.includes('event: reload')) break;
      }
    })();
    await new Promise((r) => setTimeout(r, 300));
    manager.recordStepResult(run.id, c.id, 's1', 'passed');
    await Promise.race([
      readPromise,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('no SSE reload event within 5s')), 5000)),
    ]);
    assert.match(received, /event: reload/);
    await reader.cancel().catch(() => undefined);
  } finally {
    controller.abort();
    await web.close();
  }
});

test('web server: SSE reload fires when runs/ was missing at startup and appears later', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-web-poll-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({ title: 'Poll case', steps: [{ action: 'step one' }] });
  // No runs/ folder at startup (fresh clone with no runs yet): fs.watch on it
  // cannot attach, and must not stay blind to the first external run.
  rmSync(join(dir, '.casemanager', 'runs'), { recursive: true, force: true });
  const web = await startWebServer(manager, { port: 0, host: '127.0.0.1' });
  const controller = new AbortController();
  try {
    const res = await fetch(web.url + '/api/events', { signal: controller.signal });
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const readPromise = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
        if (received.includes('event: reload')) break;
      }
    })();
    await new Promise((r) => setTimeout(r, 300));
    manager.createRun({ caseIds: [c.id] });
    await Promise.race([
      readPromise,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('no SSE reload event within 5s')), 5000)),
    ]);
    assert.match(received, /event: reload/);
    await reader.cancel().catch(() => undefined);
  } finally {
    controller.abort();
    await web.close();
  }
});

test('CLI: casemanager web serves the page on an ephemeral port and prints its URL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-web-cli-'));
  const { manager } = CaseManager.initProject(dir);
  void manager;
  const child: ChildProcess = spawn(process.execPath, [cliJs, '--project', dir, 'web', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CASEMANAGER_NO_UPDATE_CHECK: '1' },
  });
  try {
    const url = await new Promise<string>((resolvePromise, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`no web URL printed; got: ${buf}`)), 10000);
      child.stdout!.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        const match = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) {
          clearTimeout(timer);
          resolvePromise(match[0]);
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`web CLI exited early with ${code}: ${buf}`));
      });
    });
    const page = await fetch(url + '/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /CaseManager/);
    const onDisk = readFileSync(join(dir, '.casemanager', 'config.json'), 'utf8');
    assert.ok(onDisk.includes('schemaVersion'));
  } finally {
    child.kill();
  }
});

export type { WebServerHandle };
