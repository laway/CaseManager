import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';
import { detectAgentEvents } from '../src/core/listen.ts';
import { sessionDir } from '../src/core/sessions.ts';

process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';
process.env.CASEMANAGER_HOME ??= mkdtempSync(join(tmpdir(), 'casemanager-home-'));
const cliJs = join(import.meta.dirname, '..', 'dist', 'cli', 'main.js');

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'casemanager-listen-'));
  const { manager } = CaseManager.initProject(dir);
  const c = manager.createCase({ title: 'Alpha', steps: [{ action: 'one' }, { action: 'two' }] });
  const run = manager.createRun({});
  return { dir, manager, c, run };
}

test('detectAgentEvents: comments, failed/blocked, request flag; agent own changes are ignored', () => {
  const { manager, c, run } = setup();
  const before = manager.getRun(run.id);
  manager.addRunComment(run.id, { text: 'is this ok?', kind: 'question', caseId: c.id, stepId: 's1', author: 'alex' });
  manager.addRunComment(run.id, { text: 'agent talking', author: 'claude' });
  manager.recordStepResult(run.id, c.id, 's1', 'failed', { note: 'boom', executor: 'alex' });
  manager.requestAgent(run.id);
  const lines = detectAgentEvents(before, manager.getRun(run.id), 'claude');
  assert.equal(lines.length, 3, lines.join('\n'));
  assert.match(lines[0]!, /^COMMENT c1 question \[.*\/s1\] by alex: is this ok\?/);
  assert.match(lines[1]!, /^COMMENT c3 issue \[.*\/s1\] by alex: failed: boom/);
  assert.match(lines[2]!, /^REQUESTED /);
  assert.equal(lines.filter((l) => /agent talking/.test(l)).length, 0);
  // a failure recorded under the agent's own executor name does not wake it
  const mid = manager.getRun(run.id);
  manager.recordStepResult(run.id, c.id, 's2', 'blocked', { executor: 'claude' });
  assert.deepEqual(detectAgentEvents(mid, manager.getRun(run.id), 'claude'), []);
  // nothing new -> nothing to report
  assert.deepEqual(detectAgentEvents(manager.getRun(run.id), manager.getRun(run.id), 'claude'), []);
});

test('casemanager listen: reports events, then SESSION-ENDED when the UI process goes away', async () => {
  const { dir, manager, c, run } = setup();
  // A stand-in UI session: a real process we can end, registered the way a TUI/web would be.
  const ui = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  mkdirSync(sessionDir(dir), { recursive: true });
  writeFileSync(join(sessionDir(dir), `tui-${ui.pid}.json`), JSON.stringify({ kind: 'tui', pid: ui.pid }));
  // Posted before anyone listens: reported as PENDING on attach (answered and agent-authored ones are not).
  manager.addRunComment(run.id, { text: 'waiting question', kind: 'question', caseId: c.id, author: 'alex' });
  manager.addRunComment(run.id, { text: 'answered one', kind: 'question', author: 'alex' });
  manager.addRunComment(run.id, { text: 'here you go', replyTo: 'c2', author: 'claude' });
  manager.addRunComment(run.id, { text: 'my own note', author: 'claude' });
  const child = spawn(process.execPath, [cliJs, '--project', dir, 'listen', run.id, '--interval', '100'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise<number | null>((r) => child.on('exit', r));
  let out = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  const until = async (re: RegExp) => {
    const deadline = Date.now() + 8000;
    while (!re.test(out)) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${re}; got:\n${out}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  try {
    await until(/LISTENING/);
    await until(/PENDING c1 question \[.*\] by alex: waiting question/);
    assert.equal((out.match(/PENDING/g) ?? []).length, 1, out);
    manager.addRunComment(run.id, { text: 'hello agent', author: 'alex', caseId: c.id });
    await until(/COMMENT c5 comment .* by alex: hello agent/);
    manager.recordStepResult(run.id, c.id, 's2', 'blocked', { executor: 'alex', note: 'env down' });
    await until(/COMMENT c6 issue \[.*\/s2\] by alex: blocked: env down/);
    manager.requestAgent(run.id);
    await until(/REQUESTED/);
    ui.kill();
    await until(/SESSION-ENDED/);
    assert.equal(await exited, 0);
  } finally {
    ui.kill();
    child.kill();
  }
});
