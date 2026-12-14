import { spawn } from 'node:child_process';

export interface CommandResult {
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  outputTruncated: boolean;
  output: string;
}

export function truncateHeadTail(text: string, maxChars: number): { output: string; truncated: boolean } {
  if (text.length <= maxChars) return { output: text, truncated: false };
  const headSize = Math.floor(maxChars / 2);
  const tailSize = maxChars - headSize;
  const omitted = text.length - maxChars;
  const output = `${text.slice(0, headSize)}\n... truncated ${omitted} chars ...\n${text.slice(-tailSize)}`;
  return { output, truncated: true };
}

export function runCommand(
  command: string,
  opts: { cwd: string; timeoutMs: number; maxOutputChars: number },
): Promise<CommandResult> {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const child = spawn(command, { shell: true, cwd: opts.cwd, env: process.env });
    let collected = '';
    let timedOut = false;
    let settled = false;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const { output, truncated } = truncateHeadTail(collected, opts.maxOutputChars);
      resolvePromise({
        exitCode: timedOut ? null : exitCode,
        durationMs: Math.max(0, Date.now() - started),
        timedOut,
        outputTruncated: truncated,
        output,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      // The shell may leave grandchildren holding the stdio pipes (notably on
      // Windows); waiting for 'close' would then outlast the timeout by the
      // grandchild's whole lifetime. Resolve now and unref so the CLI can exit.
      child.unref();
      finish(null);
    }, opts.timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      collected += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      collected += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      collected += `\nFailed to start command: ${err.message}`;
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });
}
