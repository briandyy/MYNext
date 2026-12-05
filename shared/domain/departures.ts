import type { StopDeparture } from '../contracts';

export type DepartureView =
  | { kind: 'timed'; basis: 'live' | 'estimated' | 'scheduled'; instant: string; minutes: number; relative: 'countdown' | 'clockOnly'; semantics: 'arrival' | 'departure' }
  | { kind: 'departed'; basis: 'live' | 'estimated' | 'scheduled'; instant: string }
  | { kind: 'frequency'; minMinutes: number; maxMinutes: number; window?: { startAt: string; endAt: string } }
  | { kind: 'stale' }
  | { kind: 'unavailable'; reasonCode: string };

const COUNTDOWN_MAX_MIN = 90;

/**
 * Display model for a departure. Minutes and the clock come from the SAME instant (PRD §9.2/§11.1).
 * Frequency rows never produce a clock. Stale rows never produce a countdown.
 * `todayLocalDate` guards against a countdown to a vehicle on another service day.
 */
export function departureView(d: StopDeparture, nowMs: number, todayLocalDate: string): DepartureView {
  if (d.basis === 'unavailable') return { kind: 'unavailable', reasonCode: d.reasonCode };
  if (d.stale) return { kind: 'stale' };
  if (d.basis === 'frequency') {
    return {
      kind: 'frequency',
      minMinutes: Math.round(d.frequencySeconds.min / 60),
      maxMinutes: Math.round(d.frequencySeconds.max / 60),
      ...(d.serviceWindow ? { window: d.serviceWindow } : {}),
    };
  }
  const semantics = d.departureAt ? 'departure' : 'arrival';
  const instant = (d.departureAt ?? d.arrivalAt)!;
  const t = Date.parse(instant);
  if (t <= nowMs - 30000) return { kind: 'departed', basis: d.basis, instant };
  const minutes = Math.max(0, Math.ceil((t - nowMs) / 60000));
  const relative = d.serviceDate === todayLocalDate && minutes <= COUNTDOWN_MAX_MIN ? 'countdown' : 'clockOnly';
  return { kind: 'timed', basis: d.basis, instant, minutes, relative, semantics };
}

/** Countdown to a user's own planned departure (manual journey / leave-by). Never a vehicle ETA. */
export function minutesUntil(instant: string, nowMs: number): number {
  return Math.max(0, Math.ceil((Date.parse(instant) - nowMs) / 60000));
}
