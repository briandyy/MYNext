import {
  Workspace as WorkspaceSchema,
  Action as ActionSchema,
  type ChangeSet,
  type Event,
  type EventPatch,
  type EventTarget,
  type Journey,
  type Place,
  type PlanProposal,
  type RestoreAction,
  type Series,
  type Task,
  type Workspace,
  type WorkspaceAction,
  Task as TaskSchema,
} from '../contracts';
import { countBefore, keyToWall, occurrenceAt, shiftKey, untilBeforeKey, withRulePart, wallToKey } from './recurrence';
import { localKeyOf } from './time';

export class TransactionError extends Error {
  constructor(
    public code:
      | 'REVISION_CONFLICT'
      | 'SCHEMA_INVALID'
      | 'UNKNOWN_TARGET'
      | 'SCOPE_REQUIRED'
      | 'CONFIRMATION_REQUIRED'
      | 'NOT_APPLICABLE'
      | 'NOTHING_TO_UNDO',
    public detail?: string,
  ) {
    super(`${code}${detail ? `: ${detail}` : ''}`);
  }
}

type Collection = 'events' | 'series' | 'tasks' | 'journeys' | 'places';
type Entity = Event | Series | Task | Journey | Place;

export interface ApplyOptions {
  now: string;
  newId: (prefix: string) => string;
  proposalId?: string;
  summaryCodes?: string[];
  /** keep history bounded */
  historyLimit?: number;
}

const HISTORY_LIMIT = 50;

class Draft {
  ws: Workspace;
  private prior: Record<Collection, Map<string, Entity | null>> = {
    events: new Map(),
    series: new Map(),
    tasks: new Map(),
    journeys: new Map(),
    places: new Map(),
  };
  priorPrefs: Workspace['preferences'] | null = null;

  constructor(ws: Workspace) {
    this.ws = structuredClone(ws);
  }
  private list<C extends Collection>(c: C) {
    return this.ws[c] as unknown as Entity[];
  }
  get<T extends Entity>(c: Collection, id: string): T | undefined {
    return this.list(c).find((e) => e.id === id) as T | undefined;
  }
  private remember(c: Collection, id: string) {
    if (this.prior[c].has(id)) return;
    const cur = this.get(c, id);
    this.prior[c].set(id, cur ? structuredClone(cur) : null);
  }
  upsert(c: Collection, entity: Entity) {
    this.remember(c, entity.id);
    const arr = this.list(c);
    const i = arr.findIndex((e) => e.id === entity.id);
    if (i >= 0) arr[i] = entity;
    else arr.push(entity);
  }
  remove(c: Collection, id: string) {
    this.remember(c, id);
    const arr = this.list(c);
    const i = arr.findIndex((e) => e.id === id);
    if (i >= 0) arr.splice(i, 1);
  }
  inverse(): RestoreAction {
    const upsert = { events: [], series: [], tasks: [], journeys: [], places: [] } as unknown as RestoreAction['upsert'];
    const remove = { events: [], series: [], tasks: [], journeys: [], places: [] } as RestoreAction['remove'];
    for (const c of Object.keys(this.prior) as Collection[]) {
      for (const [id, prev] of this.prior[c]) {
        if (prev) (upsert[c] as Entity[]).push(prev);
        else remove[c].push(id);
      }
    }
    return { type: 'RESTORE', upsert, remove, ...(this.priorPrefs ? { preferences: this.priorPrefs } : {}) };
  }
}

function requireScope(target: EventTarget, scope: string | undefined): 'this' | 'following' | 'all' | undefined {
  if ('seriesId' in target) {
    if (!scope) throw new TransactionError('SCOPE_REQUIRED');
    return scope as 'this' | 'following' | 'all';
  }
  return undefined;
}

function seriesOf(d: Draft, target: EventTarget): Series {
  if (!('seriesId' in target)) throw new TransactionError('UNKNOWN_TARGET');
  const s = d.get<Series>('series', target.seriesId);
  if (!s) throw new TransactionError('UNKNOWN_TARGET', target.seriesId);
  if (!occurrenceAt(s, target.occurrenceKey)) throw new TransactionError('UNKNOWN_TARGET', target.occurrenceKey);
  return s;
}

