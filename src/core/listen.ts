import type { TestRun } from './types.js';

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Backlog for when a listener attaches: every open top-level comment, question
 * or issue by someone else that has no reply yet (what a spinner shows in the
 * UI), so nothing posted while nobody was listening is missed.
 */
export function pendingAgentItems(run: TestRun, agentName: string): string[] {
  const comments = run.comments ?? [];
  return comments
    .filter((c) => !c.replyTo && !c.resolved && c.author !== agentName && !comments.some((r) => r.replyTo === c.id))
    .map((c) => {
      const where = c.caseId ? ` [${c.caseId}${c.stepId ? `/${c.stepId}` : ''}]` : '';
      return `PENDING ${c.id} ${c.kind}${where} by ${c.author || 'unknown'}: ${oneLine(c.text)}`;
    });
}

/**
 * One output line per thing an agent should wake up for, between two loads of
 * a run: new comments, questions, replies and issues (a failed or blocked mark
 * is stored as an issue) from someone else, and a raised "hand off to agent"
 * flag. Entries authored under agentName are the agent's own and never wake it.
 */
export function detectAgentEvents(before: TestRun, after: TestRun, agentName: string): string[] {
  const lines: string[] = [];
  const known = new Set((before.comments ?? []).map((c) => c.id));
  for (const c of after.comments ?? []) {
    if (known.has(c.id) || c.author === agentName) continue;
    const where = c.caseId ? ` [${c.caseId}${c.stepId ? `/${c.stepId}` : ''}]` : '';
    lines.push(`COMMENT ${c.id} ${c.kind}${where}${c.replyTo ? ` reply-to ${c.replyTo}` : ''} by ${c.author || 'unknown'}: ${oneLine(c.text)}`);
  }

  if (after.agentRequestedAt && after.agentRequestedAt !== before.agentRequestedAt) {
    lines.push(`REQUESTED hand-off requested from the UI - run: casemanager handoff ${after.id}`);
  }
  return lines;
}
