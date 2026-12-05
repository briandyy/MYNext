import type { Action, Event, PlanProposal, Strategy, Task, Workspace } from '../contracts';
import { eventsInRange } from './query';
import { addDays, isoWeekday, toMinutes, zonedToInstant } from './time';

/**
 * Deterministic local planner (PRD §8.2). Places flexible task blocks into free time; never moves fixed events,
 * never schedules in the past, preserves completed effort, keeps unfit work visible as `unallocated`.
 */

export interface SchedulerInput {
  workspace: Workspace;
  now: string;
  strategy: Strategy;
  fromDate: string; // local date in planning zone
  horizonDays?: number; // default 7, max 14
  taskIds?: string[]; // restrict to these tasks
  newId: (prefix: string) => string;
}

interface Interval {
  start: number;
  end: number;
}

const STEP = 15 * 60000;
const ceilStep = (t: number) => Math.ceil(t / STEP) * STEP;
const IMPORTANCE = { low: 1, normal: 2, high: 3 } as const;
const MAX_BLOCK_MIN: Record<Strategy, number> = { balanced: 90, importance: 120, urgency: 120, efficiency: 150, recovery: 60 };

function deadlineMs(t: Task, tz: string): number {
  if (t.dueAt) return Date.parse(t.dueAt);
  if (t.dueDate) return Date.parse(zonedToInstant(addDays(t.dueDate, 1), '00:00', tz)); // end of local day
  return Number.POSITIVE_INFINITY;
}

function subtract(free: Interval[], busy: Interval): Interval[] {
  const out: Interval[] = [];
  for (const f of free) {
    if (busy.end <= f.start || busy.start >= f.end) {
      out.push(f);
      continue;
    }
    if (busy.start > f.start) out.push({ start: f.start, end: busy.start });
    if (busy.end < f.end) out.push({ start: busy.end, end: f.end });
  }
  return out;
}

export interface ScheduleResult {
  actions: Action[];
  unallocated: PlanProposal['unallocated'];
  warnings: PlanProposal['warnings'];
  placed: { taskId: string; startAt: string; endAt: string }[];
}