/** Split a series at `key`: original ends before key; returns the new series covering key onward (not yet stored). */
function splitSeries(d: Draft, s: Series, key: string, newId: string): Series {
  const original = structuredClone(s);
  const count = /COUNT=(\d+)/.exec(s.rrule)?.[1];
  const before = countBefore(s, key);
  original.rrule = count ? withRulePart(s.rrule, 'COUNT', String(before)) : withRulePart(s.rrule, 'UNTIL', untilBeforeKey(key));
  const occ = occurrenceAt(s, key)!;
  const tail: Series = {
    id: newId,
    rrule: count ? withRulePart(s.rrule, 'COUNT', String(Math.max(1, Number(count) - before))) : s.rrule,
    timezone: s.timezone,
    template: { ...structuredClone(s.template), id: newId, startAt: occ.startAt, endAt: occ.endAt, ...(occ.allDay ? { allDay: occ.allDay } : {}) },
    exclusions: s.exclusions.filter((k) => k >= key),
    overrides: Object.fromEntries(Object.entries(s.overrides).filter(([k]) => k > key)),
  };
  // the split occurrence itself becomes the new template; keep its override fields except timing
  const ov = s.overrides[key];
  if (ov) {
    const { startAt: _s, endAt: _e, ...rest } = ov;
    Object.assign(tail.template, rest);
  }
  original.exclusions = s.exclusions.filter((k) => k < key);
  original.overrides = Object.fromEntries(Object.entries(s.overrides).filter(([k]) => k < key));
  if (before === 0) d.remove('series', s.id);
  else d.upsert('series', original);
  return tail;
}

function rekeySeries(s: Series, deltaMin: number): Series {
  if (deltaMin === 0) return s;
  return {
    ...s,
    exclusions: s.exclusions.map((k) => shiftKey(k, deltaMin)),
    overrides: Object.fromEntries(Object.entries(s.overrides).map(([k, v]) => [shiftKey(k, deltaMin), v])),
  };
}

function patchSeriesTemplate(s: Series, patch: EventPatch): Series {
  const template = { ...s.template, ...patch, id: s.template.id };
  let next: Series = { ...s, template };
  if (patch.startAt && s.template.startAt) {
    const oldKey = localKeyOf(s.template.startAt, s.timezone);
    const newKey = localKeyOf(patch.startAt, s.timezone);
    const delta = Math.round((keyToWall(newKey).getTime() - keyToWall(oldKey).getTime()) / 60000);
    next = rekeySeries(next, delta);
    // RRULE BYDAY must follow the new weekday when the whole series moves to another day
    const dayShift = Math.round((Date.parse(newKey.slice(0, 10)) - Date.parse(oldKey.slice(0, 10))) / 86400000);
    const byday = /BYDAY=([A-Z,]+)/.exec(s.rrule)?.[1];
    if (byday && dayShift !== 0) {
      const codes = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
      const moved = byday.split(',').map((c) => codes[(codes.indexOf(c) + dayShift + 700) % 7]!);
      next = { ...next, rrule: withRulePart(next.rrule, 'BYDAY', moved.join(',')) };
    }
  }
  return next;
}

