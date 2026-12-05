import { describe, expect, it } from 'vitest';
import {
  applyActions,
  applyProposal,
  buildRRule,
  departureView,
  emptyWorkspace,
  defaultPreferences,
  eventsInRange,
  expandSeries,
  formatClock,
  localKeyOf,
  parseCsv,
  parseIcs,
  reconcile,
  actionsFromReview,
  schedule,
  sequentialIds,
  TransactionError,
  undoLatest,
  zonedToInstant,
  addDays,
} from '@shared/domain';
import type { Action, Event, ExtractedCandidate, StopDeparture, Workspace } from '@shared/contracts';

const TZ = 'Asia/Kuala_Lumpur';
const NOW = '2026-12-07T00:00:00.000Z'; // Mon 7 Dec 2026, 8:00 AM MYT
const ctx = { locale: 'en', timeLocale: 'en-US', timezone: TZ };

function ws(): Workspace {
  return emptyWorkspace(defaultPreferences(TZ, 'en'));
}
function opts(seed = 'a') {
  return { now: NOW, newId: sequentialIds(seed) };
}
function ev(id: string, date: string, s: string, e: string, extra: Partial<Event> = {}): Event {
  return { id, title: id, kind: 'event', startAt: zonedToInstant(date, s, TZ), endAt: zonedToInstant(date, e, TZ), timezone: TZ, fixed: true, status: 'planned', ...extra };
}
const create = (event: Event, rrule?: string): Action => ({ type: 'CREATE_EVENT', event, ...(rrule ? { recurrence: { rrule } } : {}) });

