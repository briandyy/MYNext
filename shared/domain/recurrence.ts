import { RRule, Weekday } from 'rrule';
import type { Event, EventPatch, Series } from '../contracts';
import { addDays, localKeyOf, zonedToInstant } from './time';

/**
 * Recurrence is expanded in "floating" wall time: RRULE runs on UTC-coded wall clocks, each wall occurrence is then
 * converted to an instant in the series zone. This keeps 9:00 AM at 9:00 AM across DST and gives stable
 * occurrence keys ("YYYY-MM-DDTHH:mm", local to the series zone) for overrides and exclusions.
 * UNTIL in stored RRULEs is interpreted as series-local wall time.
 */

export const EXPANSION_CAP = 1000;
const pad = (n: number) => String(n).padStart(2, '0');

export const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

export type RepeatKind = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom';
export interface RepeatSpec {
  kind: RepeatKind;
  interval?: number; // custom: every N units
  unit?: 'day' | 'week' | 'month';
  weekdays?: WeekdayCode[];
  end?: { type: 'never' } | { type: 'count'; count: number } | { type: 'until'; date: string };
}

export function buildRRule(spec: RepeatSpec): string | null {
  if (spec.kind === 'none') return null;
  const unit = spec.kind === 'custom' ? (spec.unit ?? 'week') : spec.kind === 'daily' ? 'day' : spec.kind === 'weekly' ? 'week' : 'month';
  const freq = unit === 'day' ? 'DAILY' : unit === 'week' ? 'WEEKLY' : 'MONTHLY';
  const parts = [`FREQ=${freq}`];
  const interval = spec.kind === 'custom' ? Math.max(1, Math.floor(spec.interval ?? 1)) : 1;
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (freq === 'WEEKLY' && spec.weekdays?.length) parts.push(`BYDAY=${[...spec.weekdays].sort((a, b) => WEEKDAY_CODES.indexOf(a) - WEEKDAY_CODES.indexOf(b)).join(',')}`);
  const end = spec.end ?? { type: 'never' };
  if (end.type === 'count') parts.push(`COUNT=${Math.max(1, Math.floor(end.count))}`);
  if (end.type === 'until') parts.push(`UNTIL=${end.date.replaceAll('-', '')}T235959Z`);
  return parts.join(';');
}

export function parseRepeat(rrule: string): RepeatSpec {
  const map = Object.fromEntries(rrule.split(';').map((kv) => kv.split('=') as [string, string]));
  const interval = Number(map.INTERVAL ?? 1);
  const unit = map.FREQ === 'DAILY' ? 'day' : map.FREQ === 'WEEKLY' ? 'week' : 'month';
  const end: RepeatSpec['end'] = map.COUNT
    ? { type: 'count', count: Number(map.COUNT) }
    : map.UNTIL
      ? { type: 'until', date: `${map.UNTIL.slice(0, 4)}-${map.UNTIL.slice(4, 6)}-${map.UNTIL.slice(6, 8)}` }
      : { type: 'never' };
  const weekdays = map.BYDAY ? (map.BYDAY.split(',') as WeekdayCode[]) : undefined;
  if (interval > 1) return { kind: 'custom', interval, unit, weekdays, end };
  return { kind: unit === 'day' ? 'daily' : unit === 'week' ? 'weekly' : 'monthly', weekdays, end };
}

/** Wall clock (UTC-coded Date) for a series' first occurrence. */
function templateWall(series: Series): { dtstart: Date; durationMin: number; allDayDays?: number } {
  const t = series.template;
  if (t.allDay) {
    const [y, m, d] = t.allDay.startDate.split('-').map(Number) as [number, number, number];
    const days = Math.round((Date.parse(t.allDay.endDateExclusive) - Date.parse(t.allDay.startDate)) / 86400000);
    return { dtstart: new Date(Date.UTC(y, m - 1, d)), durationMin: days * 1440, allDayDays: days };
  }
  const key = localKeyOf(t.startAt!, series.timezone);
  const dtstart = keyToWall(key);
  return { dtstart, durationMin: Math.round((Date.parse(t.endAt!) - Date.parse(t.startAt!)) / 60000) };
}

