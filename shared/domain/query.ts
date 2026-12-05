import type { Event, EventTarget, Series, Workspace } from '../contracts';
import { expandSeries, occurrenceAt } from './recurrence';

export function eventStartMs(e: Event): number {
  return e.startAt ? Date.parse(e.startAt) : Date.parse(`${e.allDay!.startDate}T00:00:00Z`);
}
export function eventEndMs(e: Event): number {
  return e.endAt ? Date.parse(e.endAt) : Date.parse(`${e.allDay!.endDateExclusive}T00:00:00Z`);
}

/** Standalone events + expanded series occurrences overlapping [start, end). */
export function eventsInRange(ws: Pick<Workspace, 'events' | 'series'>, start: string, end: string): Event[] {
  const s = Date.parse(start);
  const en = Date.parse(end);
  const out: Event[] = [];
  for (const e of ws.events) if (eventStartMs(e) < en && eventEndMs(e) > s) out.push(e);
  for (const ser of ws.series) out.push(...expandSeries(ser, start, end));
  return out.sort((a, b) => eventStartMs(a) - eventStartMs(b) || a.id.localeCompare(b.id));
}

export function resolveTarget(ws: Pick<Workspace, 'events' | 'series'>, target: EventTarget): { event: Event; series?: Series } | null {
  if ('eventId' in target) {
    const event = ws.events.find((e) => e.id === target.eventId);
    return event ? { event } : null;
  }
  const series = ws.series.find((s) => s.id === target.seriesId);
  if (!series) return null;
  const event = occurrenceAt(series, target.occurrenceKey);
  return event ? { event, series } : null;
}

export function targetOf(e: Event): EventTarget {
  return e.seriesId && e.occurrenceKey ? { seriesId: e.seriesId, occurrenceKey: e.occurrenceKey } : { eventId: e.id };
}

export function isActive(e: Event): boolean {
  return e.status !== 'cancelled';
}

/** Timed, non-cancelled events overlapping a range (travel and unavailable included). */
export function findConflicts(
  ws: Pick<Workspace, 'events' | 'series'>,
  startAt: string,
  endAt: string,
  ignoreIds: string[] = [],
): Event[] {
  const ignore = new Set(ignoreIds);
  return eventsInRange(ws, startAt, endAt).filter(
    (e) => e.startAt && isActive(e) && !ignore.has(e.id) && !(e.seriesId && ignore.has(e.seriesId)),
  );
}

export function normalizeLabel(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}
