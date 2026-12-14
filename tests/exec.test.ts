import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCommand, truncateHeadTail } from '../src/core/exec.ts';

const cwd = process.cwd();

test('truncateHeadTail keeps short output untouched and flags long output', () => {
  assert.deepEqual(truncateHeadTail('hello', 100), { output: 'hello', truncated: false });
  const long = truncateHeadTail('x'.repeat(5000), 1000);
  assert.equal(long.truncated, true);
  assert.ok(long.output.length < 1200);
  assert.match(long.output, /truncated 4000 chars/);
  assert.ok(long.output.startsWith('xxxxx'));
  assert.ok(long.output.endsWith('xxxxx'));
});

test('runCommand captures output and exit code 0', async () => {
  const result = await runCommand(`node -e "console.log('hello-exec')"`, { cwd, timeoutMs: 30000, maxOutputChars: 8000 });
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /hello-exec/);
  assert.equal(result.timedOut, false);
  assert.ok(result.durationMs >= 0);
});

test('runCommand captures a failing command without throwing', async () => {
  const result = await runCommand(`node -e "console.error('boom'); process.exit(3)"`, { cwd, timeoutMs: 30000, maxOutputChars: 8000 });
  assert.equal(result.exitCode, 3);
  assert.match(result.output, /boom/);
});

test('runCommand times out a long-running command', async () => {
  const result = await runCommand(`node -e "setTimeout(() => {}, 5000)"`, { cwd, timeoutMs: 250, maxOutputChars: 8000 });
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
});