export function schedule(input: SchedulerInput): ScheduleResult {
  const { workspace: ws, strategy } = input;
  const tz = ws.preferences.timezone;
  const horizon = Math.min(14, Math.max(1, input.horizonDays ?? 7));
  const nowMs = Date.parse(input.now);
  const rangeStart = zonedToInstant(input.fromDate, '00:00', tz);
  const rangeEnd = zonedToInstant(addDays(input.fromDate, horizon), '00:00', tz);
  const av = ws.preferences.availability;
  const rest = av.restMinutesBetween * 60000;

  const openTasks = ws.tasks
    .filter((t) => t.status === 'open')
    .filter((t) => !input.taskIds || input.taskIds.includes(t.id));
  const openIds = new Set(openTasks.map((t) => t.id));

  const all = eventsInRange(ws, rangeStart, rangeEnd);
  // flexible future blocks for tasks being replanned are released and re-placed
  const released: Event[] = all.filter(
    (e) =>
      e.kind === 'taskBlock' &&
      !e.fixed &&
      !e.seriesId &&
      e.status === 'planned' &&
      e.taskId !== undefined &&
      openIds.has(e.taskId) &&
      e.startAt !== undefined &&
      Date.parse(e.startAt) >= nowMs,
  );
  const releasedIds = new Set(released.map((e) => e.id));
  const busy = all.filter((e) => e.startAt && e.status !== 'cancelled' && !releasedIds.has(e.id));

  // free intervals per day within planning hours
  let free: Interval[] = [];
  for (let i = 0; i < horizon; i++) {
    const date = addDays(input.fromDate, i);
    const s = Date.parse(zonedToInstant(date, av.dayStart, tz));
    const e = Date.parse(zonedToInstant(date, av.dayEnd, tz));
    let day: Interval[] = [{ start: Math.max(s, ceilStep(nowMs)), end: e }].filter((x) => x.end > x.start);
    const wd = isoWeekday(date);
    for (const p of av.protected.filter((p) => p.weekday === wd)) {
      day = subtract(day, { start: Date.parse(zonedToInstant(date, p.start, tz)), end: Date.parse(zonedToInstant(date, p.end, tz)) });
    }
    for (const x of av.dateExceptions.filter((x) => x.date === date)) {
      day = subtract(day, { start: Date.parse(zonedToInstant(date, x.start, tz)), end: Date.parse(zonedToInstant(date, x.end, tz)) });
    }
    free.push(...day);
  }
  for (const b of busy) {
    free = subtract(free, { start: Date.parse(b.startAt!) - rest, end: Date.parse(b.endAt!) + rest });
  }
  free = free.filter((f) => f.end - f.start >= STEP).sort((a, b) => a.start - b.start);

  // remaining effort: estimate − completed − minutes in kept (fixed / past) blocks that are still planned
  const keptMinutes = new Map<string, number>();
  for (const e of busy) {
    if (e.kind === 'taskBlock' && e.taskId && e.status === 'planned' && Date.parse(e.startAt!) >= nowMs) {
      keptMinutes.set(e.taskId, (keptMinutes.get(e.taskId) ?? 0) + (Date.parse(e.endAt!) - Date.parse(e.startAt!)) / 60000);
    }
  }
  const missedTasks = new Set(all.filter((e) => e.status === 'missed' && e.taskId).map((e) => e.taskId!));

  const unallocated: ScheduleResult['unallocated'] = [];
  const warnings: ScheduleResult['warnings'] = [];
  const candidates: { task: Task; remaining: number; deadline: number }[] = [];
  for (const t of openTasks) {
    if (t.estimateMinutes === undefined) {
      warnings.push({ code: 'NEEDS_ESTIMATE', params: { title: t.title } });
      continue;
    }
    const remaining = Math.max(0, t.estimateMinutes - t.completedMinutes - (keptMinutes.get(t.id) ?? 0));
    if (remaining <= 0) continue;
    candidates.push({ task: t, remaining, deadline: deadlineMs(t, tz) });
  }

  const score = (c: (typeof candidates)[number]): number[] => {
    const slackH = Number.isFinite(c.deadline) ? (c.deadline - nowMs) / 3600000 - c.remaining / 60 : 1e6;
    const imp = IMPORTANCE[c.task.importance];
    switch (strategy) {
      case 'importance':
        return [-imp, slackH];
      case 'urgency':
        return [slackH, -imp];
      case 'efficiency':
        return [-c.remaining, slackH];
      case 'recovery':
        return [missedTasks.has(c.task.id) ? 0 : 1, slackH, -imp];
      case 'balanced':
      default:
        return [slackH / imp, -imp];
    }
  };
  const cmp = (a: (typeof candidates)[number], b: (typeof candidates)[number]) => {
    const sa = score(a);
    const sb = score(b);
    for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sa[i]! - sb[i]!;
    return a.deadline - b.deadline || a.task.id.localeCompare(b.task.id);
  };
  // dependencies first (stable topological pass over the scored order)
  const ordered = [...candidates].sort(cmp);
  const byId = new Map(ordered.map((c) => [c.task.id, c]));
  const done = new Set(ws.tasks.filter((t) => t.status === 'completed').map((t) => t.id));
  const sequence: typeof ordered = [];
  const visit = (c: (typeof ordered)[number], stack: Set<string>) => {
    if (sequence.includes(c) || stack.has(c.task.id)) return;
    stack.add(c.task.id);
    for (const dep of c.task.dependencies ?? []) {
      const dc = byId.get(dep);
      if (dc) visit(dc, stack);
    }
    sequence.push(c);
  };
  for (const c of ordered) visit(c, new Set());

  const placed: ScheduleResult['placed'] = [];
  const lastEnd = new Map<string, number>();
  const maxBlock = MAX_BLOCK_MIN[strategy] * 60000;

  for (const c of sequence) {
    const deps = c.task.dependencies ?? [];
    // a dependency that still needs scheduling but could not be placed blocks this task
    const unmet = deps.filter((d) => !done.has(d) && byId.has(d) && !lastEnd.has(d));
    if (unmet.length) {
      unallocated.push({ taskId: c.task.id, minutes: c.remaining, reasonCode: 'DEPENDENCY_UNMET' });
      continue;
    }
    const notBefore = Math.max(0, ...deps.map((d) => lastEnd.get(d) ?? 0));
    const minChunk = (c.task.minChunkMinutes ?? 30) * 60000;
    let remaining = c.remaining * 60000;
    for (let i = 0; i < free.length && remaining > 0; i++) {
      const f = free[i]!;
      const start = Math.max(f.start, notBefore);
      const limit = Math.min(f.end, c.deadline);
      const avail = limit - start;
      const need = Math.min(remaining, maxBlock);
      if (avail < Math.min(minChunk, remaining)) continue;
      const len = Math.floor(Math.min(need, avail) / STEP) * STEP || Math.min(need, avail);
      if (len <= 0) continue;
      const end = start + len;
      placed.push({ taskId: c.task.id, startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString() });
      remaining -= len;
      lastEnd.set(c.task.id, end);
      // consume interval (keep rest after the block)
      const replace: Interval[] = [];
      if (start - f.start >= STEP) replace.push({ start: f.start, end: start });
      if (f.end - (end + rest) >= STEP) replace.push({ start: end + rest, end: f.end });
      free.splice(i, 1, ...replace);
      i += replace.length - 1;
    }
    if (remaining > 0) {
      unallocated.push({
        taskId: c.task.id,
        minutes: Math.ceil(remaining / 60000),
        reasonCode: Number.isFinite(c.deadline) && c.deadline < Date.parse(rangeEnd) ? 'NO_TIME_BEFORE_DEADLINE' : 'NO_FREE_TIME_IN_HORIZON',
      });
    }
  }

  // diff against released blocks: unchanged blocks are kept (no churn)
  const actions: Action[] = [];
  const keepIds = new Set<string>();
  const newPlaced = placed.filter((p) => {
    const same = released.find((r) => r.taskId === p.taskId && r.startAt === p.startAt && r.endAt === p.endAt && !keepIds.has(r.id));
    if (same) {
      keepIds.add(same.id);
      return false;
    }
    return true;
  });
  for (const r of released) if (!keepIds.has(r.id)) actions.push({ type: 'REMOVE_EVENT', target: { eventId: r.id }, confirmed: true });
  for (const p of newPlaced) {
    const t = ws.tasks.find((x) => x.id === p.taskId)!;
    actions.push({
      type: 'CREATE_EVENT',
      event: {
        id: input.newId('blk'),
        title: t.title,
        kind: 'taskBlock',
        startAt: p.startAt,
        endAt: p.endAt,
        timezone: tz,
        fixed: false,
        status: 'planned',
        taskId: t.id,
        origin: 'scheduler',
      },
    });
  }
  return { actions, unallocated, warnings, placed };
}

/** Short helper used by forms: minutes of a HH:mm range. */
export function rangeMinutes(start: string, end: string): number {
  return toMinutes(end) - toMinutes(start);
}
