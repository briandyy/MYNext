import { MAX_ACTIONS_PER_PROPOSAL, PlanProposal as PlanProposalSchema, type Action, type PlanProposal, type Workspace } from '../contracts';
import { resolveTarget } from './query';

/**
 * Client-side (and reusable server-side) guard for AI/fixture proposals (PRD §7.6, §8.3):
 * - strict schema, bounded action count
 * - unknown targets / task IDs rejected
 * - destructive actions on fixed events or whole series are forced to require explicit user confirmation
 * - an AI may never enable auto-apply for itself
 */
export type GuardIssue = { index: number; code: 'UNKNOWN_TARGET' | 'UNKNOWN_TASK' | 'FORBIDDEN' };

export function guardProposal(ws: Workspace, raw: unknown): { proposal: PlanProposal; issues: GuardIssue[] } | { error: 'SCHEMA_INVALID' | 'REVISION_CONFLICT' } {
  const parsed = PlanProposalSchema.safeParse(raw);
  if (!parsed.success || parsed.data.actions.length > MAX_ACTIONS_PER_PROPOSAL) return { error: 'SCHEMA_INVALID' };
  const p = parsed.data;
  if (p.baseRevision !== ws.revision) return { error: 'REVISION_CONFLICT' };
  const taskIds = new Set(ws.tasks.map((t) => t.id));
  const created = new Set<string>();
  const issues: GuardIssue[] = [];
  const actions: Action[] = [];
  p.actions.forEach((a, index) => {
    if (a.type === 'CREATE_TASK') created.add(a.task.id);
    if (a.type === 'CREATE_EVENT') created.add(a.event.id);
    if ('target' in a && a.target) {
      const r = resolveTarget(ws, a.target);
      if (!r && !('eventId' in a.target && created.has(a.target.eventId))) {
        issues.push({ index, code: 'UNKNOWN_TARGET' });
        return;
      }
      if ((a.type === 'REMOVE_EVENT' || a.type === 'CANCEL_EVENT') && r && (r.event.fixed || r.series || a.scope === 'all' || a.scope === 'following')) {
        // scheduler-owned flexible blocks may be removed; anything else needs the user's tick
        const flexibleBlock = r.event.kind === 'taskBlock' && !r.event.fixed && !r.series;
        if (!flexibleBlock) {
          actions.push({ ...a, confirmed: false });
          return;
        }
      }
    }
    if ((a.type === 'UPDATE_TASK' || a.type === 'CANCEL_TASK') && !taskIds.has(a.taskId) && !created.has(a.taskId)) {
      issues.push({ index, code: 'UNKNOWN_TASK' });
      return;
    }
    if (a.type === 'MARK_COMPLETE' && a.taskId && !taskIds.has(a.taskId)) {
      issues.push({ index, code: 'UNKNOWN_TASK' });
      return;
    }
    if (a.type === 'UPDATE_PREFERENCES' && 'autoApply' in a.patch) {
      issues.push({ index, code: 'FORBIDDEN' });
      return;
    }
    if (a.type === 'UNDO') {
      issues.push({ index, code: 'FORBIDDEN' });
      return;
    }
    actions.push(a);
  });
  const needsConfirm = actions.some((a) => (a.type === 'REMOVE_EVENT' || a.type === 'CANCEL_EVENT' || a.type === 'CANCEL_TASK') && !a.confirmed);
  return { proposal: { ...p, actions, requiresConfirmation: p.requiresConfirmation || needsConfirm }, issues };
}