describe('time', () => {
  it('formats midnight and noon as 12-hour', () => {
    expect(formatClock(zonedToInstant('2026-12-07', '00:00', TZ), ctx)).toBe('12:00 AM');
    expect(formatClock(zonedToInstant('2026-12-07', '12:00', TZ), ctx)).toBe('12:00 PM');
    expect(formatClock(zonedToInstant('2026-12-07', '15:12', TZ), ctx)).toBe('3:12 PM');
  });
  it('converts wall time across DST (America/New_York)', () => {
    expect(zonedToInstant('2026-03-08', '01:30', 'America/New_York')).toBe('2026-03-08T06:30:00.000Z'); // EST
    expect(zonedToInstant('2026-03-08', '03:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z'); // EDT
    // nonexistent 2:30 AM resolves forward, not to an invalid instant
    expect(Number.isNaN(Date.parse(zonedToInstant('2026-03-08', '02:30', 'America/New_York')))).toBe(false);
  });
  it('local date arithmetic does not drift', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('recurrence', () => {
  it('weekly multi-day routine expands with exclusions and overrides', () => {
    let w = ws();
    const rrule = buildRRule({ kind: 'weekly', weekdays: ['MO', 'WE'], end: { type: 'count', count: 6 } })!;
    w = applyActions(w, [create(ev('ser_c', '2026-12-07', '09:00', '10:00', { title: 'Class' }), rrule)], opts()).workspace;
    const occ = eventsInRange(w, NOW, '2027-01-31T00:00:00Z');
    expect(occ).toHaveLength(6);
    expect(occ.map((o) => o.occurrenceKey!.slice(0, 10))).toEqual(['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-21', '2026-12-23']);
    // exclude one, move one (this occurrence)
    w = applyActions(w, [{ type: 'REMOVE_EVENT', target: { seriesId: 'ser_c', occurrenceKey: '2026-12-09T09:00' }, scope: 'this', confirmed: true }], opts('b')).workspace;
    w = applyActions(
      w,
      [{ type: 'MOVE_EVENT', target: { seriesId: 'ser_c', occurrenceKey: '2026-12-14T09:00' }, scope: 'this', to: { startAt: zonedToInstant('2026-12-14', '14:00', TZ), endAt: zonedToInstant('2026-12-14', '15:00', TZ) } }],
      opts('c'),
    ).workspace;
    const after = eventsInRange(w, NOW, '2027-01-31T00:00:00Z');
    expect(after).toHaveLength(5);
    const moved = after.find((o) => o.occurrenceKey === '2026-12-14T09:00')!;
    expect(localKeyOf(moved.startAt!, TZ)).toBe('2026-12-14T14:00');
  });

  it('monthly on the 31st skips short months (RFC 5545)', () => {
    let w = ws();
    const rrule = buildRRule({ kind: 'monthly', end: { type: 'count', count: 3 } })!;
    w = applyActions(w, [create(ev('ser_m', '2027-01-31', '10:00', '11:00'), rrule)], opts()).workspace;
    const occ = expandSeries(w.series[0]!, '2027-01-01T00:00:00Z', '2027-12-31T00:00:00Z');
    expect(occ.map((o) => o.occurrenceKey!.slice(0, 10))).toEqual(['2027-01-31', '2027-03-31', '2027-05-31']);
  });

  it('this-and-following splits the series and preserves earlier exceptions', () => {
    let w = ws();
    const rrule = buildRRule({ kind: 'weekly', weekdays: ['MO'], end: { type: 'until', date: '2027-01-31' } })!;
    w = applyActions(w, [create(ev('ser_f', '2026-12-07', '09:00', '10:00'), rrule)], opts()).workspace;
    w = applyActions(w, [{ type: 'UPDATE_EVENT', target: { seriesId: 'ser_f', occurrenceKey: '2026-12-07T09:00' }, scope: 'this', patch: { title: 'Kept exception' } }], opts('b')).workspace;
    w = applyActions(
      w,
      [{ type: 'MOVE_EVENT', target: { seriesId: 'ser_f', occurrenceKey: '2026-12-21T09:00' }, scope: 'following', to: { startAt: zonedToInstant('2026-12-21', '11:00', TZ), endAt: zonedToInstant('2026-12-21', '12:00', TZ) } }],
      opts('c'),
    ).workspace;
    expect(w.series).toHaveLength(2);
    const occ = eventsInRange(w, NOW, '2027-02-01T00:00:00Z');
    const times = occ.map((o) => localKeyOf(o.startAt!, TZ));
    expect(times).toContain('2026-12-14T09:00');
    expect(times).toContain('2026-12-21T11:00');
    expect(times).toContain('2027-01-25T11:00');
    expect(times).not.toContain('2026-12-21T09:00');
    expect(occ.find((o) => o.occurrenceKey === '2026-12-07T09:00')!.title).toBe('Kept exception');
    // no accidental duplicates
    expect(new Set(times).size).toBe(times.length);
  });

  it('series target without scope is rejected', () => {
    let w = ws();
    w = applyActions(w, [create(ev('ser_s', '2026-12-07', '09:00', '10:00'), 'FREQ=DAILY;COUNT=3')], opts()).workspace;
    expect(() =>
      applyActions(w, [{ type: 'MOVE_EVENT', target: { seriesId: 'ser_s', occurrenceKey: '2026-12-08T09:00' }, to: { startAt: NOW, endAt: '2026-12-07T01:00:00.000Z' } }], opts('b')),
    ).toThrow(TransactionError);
  });
});

describe('transactions', () => {
  it('rejects invalid events atomically and leaves workspace untouched', () => {
    const w = ws();
    const bad = ev('evt_bad', '2026-12-07', '10:00', '09:00');
    expect(() => applyActions(w, [create(ev('evt_ok', '2026-12-07', '09:00', '10:00')), create(bad)], opts())).toThrow();
    expect(w.events).toHaveLength(0);
  });
  it('undo restores prior state including series exceptions', () => {
    let w = ws();
    w = applyActions(w, [create(ev('ser_u', '2026-12-07', '09:00', '10:00'), 'FREQ=DAILY;COUNT=5')], opts()).workspace;
    const before = structuredClone(w.series);
    w = applyActions(w, [{ type: 'REMOVE_EVENT', target: { seriesId: 'ser_u', occurrenceKey: '2026-12-08T09:00' }, scope: 'this', confirmed: true }], opts('b')).workspace;
    expect(w.series[0]!.exclusions).toEqual(['2026-12-08T09:00']);
    w = undoLatest(w, opts('c')).workspace;
    expect(w.series).toEqual(before);
    expect(w.history.filter((h) => h.undone)).toHaveLength(1);
  });
  it('stale proposal is rejected', () => {
    const w = ws();
    expect(() =>
      applyProposal(w, { proposalId: 'p1', baseRevision: 3, source: 'fixture', actions: [], warnings: [], unallocated: [], requiresConfirmation: true }, opts()),
    ).toThrow(/REVISION_CONFLICT/);
  });
  it('cancel requires explicit confirmation', () => {
    let w = ws();
    w = applyActions(w, [create(ev('evt_x', '2026-12-07', '09:00', '10:00'))], opts()).workspace;
    expect(() => applyActions(w, [{ type: 'CANCEL_EVENT', target: { eventId: 'evt_x' }, confirmed: false }], opts('b'))).toThrow(/CONFIRMATION_REQUIRED/);
  });
});

describe('scheduler', () => {
  it('fills free time without overlapping fixed events or the past; keeps unallocated work visible', () => {
    let w = ws();
    w = applyActions(
      w,
      [
        create(ev('evt_meet', '2026-12-07', '09:00', '12:00')),
        { type: 'CREATE_TASK', task: { id: 'tsk_r', title: 'Report', estimateMinutes: 120, completedMinutes: 30, importance: 'high', status: 'open', dueDate: '2026-12-07' } },
        { type: 'CREATE_TASK', task: { id: 'tsk_big', title: 'Huge', estimateMinutes: 6000, completedMinutes: 0, importance: 'low', status: 'open', dueDate: '2026-12-07' } },
      ],
      opts(),
    ).workspace;
    const r = schedule({ workspace: w, now: NOW, strategy: 'urgency', fromDate: '2026-12-07', horizonDays: 1, newId: sequentialIds('s') });
    const blocks = r.placed;
    const report = blocks.filter((b) => b.taskId === 'tsk_r').reduce((m, b) => m + (Date.parse(b.endAt) - Date.parse(b.startAt)) / 60000, 0);
    expect(report).toBe(90); // remaining effort only (120 − 30)
    for (const b of blocks) {
      expect(Date.parse(b.startAt)).toBeGreaterThanOrEqual(Date.parse(NOW));
      const meetS = Date.parse(zonedToInstant('2026-12-07', '09:00', TZ));
      const meetE = Date.parse(zonedToInstant('2026-12-07', '12:00', TZ));
      expect(Date.parse(b.endAt) <= meetS || Date.parse(b.startAt) >= meetE).toBe(true);
    }
    expect(r.unallocated.find((u) => u.taskId === 'tsk_big')).toBeTruthy();
    // proposals apply cleanly
    const applied = applyActions(w, r.actions, opts('z')).workspace;
    expect(applied.events.filter((e) => e.kind === 'taskBlock').length).toBe(r.actions.length);
  });
  it('strategies are deterministic and differ by ordering', () => {
    let w = ws();
    w = applyActions(
      w,
      [
        { type: 'CREATE_TASK', task: { id: 'tsk_a', title: 'Important later', estimateMinutes: 60, completedMinutes: 0, importance: 'high', status: 'open', dueDate: '2026-12-11' } },
        { type: 'CREATE_TASK', task: { id: 'tsk_b', title: 'Due soon', estimateMinutes: 60, completedMinutes: 0, importance: 'low', status: 'open', dueDate: '2026-12-07' } },
      ],
      opts(),
    ).workspace;
    const imp = schedule({ workspace: w, now: NOW, strategy: 'importance', fromDate: '2026-12-07', newId: sequentialIds('i') });
    const urg = schedule({ workspace: w, now: NOW, strategy: 'urgency', fromDate: '2026-12-07', newId: sequentialIds('u') });
    expect(imp.placed[0]!.taskId).toBe('tsk_a');
    expect(urg.placed[0]!.taskId).toBe('tsk_b');
    const again = schedule({ workspace: w, now: NOW, strategy: 'importance', fromDate: '2026-12-07', newId: sequentialIds('i') });
    expect(again.placed).toEqual(imp.placed);
  });
});

describe('departures', () => {
  const base = { id: 'd1', feedId: 'f', stopId: 's', routeId: 'T569', routeLabel: 'T569', serviceDate: '2026-12-07', source: 'fixture' as const, fetchedAt: NOW, stale: false };
  it('countdown and clock share one instant', () => {
    const at = new Date(Date.parse(NOW) + 8 * 60000).toISOString();
    const v = departureView({ ...base, basis: 'estimated', departureAt: at } as StopDeparture, Date.parse(NOW), '2026-12-07');
    expect(v).toMatchObject({ kind: 'timed', minutes: 8, instant: at, relative: 'countdown' });
  });
  it('frequency rows never produce a clock; stale rows never count down', () => {
    const f = departureView({ ...base, basis: 'frequency', frequencySeconds: { min: 240, max: 300 } } as StopDeparture, Date.parse(NOW), '2026-12-07');
    expect(f).toEqual({ kind: 'frequency', minMinutes: 4, maxMinutes: 5 });
    expect('instant' in f).toBe(false);
    const s = departureView({ ...base, stale: true, basis: 'scheduled', departureAt: NOW } as StopDeparture, Date.parse(NOW), '2026-12-07');
    expect(s.kind).toBe('stale');
  });
  it('no countdown to a vehicle on another service day', () => {
    const at = new Date(Date.parse(NOW) + 20 * 60000).toISOString();
    const v = departureView({ ...base, serviceDate: '2026-12-08', basis: 'scheduled', departureAt: at } as StopDeparture, Date.parse(NOW), '2026-12-07');
    expect(v).toMatchObject({ kind: 'timed', relative: 'clockOnly' });
  });
});

describe('reconcile + importers', () => {
  const cand = (over: Partial<ExtractedCandidate>): ExtractedCandidate => ({
    candidateId: 'c1', kind: 'event', title: 'Data Structures', localDate: null, weekday: 1, startLocal: '09:00', endLocal: '11:00', endDayOffset: 0,
    allDay: false, timezone: null, locationLabel: 'Room 2', dueDate: null, dueLocal: null,
    recurrenceSuggestion: { rule: 'FREQ=WEEKLY', startDate: null, endDate: null }, sourceRefs: [{ documentId: 'doc1', pageNumber: 1 }], ambiguityCodes: [], ...over,
  });
  it('recurring rows need a term range; importing twice is a no-op', () => {
    let w = ws();
    const items = reconcile({ workspace: w, candidates: [cand({})], intent: 'add', newId: sequentialIds('r'), today: '2026-12-07' });
    expect(items[0]!.status).toBe('unresolved');
    expect(items[0]!.reasons).toContain('MISSING_TERM_RANGE');
    const ranged = reconcile({ workspace: w, candidates: [cand({})], intent: 'add', termRanges: { '*': { startDate: '2026-12-07', endDate: '2027-01-31' } }, newId: sequentialIds('r'), today: '2026-12-07' });
    const acts = actionsFromReview(ranged, new Set(['c1']), new Set());
    w = applyActions(w, acts, opts()).workspace;
    expect(w.series).toHaveLength(1);
    const again = reconcile({ workspace: w, candidates: [cand({})], intent: 'add', termRanges: { '*': { startDate: '2026-12-07', endDate: '2027-01-31' } }, newId: sequentialIds('q'), today: '2026-12-07' });
    expect(again[0]!.status).toBe('duplicate');
    // revised time with reconcile intent → update following, not a new series
    const revised = reconcile({ workspace: w, candidates: [cand({ startLocal: '10:00', endLocal: '12:00' })], intent: 'reconcile', newId: sequentialIds('v'), today: '2026-12-07' });
    expect(revised[0]!.status).toBe('update');
  });
  it('ambiguous change notice is not actioned; missing rows never remove events', () => {
    let w = ws();
    w = applyActions(w, [create(ev('evt_1', '2026-12-08', '09:00', '10:00', { title: 'Standup' })), create(ev('evt_2', '2026-12-08', '15:00', '16:00', { title: 'Standup' }))], opts()).workspace;
    const items = reconcile({
      workspace: w,
      candidates: [cand({ candidateId: 'n1', kind: 'changeNotice', title: 'Standup', weekday: null, recurrenceSuggestion: null, localDate: '2026-12-09', startLocal: '09:00', endLocal: '10:00', notice: { operation: 'move', originalLocalDate: '2026-12-08' } })],
      intent: 'reconcile',
      newId: sequentialIds('n'),
      today: '2026-12-07',
    });
    expect(items[0]!.status).toBe('unresolved');
    expect(items[0]!.reasons).toContain('AMBIGUOUS_MATCH');
    expect(items.some((i) => i.action?.type === 'REMOVE_EVENT')).toBe(false);
  });
  it('parses ICS and CSV deterministically', () => {
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:x1', 'SUMMARY:Dentist', 'LOCATION:KLCC', 'DTSTART:20261208T020000Z', 'DTEND:20261208T030000Z', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const r = parseIcs(ics, 'doc_ics', TZ);
    expect(r.candidates[0]).toMatchObject({ title: 'Dentist', localDate: '2026-12-08', startLocal: '10:00', endLocal: '11:00', locationLabel: 'KLCC' });
    const csv = 'Title,Date,Start,End,Location\n"Gym, upper",2026-12-09,7:00 PM,8:00 PM,Bangsar\n';
    const c = parseCsv(csv, 'doc_csv');
    expect(c.candidates[0]).toMatchObject({ title: 'Gym, upper', localDate: '2026-12-09', startLocal: '19:00', endLocal: '20:00' });
  });
  it('LMS deadlines exported as zero-length events become tasks; re-import is a no-op', () => {
    // Synthetic Moodle-style export: folded SUMMARY, DTEND = DTSTART for deadlines, CATEGORIES = course code
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Moodle Pty Ltd//NONSGML Moodle Version 2024100714.01//EN',
      'BEGIN:VEVENT', 'UID:1@lms.example', 'SUMMARY:Lab 6:  Loops (Due: Thursday\\, 17 December 2026\\, 5:00 PM', '\t) is due', '\t',
      'DTSTART:20261217T090000Z', 'DTEND:20261217T090000Z', 'CATEGORIES:CS101-1', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:2@lms.example', 'SUMMARY:Lecture', 'DTSTART:20261208T010000Z', 'DTEND:20261208T030000Z', 'CATEGORIES:CS101-1', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const r = parseIcs(ics, 'doc_lms', TZ);
    expect(r.candidates[0]).toMatchObject({ kind: 'task', title: 'Lab 6:  Loops (Due: Thursday, 17 December 2026, 5:00 PM) is due', dueDate: '2026-12-17', dueLocal: '17:00', localDate: null });
    expect(r.candidates[0]!.ambiguityCodes).toContain('DEADLINE_FROM_CALENDAR');
    expect(r.candidates[0]!.sourceRefs[0]!.evidence).toMatch(/^CS101-1 · Lab 6/);
    expect(r.candidates[1]).toMatchObject({ kind: 'event', localDate: '2026-12-08', startLocal: '09:00', endLocal: '11:00' });

    let w = ws();
    const items = reconcile({ workspace: w, candidates: r.candidates, intent: 'add', newId: sequentialIds('m'), today: '2026-12-07' });
    expect(items.map((i) => i.status)).toEqual(['new', 'new']);
    expect(items[0]!.action).toMatchObject({ type: 'CREATE_TASK', task: { dueAt: '2026-12-17T09:00:00.000Z' } });
    w = applyActions(w, actionsFromReview(items, new Set(items.map((i) => i.candidate.candidateId)), new Set()), opts()).workspace;
    const again = reconcile({ workspace: w, candidates: r.candidates, intent: 'add', newId: sequentialIds('z'), today: '2026-12-07' });
    expect(again.map((i) => i.status)).toEqual(['duplicate', 'duplicate']);
  });
});