export function keyToWall(key: string): Date {
  const [date, time = '00:00'] = key.split('T') as [string, string?];
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, d, hh, mm));
}
export function wallToKey(w: Date): string {
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`;
}

export function ruleFor(series: Series): RRule {
  const { dtstart } = templateWall(series);
  const opts = RRule.parseString(series.rrule);
  return new RRule({ ...opts, dtstart });
}

/** Build the concrete occurrence for a wall key, applying overrides. */
function materialize(series: Series, key: string, durationMin: number, allDayDays?: number): Event {
  const t = series.template;
  let base: Event;
  if (allDayDays !== undefined) {
    const date = key.slice(0, 10);
    base = { ...t, id: `${series.id}::${key}`, allDay: { startDate: date, endDateExclusive: addDays(date, allDayDays) }, startAt: undefined, endAt: undefined };
    delete base.startAt;
    delete base.endAt;
  } else {
    const startAt = zonedToInstant(key.slice(0, 10), key.slice(11, 16), series.timezone);
    const endAt = new Date(Date.parse(startAt) + durationMin * 60000).toISOString();
    base = { ...t, id: `${series.id}::${key}`, startAt, endAt };
  }
  const ov: EventPatch | undefined = series.overrides[key];
  return { ...base, ...(ov ?? {}), id: base.id, seriesId: series.id, occurrenceKey: key, timezone: series.timezone };
}

export function isOccurrence(series: Series, key: string): boolean {
  const w = keyToWall(key);
  const hits = ruleFor(series).between(new Date(w.getTime() - 60000), new Date(w.getTime() + 60000), true);
  return hits.some((h) => wallToKey(h) === key);
}

/** Occurrences overlapping [rangeStart, rangeEnd), excluding exclusions, with overrides applied. Bounded by cap. */
export function expandSeries(series: Series, rangeStart: string, rangeEnd: string, cap = EXPANSION_CAP): Event[] {
  const { durationMin, allDayDays } = templateWall(series);
  const rule = ruleFor(series);
  // widen by a day either side + duration to cover zone offsets; filter by real overlap after materializing
  const from = new Date(Date.parse(rangeStart) - (durationMin + 2 * 1440) * 60000);
  const to = new Date(Date.parse(rangeEnd) + 2 * 1440 * 60000);
  const excluded = new Set(series.exclusions);
  const out: Event[] = [];
  const seen = new Set<string>();
  const rs = Date.parse(rangeStart);
  const re = Date.parse(rangeEnd);
  const overlaps = (e: Event) => {
    const s = e.startAt ? Date.parse(e.startAt) : Date.parse(`${e.allDay!.startDate}T00:00:00Z`) - 14 * 3600000;
    const en = e.endAt ? Date.parse(e.endAt) : Date.parse(`${e.allDay!.endDateExclusive}T00:00:00Z`) + 14 * 3600000;
    return s < re && en > rs;
  };
  for (const w of rule.between(from, to, true)) {
    if (out.length >= cap) break;
    const key = wallToKey(w);
    if (excluded.has(key)) continue;
    const ev = materialize(series, key, durationMin, allDayDays);
    seen.add(key);
    if (overlaps(ev)) out.push(ev);
  }
  // overrides that moved an occurrence into this range from outside it
  for (const [key, ov] of Object.entries(series.overrides)) {
    if (seen.has(key) || excluded.has(key) || !ov.startAt || out.length >= cap) continue;
    const ev = materialize(series, key, durationMin, allDayDays);
    if (overlaps(ev) && isOccurrence(series, key)) out.push(ev);
  }
  return out.sort((a, b) => (a.startAt ?? a.allDay!.startDate).localeCompare(b.startAt ?? b.allDay!.startDate));
}

export function occurrenceAt(series: Series, key: string): Event | null {
  if (series.exclusions.includes(key) || !isOccurrence(series, key)) return null;
  const { durationMin, allDayDays } = templateWall(series);
  return materialize(series, key, durationMin, allDayDays);
}

/** Number of occurrences strictly before `key` (used to carry COUNT across a split). */
export function countBefore(series: Series, key: string): number {
  const rule = ruleFor(series);
  const { dtstart } = templateWall(series);
  return rule.between(new Date(dtstart.getTime() - 1), new Date(keyToWall(key).getTime() - 1), true).length;
}

/** Replace/insert a single RRULE part. */
export function withRulePart(rrule: string, name: string, value: string | null): string {
  const parts = rrule.split(';').filter((p) => !p.startsWith(`${name}=`));
  if (value !== null) parts.push(`${name}=${value}`);
  return parts.join(';');
}

export function untilBeforeKey(key: string): string {
  const w = new Date(keyToWall(key).getTime() - 60000);
  return `${w.getUTCFullYear()}${pad(w.getUTCMonth() + 1)}${pad(w.getUTCDate())}T${pad(w.getUTCHours())}${pad(w.getUTCMinutes())}00Z`;
}

/** Shift an occurrence key by minutes (used when an "all"/"following" edit moves the series time). */
export function shiftKey(key: string, minutes: number): string {
  return wallToKey(new Date(keyToWall(key).getTime() + minutes * 60000));
}

export function weekdayCodeOf(isoWeekday: number): WeekdayCode {
  return WEEKDAY_CODES[(isoWeekday - 1 + 7) % 7]!;
}
export type { Weekday };
