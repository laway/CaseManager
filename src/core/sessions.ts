import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Live UI sessions (TUI/web) for a project, so `casemanager listen` can tell
 * when the last one closes. Files live in the OS temp dir, not the project,
 * so nothing lands in a committed .casemanager folder. A session is live while
 * its process is; leftovers from a crash are ignored by the pid check.
 */
export function sessionDir(projectRoot: string): string {
  const key = createHash('sha1').update(resolve(projectRoot).toLowerCase()).digest('hex').slice(0, 12);
  return join(process.env.CASEMANAGER_HOME ?? tmpdir(), 'casemanager-sessions', key);
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function registerSession(projectRoot: string, kind: 'tui' | 'web'): () => void {
  const dir = sessionDir(projectRoot);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${kind}-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ kind, pid: process.pid, startedAt: new Date().toISOString() }));
  const cleanup = () => rmSync(file, { force: true });
  process.on('exit', cleanup);
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      cleanup();
      process.exit(sig === 'SIGINT' ? 130 : 143);
    });
  }
  return cleanup;
}

export function liveSessions(projectRoot: string): { kind: string; pid: number }[] {
  let names: string[];
  try {
    names = readdirSync(sessionDir(projectRoot));
  } catch {
    return [];
  }
  const live: { kind: string; pid: number }[] = [];
  for (const name of names) {
    try {
      const s = JSON.parse(readFileSync(join(sessionDir(projectRoot), name), 'utf8')) as { kind: string; pid: number };
      if (pidAlive(s.pid)) live.push({ kind: s.kind, pid: s.pid });
    } catch {
      // half-written or removed between readdir and read: not a live session
    }
  }
  return live;
}