/** Apply a patch to an event or an occurrence with an explicit scope. */
function patchTarget(d: Draft, target: EventTarget, scopeIn: string | undefined, patch: EventPatch, opts: ApplyOptions) {
  const scope = requireScope(target, scopeIn);
  if ('eventId' in target) {
    const e = d.get<Event>('events', target.eventId);
    if (!e) throw new TransactionError('UNKNOWN_TARGET', target.eventId);
    d.upsert('events', { ...e, ...patch, id: e.id });
    return;
  }
  const s = seriesOf(d, target);
  const occ = occurrenceAt(s, target.occurrenceKey)!;
  if (scope === 'this') {
    const prev = s.overrides[target.occurrenceKey] ?? {};
    d.upsert('series', { ...s, overrides: { ...s.overrides, [target.occurrenceKey]: { ...prev, ...patch } } });
    return;
  }
  // translate a timing patch on an occurrence into a template patch (delta applied to template)
  const toTemplatePatch = (base: Series): EventPatch => {
    const p: EventPatch = { ...patch };
    if (patch.startAt && occ.startAt && base.template.startAt) {
      const delta = Date.parse(patch.startAt) - Date.parse(occ.startAt);
      const dur = Date.parse(patch.endAt ?? occ.endAt!) - Date.parse(patch.startAt);
      p.startAt = new Date(Date.parse(base.template.startAt) + delta).toISOString();
      p.endAt = new Date(Date.parse(p.startAt) + dur).toISOString();
    } else if (patch.endAt && occ.startAt && base.template.startAt) {
      const dur = Date.parse(patch.endAt) - Date.parse(occ.startAt);
      p.endAt = new Date(Date.parse(base.template.startAt) + dur).toISOString();
    }
    return p;
  };
  if (scope === 'all') {
    d.upsert('series', patchSeriesTemplate(s, toTemplatePatch(s)));
    return;
  }
  const tail = splitSeries(d, s, target.occurrenceKey, opts.newId('ser'));
  d.upsert('series', patchSeriesTemplate(tail, toTemplatePatch(tail)));
}

