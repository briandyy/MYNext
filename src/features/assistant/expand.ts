import type { Action, PlanProposal, Workspace } from '@shared/contracts';
import { applyActions, newId, schedule, TransactionError } from '@shared/domain';

/**
 * Expand REPLAN intents into concrete actions using the deterministic solver on a preview workspace
 * (PRD §8.2: the model interprets intent, the solver places blocks). The real workspace is never touched.
 */
export function expandProposal(ws: Workspace, p: PlanProposal, now: string): PlanProposal | { error: string } {
  const replans = p.actions.filter((a): a is Extract<Action, { type: 'REPLAN' }> => a.type === 'REPLAN');
  if (!replans.length) return p;
  const concrete = p.actions.filter((a) => a.type !== 'REPLAN');
  let preview = ws;
  try {
    if (concrete.some((a) => !('confirmed' in a) || a.confirmed)) {
      const safe = concrete.filter((a) => !('confirmed' in a) || a.confirmed);
      if (safe.length) preview = applyActions(ws, safe, { now, newId }).workspace;
    }
  } catch (e) {
    return { error: e instanceof TransactionError ? e.code : 'SCHEMA_INVALID' };
  }
  const r = replans[replans.length - 1]!;
  const res = schedule({ workspace: preview, now, strategy: r.strategy, fromDate: r.fromDate, horizonDays: r.horizonDays, newId });
  // scheduler removals target blocks that exist in the real workspace (or were created in this proposal)
  return {
    ...p,
    actions: [...concrete, ...res.actions],
    warnings: [...p.warnings, ...res.warnings],
    unallocated: [...p.unallocated, ...res.unallocated],
  };
}
