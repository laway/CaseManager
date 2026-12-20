import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseManager } from '../src/core/manager.ts';
import { startWebServer } from '../src/web/server.ts';

process.env.CASEMANAGER_NO_UPDATE_CHECK = '1';

function setup() {
  const { manager } = CaseManager.initProject(mkdtempSync(join(tmpdir(), 'casemanager-comments-')));
  const c = manager.createCase({ title: 'Alpha', steps: [{ action: 'one' }, { action: 'two' }] });
  const run = manager.createRun({ caseIds: [c.id] });
  return { manager, c, run };
}

test('whole case can be blocked or skipped with a note', () => {
  const { manager, c, run } = setup();
  manager.recordCaseResult(run.id, c.id, 'blocked', { note: 'env down' });
  assert.equal(manager.getRun(run.id).executions[c.id]!.note, 'env down');
  assert.equal(manager.getRun(run.id).executions[c.id]!.steps.s1!.status, 'blocked');
  manager.recordCaseResult(run.id, c.id, 'skipped');
  assert.equal(manager.getRun(run.id).executions[c.id]!.steps.s2!.status, 'skipped');
});

test('comments: add, anchor, reply resolves question, reopen, persisted', () => {
  const { manager, c, run } = setup();
  manager.addRunComment(run.id, { text: 'Is s2 flaky?', kind: 'question', caseId: c.id, stepId: 's2', author: 'me' });
  manager.addRunComment(run.id, { text: 'general remark' });
  let r = manager.getRun(run.id);
  assert.deepEqual(r.comments!.map((x) => [x.id, x.kind, x.resolved]), [['c1', 'question', false], ['c2', 'comment', false]]);
  manager.addRunComment(run.id, { text: 'No, env issue', replyTo: 'c1', author: 'agent' });
  r = manager.getRun(run.id);
  assert.equal(r.comments![0]!.resolved, true);
  assert.equal(r.comments![2]!.stepId, 's2');
  assert.equal(r.comments![2]!.replyTo, 'c1');
  manager.setRunCommentResolved(run.id, 'c1', false);
  assert.equal(manager.getRun(run.id).comments![0]!.resolved, false);
  assert.throws(() => manager.addRunComment(run.id, { text: 'x', caseId: 'nope' }), /not part of run/);
  assert.throws(() => manager.addRunComment(run.id, { text: 'x', caseId: c.id, stepId: 'zz' }), /does not exist/);
  assert.throws(() => manager.addRunComment(run.id, { text: 'x', replyTo: 'c99' }), /does not exist/);
  assert.throws(() => manager.addRunComment(run.id, { text: '  ' }), /empty/);
  assert.throws(() => manager.setRunCommentResolved(run.id, 'c99', true), /does not exist/);
});

test('handoff lists open questions and failed cases, skips resolved ones', () => {
  const { manager, c, run } = setup();
  manager.recordCaseResult(run.id, c.id, 'failed', { note: 'boom' });
  manager.addRunComment(run.id, { text: 'Why did it fail?', kind: 'question', caseId: c.id });
  manager.addRunComment(run.id, { text: 'old thing' });
  manager.setRunCommentResolved(run.id, 'c2', true);
  const text = manager.buildAgentHandoff(run.id);
  assert.match(text, /Open comments and questions \(1\)/);
  assert.match(text, /c1 question \[.*\] by unknown: Why did it fail\?/);
  assert.doesNotMatch(text, /old thing/);
  assert.match(text, /Failed or blocked cases \(1\)/);
  assert.match(text, /note: boom/);
  assert.match(text, /finish_run/);
});

test('web API: comments, resolve, handoff', async () => {
  const { manager, c, run } = setup();
  const web = await startWebServer(manager, { port: 0, host: '127.0.0.1' });
  try {
    const post = (path: string, body: unknown) =>
      fetch(web.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let res = await post(`/api/runs/${run.id}/comments`, { text: 'hello', kind: 'question', caseId: c.id });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { comments: unknown[] }).comments.length, 1);
    res = await post(`/api/runs/${run.id}/comments/c1/resolve`, { resolved: true });
    assert.equal(((await res.json()) as { comments: { resolved: boolean }[] }).comments[0]!.resolved, true);
    res = await post(`/api/runs/${run.id}/comments`, { text: '' });
    assert.notEqual(res.status, 200);
    res = await fetch(`${web.url}/api/runs/${run.id}/handoff`);
    assert.match(((await res.json()) as { text: string }).text, /CaseManager run/);
  } finally {
    await web.close();
  }
});