function applyOne(d: Draft, a: WorkspaceAction, opts: ApplyOptions) {
  switch (a.type) {
    case 'CREATE_EVENT': {
      if (a.place) d.upsert('places', a.place);
      if (a.journey) d.upsert('journeys', a.journey);
      if (a.recurrence) {
        const id = a.event.id;
        const template: Event = { ...a.event };
        delete template.seriesId;
        delete template.occurrenceKey;
        d.upsert('series', { id, template, rrule: a.recurrence.rrule, timezone: a.event.timezone, exclusions: [], overrides: {} });
      } else d.upsert('events', a.event);
      return;
    }
    case 'MOVE_EVENT':
      return patchTarget(d, a.target, a.scope, { startAt: a.to.startAt, endAt: a.to.endAt }, opts);
    case 'RESIZE_EVENT':
      return patchTarget(d, a.target, a.scope, { endAt: a.endAt }, opts);
    case 'UPDATE_EVENT':
      if (a.place) d.upsert('places', a.place);
      return patchTarget(d, a.target, a.scope, a.patch, opts);
    case 'CANCEL_EVENT':
      if (!a.confirmed) throw new TransactionError('CONFIRMATION_REQUIRED', 'CANCEL_EVENT');
      return patchTarget(d, a.target, a.scope, { status: 'cancelled' }, opts);
    case 'MARK_MISSED':
      return patchTarget(d, a.target, 'this', { status: 'missed' }, opts);
    case 'REMOVE_EVENT': {
      if (!a.confirmed) throw new TransactionError('CONFIRMATION_REQUIRED', 'REMOVE_EVENT');
      const scope = requireScope(a.target, a.scope);
      if ('eventId' in a.target) {
        const e = d.get<Event>('events', a.target.eventId);
        if (!e) throw new TransactionError('UNKNOWN_TARGET', a.target.eventId);
        d.remove('events', e.id);
        if (e.journeyId) {
          d.remove('journeys', e.journeyId);
        }
        return;
      }
      const s = seriesOf(d, a.target);
      if (scope === 'this') d.upsert('series', { ...s, exclusions: [...new Set([...s.exclusions, a.target.occurrenceKey])] });
      else if (scope === 'all') d.remove('series', s.id);
      else {
        splitSeries(d, s, a.target.occurrenceKey, opts.newId('ser')); // tail discarded
      }
      return;
    }
    case 'CREATE_TASK':
      d.upsert('tasks', a.task);
      return;
    case 'UPDATE_TASK': {
      const t = d.get<Task>('tasks', a.taskId);
      if (!t) throw new TransactionError('UNKNOWN_TARGET', a.taskId);
      const next = TaskSchema.safeParse({ ...t, ...a.patch, id: t.id });
      if (!next.success) throw new TransactionError('SCHEMA_INVALID', next.error.issues[0]?.message);
      d.upsert('tasks', next.data);
      return;
    }
    case 'CANCEL_TASK': {
      if (!a.confirmed) throw new TransactionError('CONFIRMATION_REQUIRED', 'CANCEL_TASK');
      const t = d.get<Task>('tasks', a.taskId);
      if (!t) throw new TransactionError('UNKNOWN_TARGET', a.taskId);
      d.upsert('tasks', { ...t, status: 'cancelled' });
      return;
    }
    case 'MARK_COMPLETE': {
      if (a.taskId) {
        const t = d.get<Task>('tasks', a.taskId);
        if (!t) throw new TransactionError('UNKNOWN_TARGET', a.taskId);
        d.upsert('tasks', { ...t, status: 'completed', completedMinutes: t.estimateMinutes ?? t.completedMinutes });
      }
      if (a.target) {
        patchTarget(d, a.target, 'this', { status: 'completed' }, opts);
        if ('eventId' in a.target) {
          const e = d.get<Event>('events', a.target.eventId);
          if (e?.kind === 'taskBlock' && e.taskId && e.startAt && e.endAt) {
            const t = d.get<Task>('tasks', e.taskId);
            if (t && t.status === 'open') {
              const add = Math.round((Date.parse(e.endAt) - Date.parse(e.startAt)) / 60000);
              const cap = t.estimateMinutes ?? Number.MAX_SAFE_INTEGER;
              d.upsert('tasks', { ...t, completedMinutes: Math.min(cap, t.completedMinutes + add) });
            }
          }
        }
      }
      return;
    }
    case 'BLOCK_TIME':
      d.upsert('events', {
        id: a.id,
        title: a.title ?? 'Unavailable',
        kind: 'unavailable',
        startAt: a.range.startAt,
        endAt: a.range.endAt,
        timezone: a.timezone,
        fixed: true,
        status: 'planned',
        origin: 'assistant',
      });
      return;
    case 'UNBLOCK_TIME': {
      const e = d.get<Event>('events', a.eventId);
      if (!e || e.kind !== 'unavailable') throw new TransactionError('UNKNOWN_TARGET', a.eventId);
      d.remove('events', a.eventId);
      return;
    }
    case 'UPDATE_PREFERENCES':
      if (!d.priorPrefs) d.priorPrefs = structuredClone(d.ws.preferences);
      d.ws.preferences = { ...d.ws.preferences, ...a.patch };
      return;
    case 'REPLAN':
      throw new TransactionError('NOT_APPLICABLE', 'REPLAN must be expanded by the scheduler before apply');
    case 'UNDO':
      throw new TransactionError('NOT_APPLICABLE', 'use undoChangeSet');
    case 'RESTORE': {
      for (const c of ['events', 'series', 'tasks', 'journeys', 'places'] as const) {
        for (const id of a.remove[c]) d.remove(c, id);
        for (const e of a.upsert[c] as Entity[]) d.upsert(c, e);
      }
      if (a.preferences) {
        if (!d.priorPrefs) d.priorPrefs = structuredClone(d.ws.preferences);
        d.ws.preferences = a.preferences;
      }
      return;
    }
  }
}

function checkReferences(ws: Workspace) {
  const tasks = new Set(ws.tasks.map((t) => t.id));
  const journeys = new Set(ws.journeys.map((j) => j.id));
  const places = new Set(ws.places.map((p) => p.id));
  const ids = new Set<string>();
  for (const e of [...ws.events, ...ws.series.map((s) => s.template)]) {
    if (ids.has(e.id)) throw new TransactionError('SCHEMA_INVALID', `duplicate id ${e.id}`);
    ids.add(e.id);
    if (e.taskId && !tasks.has(e.taskId)) throw new TransactionError('SCHEMA_INVALID', `unknown task ${e.taskId}`);
    if (e.journeyId && !journeys.has(e.journeyId)) throw new TransactionError('SCHEMA_INVALID', `unknown journey ${e.journeyId}`);
    if (e.placeId && !places.has(e.placeId)) throw new TransactionError('SCHEMA_INVALID', `unknown place ${e.placeId}`);
  }
}

