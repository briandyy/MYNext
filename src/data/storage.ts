import { Workspace as WorkspaceSchema, WORKSPACE_SCHEMA_VERSION, type Action, type RestoreAction, type Workspace } from '@shared/contracts';
import { addDays, defaultPreferences, emptyWorkspace, localDateOf, zonedToInstant, buildRRule, isoWeekday, weekdayCodeOf } from '@shared/domain';

/**
 * Local-first persistence: one versioned localStorage key (small JSON workspace; no attachments ever stored).
 * Writes are whole-document and happen only after a transaction validated the new state → logically atomic.
 * Other tabs are notified through the `storage` event; stale proposals then fail the revision check.
 */
export const STORAGE_KEY = 'mynext.workspace.v1';
const CORRUPT_KEY = 'mynext.workspace.corrupt';

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;
/** schemaVersion N → N+1. Empty today; v1 is the first frozen shape. */
const MIGRATIONS: Record<number, Migration> = {};

export function migrate(raw: unknown): Workspace {
  let obj = raw as Record<string, unknown>;
  let v = Number(obj?.schemaVersion ?? 0);
  while (v < WORKSPACE_SCHEMA_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`no migration from ${v}`);
    obj = m(obj);
    v = Number(obj.schemaVersion);
  }
  return WorkspaceSchema.parse(obj);
}

export type LoadResult = { workspace: Workspace; recovered: boolean };

export function loadWorkspace(): LoadResult {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return { workspace: emptyWorkspace(defaultPreferences()), recovered: false };
  try {
    return { workspace: migrate(JSON.parse(raw)), recovered: false };
  } catch {
    // keep the unreadable copy for manual recovery, never silently overwrite it
    localStorage.setItem(CORRUPT_KEY, raw);
    return { workspace: emptyWorkspace(defaultPreferences()), recovered: true };
  }
}

export function saveWorkspace(ws: Workspace) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(ws));
}

export function exportBackup(ws: Workspace): Blob {
  return new Blob([JSON.stringify({ app: 'mynext', exportedAt: new Date().toISOString(), workspace: ws }, null, 2)], { type: 'application/json' });
}

export function parseBackup(text: string): Workspace {
  const obj = JSON.parse(text) as { app?: string; workspace?: unknown };
  if (obj.app !== 'mynext' || !obj.workspace) throw new Error('not a MYNext backup');
  return migrate(obj.workspace);
}

export function deleteAllLocalData() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('mynext.')) localStorage.removeItem(k);
}

/**
 * Opt-in example data ("Try with example data"). Every entity is origin "sample" so it can be cleared on its own;
 * it is applied through the normal transaction (so it is undoable) and never overwrites user data.
 */
export function sampleActions(ws: Workspace, now: string, newId: (p: string) => string): Action[] {
  const tz = ws.preferences.timezone;
  const today = localDateOf(now, tz);
  const tomorrow = addDays(today, 1);
  const at = (d: string, t: string) => zonedToInstant(d, t, tz);
  let tue = today;
  while (isoWeekday(tue) !== 2) tue = addDays(tue, 1);
  const klcc = newId('plc');
  const office = newId('plc');
  const report = newId('tsk');
  const slides = newId('tsk');
  return [
    { type: 'CREATE_TASK', task: { id: report, title: 'Finish project report', estimateMinutes: 180, completedMinutes: 30, importance: 'high', status: 'open', dueDate: addDays(today, 3), origin: 'sample' } },
    { type: 'CREATE_TASK', task: { id: slides, title: 'Prepare demo slides', estimateMinutes: 90, completedMinutes: 0, importance: 'normal', status: 'open', dueDate: addDays(today, 2), origin: 'sample' } },
    { type: 'CREATE_TASK', task: { id: newId('tsk'), title: 'Buy groceries', estimateMinutes: 30, completedMinutes: 0, importance: 'low', status: 'open', origin: 'sample' } },
    {
      type: 'CREATE_EVENT',
      place: { id: klcc, label: 'Suria KLCC', coordinates: { lat: 3.1579, lon: 101.7123 }, source: 'manual', storagePolicy: 'user', confirmed: true },
      event: { id: newId('evt'), title: 'Dentist appointment', kind: 'event', startAt: at(tomorrow, '10:30'), endAt: at(tomorrow, '11:15'), timezone: tz, fixed: true, status: 'planned', placeId: klcc, origin: 'sample' },
    },
    {
      type: 'CREATE_EVENT',
      place: { id: office, label: 'TRX office', coordinates: { lat: 3.1425, lon: 101.7208 }, source: 'manual', storagePolicy: 'user', confirmed: true },
      event: { id: newId('ser'), title: 'Team meeting', kind: 'event', startAt: at(tue, '10:00'), endAt: at(tue, '11:00'), timezone: tz, fixed: true, status: 'planned', placeId: office, origin: 'sample' },
      recurrence: { rrule: buildRRule({ kind: 'weekly', weekdays: [weekdayCodeOf(2)], end: { type: 'count', count: 10 } })! },
    },
    { type: 'CREATE_EVENT', event: { id: newId('evt'), title: 'Gym', kind: 'event', startAt: at(today, '18:30'), endAt: at(today, '19:30'), timezone: tz, fixed: false, status: 'planned', origin: 'sample' } },
    { type: 'CREATE_EVENT', event: { id: newId('evt'), title: 'Lunch with Aisyah', kind: 'event', startAt: at(today, '12:30'), endAt: at(today, '13:30'), timezone: tz, fixed: true, status: 'planned', origin: 'sample' } },
    { type: 'CREATE_EVENT', event: { id: newId('blk'), title: 'Finish project report', kind: 'taskBlock', startAt: at(today, '09:00'), endAt: at(today, '10:00'), timezone: tz, fixed: false, status: 'planned', taskId: report, origin: 'sample' } },
  ];
}

export function clearSampleActions(ws: Workspace): RestoreAction {
  const sampleTasks = ws.tasks.filter((t) => t.origin === 'sample').map((t) => t.id);
  const sampleEvents = ws.events.filter((e) => e.origin === 'sample' || (e.taskId && sampleTasks.includes(e.taskId))).map((e) => e.id);
  const sampleSeries = ws.series.filter((s) => s.template.origin === 'sample').map((s) => s.id);
  const stillUsed = new Set([...ws.events.filter((e) => !sampleEvents.includes(e.id)).map((e) => e.placeId), ...ws.series.filter((s) => !sampleSeries.includes(s.id)).map((s) => s.template.placeId)]);
  const placeIds = new Set([...ws.events.filter((e) => sampleEvents.includes(e.id)).map((e) => e.placeId), ...ws.series.filter((s) => sampleSeries.includes(s.id)).map((s) => s.template.placeId)]);
  return {
    type: 'RESTORE',
    upsert: { events: [], series: [], tasks: [], journeys: [], places: [] },
    remove: {
      events: sampleEvents,
      series: sampleSeries,
      tasks: sampleTasks,
      journeys: [],
      places: [...placeIds].filter((id): id is string => !!id && !stillUsed.has(id)),
    },
  };
}

export function hasSampleData(ws: Workspace): boolean {
  return ws.events.some((e) => e.origin === 'sample') || ws.series.some((s) => s.template.origin === 'sample') || ws.tasks.some((t) => t.origin === 'sample');
}

export { buildRRule };
