import type { Event, Journey, Place, Workspace } from '@shared/contracts';
import { eventsInRange, zonedToInstant, addDays } from '@shared/domain';

export function placeLabel(ws: Workspace, placeId?: string): string | null {
  if (!placeId) return null;
  return ws.places.find((p) => p.id === placeId)?.label ?? null;
}
export function placeOf(ws: Workspace, placeId?: string) {
  return placeId ? ws.places.find((p) => p.id === placeId) : undefined;
}

export function dayEvents(ws: Workspace, date: string): Event[] {
  const tz = ws.preferences.timezone;
  return eventsInRange(ws, zonedToInstant(date, '00:00', tz), zonedToInstant(addDays(date, 1), '00:00', tz)).filter((e) => e.status !== 'cancelled' || true);
}

export function journeyOf(ws: Workspace, e: Event): Journey | undefined {
  return e.journeyId ? ws.journeys.find((j) => j.id === e.journeyId) : undefined;
}

/** Travel event linked to an appointment (journey.eventId === event id). */
export function linkedTravel(ws: Workspace, eventId: string, rangeEvents: Event[]): Event | undefined {
  const jIds = new Set(ws.journeys.filter((j) => j.eventId === eventId).map((j) => j.id));
  return rangeEvents.find((e) => e.kind === 'travel' && e.journeyId && jIds.has(e.journeyId) && e.status !== 'cancelled');
}

export function isManualTravel(ws: Workspace, e: Event): boolean {
  return e.kind === 'travel' && journeyOf(ws, e)?.sourceKind === 'manual';
}

export const KIND_VAR: Record<Event['kind'], string> = {
  event: 'var(--mn-event)',
  travel: 'var(--mn-travel)',
  taskBlock: 'var(--mn-task)',
  unavailable: 'var(--mn-unavailable)',
};
export const KIND_SOFT: Record<Event['kind'], string> = {
  event: 'var(--mn-event-soft)',
  travel: 'var(--mn-travel-soft)',
  taskBlock: 'var(--mn-task-soft)',
  unavailable: 'var(--mn-unavailable-soft)',
};

/**
 * Provider results marked `temporary` (e.g. Mapbox Search Box without permanent storage) must not be persisted with
 * coordinates. The user-chosen label is kept as a user-authored place; coordinates are re-resolved when needed.
 */
export function persistablePlace(p: Place): Place {
  if (p.storagePolicy !== 'temporary') return { ...p, confirmed: true };
  const { coordinates: _c, ...rest } = p;
  return { ...rest, storagePolicy: 'user', confirmed: true };
}