export interface ApplyResult {
  workspace: Workspace;
  changeSet: ChangeSet;
}

/**
 * Atomic, all-or-nothing application. Validates every action, the resulting workspace schema and references.
 * Records a RESTORE inverse so undo restores events, series exceptions, tasks, journeys, places and preferences.
 */
export function applyActions(ws: Workspace, actions: WorkspaceAction[], opts: ApplyOptions): ApplyResult {
  if (actions.length === 0) throw new TransactionError('NOT_APPLICABLE', 'no actions');
  for (const a of actions) {
    if (a.type === 'RESTORE') continue;
    const r = ActionSchema.safeParse(a);
    if (!r.success) throw new TransactionError('SCHEMA_INVALID', `${a.type}: ${r.error.issues[0]?.message}`);
  }
  const d = new Draft(ws);
  for (const a of actions) applyOne(d, a, opts);
  const next = d.ws;
  next.revision = ws.revision + 1;
  const changeSet: ChangeSet = {
    id: opts.newId('chg'),
    ...(opts.proposalId ? { proposalId: opts.proposalId } : {}),
    fromRevision: ws.revision,
    toRevision: next.revision,
    appliedAt: opts.now,
    inverse: [d.inverse()],
    summaryCodes: opts.summaryCodes ?? summarize(actions),
  };
  next.history = [...ws.history, changeSet].slice(-(opts.historyLimit ?? HISTORY_LIMIT));
  const parsed = WorkspaceSchema.safeParse(next);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new TransactionError('SCHEMA_INVALID', `${i?.path.join('.')}: ${i?.message}`);
  }
  checkReferences(parsed.data);
  return { workspace: parsed.data, changeSet };
}

export function applyProposal(ws: Workspace, p: PlanProposal, opts: ApplyOptions, selected?: number[]): ApplyResult {
  if (p.baseRevision !== ws.revision) throw new TransactionError('REVISION_CONFLICT', `${p.baseRevision} != ${ws.revision}`);
  const actions = selected ? p.actions.filter((_, i) => selected.includes(i)) : p.actions;
  return applyActions(ws, actions, { ...opts, proposalId: p.proposalId });
}

/** Undo the most recent non-undone change set (stack semantics). */
export function undoLatest(ws: Workspace, opts: ApplyOptions): ApplyResult {
  const target = [...ws.history].reverse().find((c) => !c.undone && !c.summaryCodes.includes('UNDO'));
  if (!target) throw new TransactionError('NOTHING_TO_UNDO');
  return undoChangeSet(ws, target.id, opts);
}

export function undoChangeSet(ws: Workspace, changeSetId: string, opts: ApplyOptions): ApplyResult {
  const cs = ws.history.find((c) => c.id === changeSetId);
  if (!cs || cs.undone) throw new TransactionError('NOTHING_TO_UNDO');
  const later = ws.history.filter((c) => c.toRevision > cs.toRevision && !c.undone && !c.summaryCodes.includes('UNDO'));
  if (later.length) throw new TransactionError('REVISION_CONFLICT', 'newer changes must be undone first');
  const inverse = cs.inverse[0] as RestoreAction;
  const res = applyActions(ws, [inverse], { ...opts, summaryCodes: ['UNDO'] });
  res.workspace.history = res.workspace.history.map((c) => (c.id === cs.id ? { ...c, undone: true } : c));
  return res;
}

export function summarize(actions: WorkspaceAction[]): string[] {
  const counts = new Map<string, number>();
  for (const a of actions) counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
  return [...counts.entries()].map(([k, v]) => `${k}:${v}`);
}

export { wallToKey };
