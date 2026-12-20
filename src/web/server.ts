import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { watch, type FSWatcher } from 'node:fs';
import { userInfo } from 'node:os';
import { CaseManager, deriveCaseStatus, summarizeRun } from '../core/manager.js';
import { jsonDirSignature } from '../core/store.js';
import { checkForUpdate } from '../core/update.js';
import type { Status, TestRun } from '../core/types.js';
import { THEMES, TUI_THEME_ENV, TUI_THEME_NAMES, parseThemeName, resolveThemeName } from '../tui/theme.js';
import { WEB_PAGE } from './page.js';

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

function currentExecutor(): string {
  try {
    return userInfo().username || 'unknown';
  } catch {
    return 'unknown';
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

function errorStatus(err: unknown): number {
  const message = err instanceof Error ? err.message : String(err);
  return /not found/i.test(message) ? 404 : 400;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > 1_000_000) throw new Error('Request body too large (1 MB limit)');
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error('Request body is not valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function strField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === 'string' ? value : undefined;
}

function statusField(body: Record<string, unknown>): Status {
  const value = body.status;
  if (value === 'passed' || value === 'failed' || value === 'blocked' || value === 'skipped' || value === 'pending') return value;
  throw new Error(`Invalid status ${JSON.stringify(value)}: expected passed, failed, blocked, skipped or pending`);
}

export interface WebServerHandle {
  server: Server;
  host: string;
  port: number;
  url: string;
  close(): Promise<void>;
}

/** The web surface (AL-web): the TUI's operations over HTTP + JSON, served by node:http only. */
export function createWebServer(manager: CaseManager): Server {
  const executor = currentExecutor();
  const sseClients = new Set<ServerResponse>();
  const watchers: FSWatcher[] = [];
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  const dirs = [manager.store.dataDir, manager.store.casesDir, manager.store.runsDir];
  // Poll fallback (see jsonDirSignature): fs.watch never recovers when a
  // watched dir is missing at startup or removed/recreated while watched.
  let lastSignature = jsonDirSignature(dirs);
  let poll: ReturnType<typeof setInterval> | undefined;

  const broadcastReload = () => {
    lastSignature = jsonDirSignature(dirs);
    const payload = 'event: reload\ndata: {}\n\n';
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };
  const scheduleReload = () => {
    if (notifyTimer) clearTimeout(notifyTimer);
    notifyTimer = setTimeout(broadcastReload, 150);
    notifyTimer.unref?.();
  };
  for (const dir of dirs) {
    try {
      const watcher = watch(dir, (_event, filename) => {
        if (filename && !String(filename).endsWith('.json')) return;
        scheduleReload();
      });
      watcher.on('error', () => {
        // Dead watcher: the poll below still notices changes.
      });
      watchers.push(watcher);
    } catch {
      // Directory unavailable yet: the poll below picks it up when it appears.
    }
  }
  poll = setInterval(() => {
    const next = jsonDirSignature(dirs);
    if (next !== lastSignature) {
      lastSignature = next;
      scheduleReload();
    }
  }, 1000);
  poll.unref?.();

  const server = createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => {
      try {
        sendJson(res, errorStatus(err), { error: err instanceof Error ? err.message : String(err) });
      } catch {
        // Response already sent / socket gone.
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (method === 'GET' && (path === '/' || path === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(WEB_PAGE);
      return;
    }

    if (path === '/api/meta') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      let configTheme: string | undefined;
      let initialWrap = false;
      let initialCompact: boolean | 'auto' = 'auto';
      try {
        const config = manager.loadConfig();
        configTheme = config.tuiTheme;
        initialWrap = config.tuiWrap ?? false;
        initialCompact = config.tuiCompact ?? 'auto';
      } catch {
        // Defaults below still apply.
      }
      const update = process.env.CASEMANAGER_NO_UPDATE_CHECK
        ? null
        : await checkForUpdate()
            .then((r) => (r.updateAvailable && r.latestVersion ? { available: true, latestVersion: r.latestVersion } : null))
            .catch(() => null);
      return sendJson(res, 200, {
        projectRoot: manager.projectRoot,
        executor,
        themes: THEMES,
        themeNames: [...TUI_THEME_NAMES],
        initialTheme: resolveThemeName({ env: process.env[TUI_THEME_ENV], config: configTheme }),
        initialWrap,
        initialCompact,
        update,
      });
    }

    if (path === '/api/theme') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const body = await readJsonBody(req);
      const theme = parseThemeName(body.theme);
      if (!theme) throw new Error(`Invalid theme ${JSON.stringify(body.theme)}: expected one of ${TUI_THEME_NAMES.join(', ')}`);
      manager.setTuiTheme(theme);
      return sendJson(res, 200, { theme });
    }

    if (path === '/api/events') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connected\n\n');
      sseClients.add(res);
      const cleanup = () => {
        sseClients.delete(res);
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    if (path === '/api/summary') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      return sendJson(res, 200, manager.getSummary());
    }

    if (path === '/api/cases') {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      const suite = url.searchParams.get('suite') ?? undefined;
      const tag = url.searchParams.get('tag') ?? undefined;
      const search = url.searchParams.get('search') ?? undefined;
      return sendJson(res, 200, manager.listCases({ suite, tag, search }));
    }

    const seg = path.split('/').filter(Boolean).map((s) => decodeURIComponent(s));

    if (seg[0] === 'api' && seg[1] === 'cases' && seg.length === 3) {
      if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
      return sendJson(res, 200, manager.getCase(seg[2]!));
    }

    if (seg[0] === 'api' && seg[1] === 'runs' && seg.length === 2) {
      if (method === 'GET') return sendJson(res, 200, manager.listRuns().map(summarizeRun));
      if (method === 'POST') {
        const body = await readJsonBody(req);
        if (body.preconditions !== undefined && typeof body.preconditions !== 'string' && !Array.isArray(body.preconditions)) {
          throw new Error('preconditions must be a string or a list of strings/items');
        }
        const run = manager.createRun({
          title: strField(body, 'title'),
          caseIds: Array.isArray(body.caseIds) ? (body.caseIds as string[]) : undefined,
          suite: strField(body, 'suite'),
          tags: Array.isArray(body.tags) ? (body.tags as string[]) : undefined,
          preconditions: body.preconditions as never,
        });
        return sendJson(res, 200, detailedRun(run));
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    if (seg[0] === 'api' && seg[1] === 'runs' && seg.length >= 3) {
      const runId = seg[2]!;
      if (seg.length === 3) {
        if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
        return sendJson(res, 200, detailedRun(manager.getRun(runId)));
      }
      if (seg.length === 4 && seg[3] === 'duplicate') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const body = await readJsonBody(req);
        return sendJson(res, 200, detailedRun(manager.duplicateRun(runId, { title: strField(body, 'title') })));
      }
      if (seg[3] === 'handoff' && seg.length === 4) {
        if (method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
        return sendJson(res, 200, { text: manager.buildAgentHandoff(runId) });
      }
      if (seg[3] === 'agent-request' && seg.length === 4) {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        return sendJson(res, 200, detailedRun(manager.requestAgent(runId)));
      }
      if (seg[3] === 'comments') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const body = await readJsonBody(req);
        if (seg.length === 6 && seg[5] === 'resolve') {
          return sendJson(res, 200, detailedRun(manager.setRunCommentResolved(runId, seg[4]!, body.resolved !== false)));
        }
        if (seg.length !== 4) return sendJson(res, 404, { error: 'Not found' });
        const run = manager.addRunComment(runId, {
          text: strField(body, 'text') ?? '',
          kind: body.kind === 'question' ? 'question' : 'comment',
          caseId: strField(body, 'caseId'),
          stepId: strField(body, 'stepId'),
          replyTo: strField(body, 'replyTo'),
          author: strField(body, 'author'),
        });
        return sendJson(res, 200, detailedRun(run));
      }
      if (seg.length === 5 && seg[3] === 'preconditions') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const body = await readJsonBody(req);
        const checked = body.checked === true;
        const by = strField(body, 'executor');
        return sendJson(res, 200, detailedRun(manager.setRunPreconditionChecked(runId, seg[4]!, checked, { executor: by })));
      }
      if (seg.length === 6 && seg[3] === 'cases' && seg[5] === 'result') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const body = await readJsonBody(req);
        const run = manager.recordCaseResult(runId, seg[4]!, statusField(body), {
          note: strField(body, 'note'),
          executor: strField(body, 'executor'),
        });
        return sendJson(res, 200, detailedRun(run));
      }
      if (seg.length === 7 && seg[3] === 'cases' && seg[5] === 'preconditions') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const body = await readJsonBody(req);
        const run = manager.setCasePreconditionChecked(runId, seg[4]!, seg[6]!, body.checked === true, {
          executor: strField(body, 'executor'),
        });
        return sendJson(res, 200, detailedRun(run));
      }
      if (seg.length === 8 && seg[3] === 'cases' && seg[5] === 'steps') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const caseId = seg[4]!;
        const stepId = seg[6]!;
        const body = await readJsonBody(req);
        if (seg[7] === 'result') {
          const run = manager.recordStepResult(runId, caseId, stepId, statusField(body), {
            note: strField(body, 'note'),
            executor: strField(body, 'executor'),
          });
          return sendJson(res, 200, detailedRun(run));
        }
        if (seg[7] === 'command') {
          const outcome = await manager.runStepCommand(runId, caseId, stepId, {
            confirm: body.confirm === true,
            executor: strField(body, 'executor'),
          });
          if (outcome.requiresConfirmation) {
            return sendJson(res, 200, { requiresConfirmation: true, command: outcome.command, caseId, stepId });
          }
          return sendJson(res, 200, { requiresConfirmation: false, commandRun: outcome.commandRun, run: detailedRun(outcome.run) });
        }
      }
    }

    return sendJson(res, 404, { error: `Not found: ${method} ${path}` });
  }

  server.on('close', () => {
    if (notifyTimer) clearTimeout(notifyTimer);
    if (poll) clearInterval(poll);
    for (const watcher of watchers) watcher.close();
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // already gone
      }
    }
    sseClients.clear();
  });

  return server;
}

/** Listen on host/port (defaults: loopback only, port 3000; port 0 = ephemeral). */
export async function startWebServer(
  manager: CaseManager,
  opts: { port?: number; host?: string } = {},
): Promise<WebServerHandle> {
  const host = opts.host ?? '127.0.0.1';
  const port = opts.port ?? 3000;
  const server = createWebServer(manager);
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (err: Error) => rejectPromise(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      resolvePromise();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  return {
    server,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    close: () =>
      new Promise<void>((resolvePromise) => {
        server.close(() => resolvePromise());
        // Drop keep-alive/SSE sockets so close() does not hang on them.
        server.closeAllConnections?.();
      }),
  };
}

/** Run the web server for a project until the process is stopped (CLI entry point). */
export async function serveWeb(manager: CaseManager, opts: { port?: number; host?: string } = {}): Promise<WebServerHandle> {
  const handle = await startWebServer(manager, opts);
  console.log(`CaseManager web: ${handle.url} (project: ${manager.projectRoot})`);
  console.log('Press Ctrl+C to stop.');
  return handle;
}
