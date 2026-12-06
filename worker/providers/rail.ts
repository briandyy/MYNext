import type { DepartureBoard, StopDeparture, TransitCatalog, TransitPattern, TransitStop } from '../../shared/contracts';
import { addDays, isoWeekday, zonedToInstant } from '../../shared/domain/time';
import { fail } from '../lib/errors';
import RAIL from '../data/rail-kl.json';

/**
 * Rapid Rail KL from the offline GTFS artifact (scripts/gtfs/build-rail-catalog.mjs).
 * Every trip in this feed is frequency-based (frequencies.txt without exact_times=1), so departures are
 * headway windows — never clock times (PRD §9.2, contract StopDeparture.frequency).
 */
type Rail = {
  feedId: string;
  version: string;
  generatedAt: string;
  timezone: string;
  attribution: string;
  validFrom: string;
  validThrough: string;
  routes: { id: string; short: string; long: string; color?: string; type: number; category?: string }[];
  stops: { id: string; name: string; lat: number; lon: number; routes: string[] }[];
  patterns: { id: string; routeId: string; directionId: number; towards: string; stops: string[] }[];
  trips: { id: string; routeId: string; serviceId: string; directionId: number; headsign: string; towards: string; stops: string[]; arr: number[]; dep: number[]; start: number; frequencyBased: boolean }[];
  frequencies: Record<string, [number, number, number][]>;
  services: { id: string; days: boolean[]; start: string; end: string }[];
  exceptions: { serviceId: string; date: string; type: number }[];
};
const data = RAIL as unknown as Rail;

export const RAIL_FEED = data.feedId;
const routeById = new Map(data.routes.map((r) => [r.id, r]));
const stopById = new Map(data.stops.map((s) => [s.id, s]));

export const routeLabel = (routeId: string) => {
  const r = routeById.get(routeId);
  if (!r) return routeId;
  const kind = r.category && !r.long.toUpperCase().startsWith(r.category) ? `${r.category} ` : '';
  return `${kind}${r.long}`.slice(0, 120);
};

/** Match an OTP route (shortName or route id) to this feed's route, for frequency labelling of OTP legs. */
export function railRouteFor(shortOrId: string | undefined | null) {
  if (!shortOrId) return undefined;
  const k = shortOrId.toUpperCase();
  return data.routes.find((r) => r.id.toUpperCase() === k || r.short.toUpperCase() === k);
}

export function isStale(serviceDate: string) {
  return serviceDate > data.validThrough || serviceDate < data.validFrom;
}

function provenance(fetchedAt: string, serviceDate: string) {
  return {
    source: 'gtfs-static' as const,
    version: data.version,
    fetchedAt,
    validFrom: data.validFrom,
    validThrough: data.validThrough,
    attribution: data.attribution,
    stale: isStale(serviceDate),
  };
}

export function railCatalog(q: { serviceDate: string; bbox?: [number, number, number, number]; lineId?: string; stopId?: string }): TransitCatalog {
  const prov = provenance(data.generatedAt, q.serviceDate);
  const inBox = (s: { lat: number; lon: number }) => !q.bbox || (s.lon >= q.bbox[0] && s.lat >= q.bbox[1] && s.lon <= q.bbox[2] && s.lat <= q.bbox[3]);
  let patterns = data.patterns;
  if (q.lineId) patterns = patterns.filter((p) => p.routeId === q.lineId || routeById.get(p.routeId)?.short === q.lineId);
  if (q.stopId) patterns = patterns.filter((p) => p.stops.includes(q.stopId!));
  const wanted = new Set(patterns.flatMap((p) => p.stops));
  const stops: TransitStop[] = data.stops
    .filter((s) => (q.lineId || q.stopId ? wanted.has(s.id) : true) && inBox(s))
    .map((s) => ({
      ref: { feedId: data.feedId, id: s.id },
      name: s.name.slice(0, 200),
      coordinates: { lat: s.lat, lon: s.lon },
      routeRefs: s.routes.map((r) => ({ feedId: data.feedId, id: r })),
      provenance: prov,
    }));
  const present = new Set(stops.map((s) => s.ref.id));
  const partial = patterns.some((p) => p.stops.some((id) => !present.has(id)));
  const outPatterns: TransitPattern[] = patterns.map((p) => {
    const r = routeById.get(p.routeId)!;
    return {
      id: p.id,
      routeRef: { feedId: data.feedId, id: p.routeId },
      label: routeLabel(p.routeId),
      code: r.short.slice(0, 12),
      direction: `Towards ${p.towards}`.slice(0, 200),
      orderedStops: p.stops.map((id) => ({ feedId: data.feedId, id })),
      ...(r.color ? { color: r.color } : {}),
      provenance: prov,
    };
  });
  const warnings = ['NO_PUBLISHED_TRANSFERS'];
  if (prov.stale) warnings.push('STALE_DATA');
  return { stops, patterns: outPatterns, transfers: [], partial, warnings };
}

function servicesOn(date: string): Set<string> {
  const dow = isoWeekday(date) - 1;
  const on = new Set(data.services.filter((s) => s.days[dow] && date >= s.start && date <= s.end).map((s) => s.id));
  for (const e of data.exceptions) if (e.date === date) (e.type === 1 ? on.add(e.serviceId) : on.delete(e.serviceId));
  return on;
}

/** seconds after local midnight of `date` (may exceed 24 h for after-midnight service) → instant */
function instantAt(date: string, secs: number, tz: string): string {
  const dayOffset = Math.floor(secs / 86400);
  const rem = secs - dayOffset * 86400;
  const hh = String(Math.floor(rem / 3600)).padStart(2, '0');
  const mm = String(Math.floor((rem % 3600) / 60)).padStart(2, '0');
  const base = Date.parse(zonedToInstant(addDays(date, dayOffset), `${hh}:${mm}`, tz));
  return new Date(base + (rem % 60) * 1000).toISOString();
}

/** OTP loads the same Prasarana rail feed under its own id (seen live: `prasarana-rapid-rail-kl`). */
const RAIL_FEED_ALIASES = new Set([data.feedId, `prasarana-${data.feedId}`]);

export function isRailStop(feedId: string, stopId: string) {
  return RAIL_FEED_ALIASES.has(feedId) && stopById.has(stopId);
}

export function railDepartures(q: { feedId?: string; stopId: string; serviceDate: string; after: string; direction?: string }, fetchedAt: string): DepartureBoard {
  const stop = stopById.get(q.stopId);
  if (!stop) throw fail('DEPARTURES_UNAVAILABLE', false, 404);
  if (isStale(q.serviceDate)) throw fail('STALE_DATA', false, 409);
  const tz = data.timezone;
  const active = servicesOn(q.serviceDate);
  // directions that actually depart from this stop (a terminal has no onward departure in that direction)
  const servingTrips = data.trips.filter((t) => {
    const i = t.stops.indexOf(q.stopId);
    return i >= 0 && i < t.stops.length - 1;
  });
  const directions = [...new Set(servingTrips.map((t) => `Towards ${t.towards}`))].slice(0, 10);
  const direction = q.direction && directions.includes(q.direction) ? q.direction : directions[0];
  const afterMs = Date.parse(q.after);
  const rows: StopDeparture[] = [];
  for (const t of servingTrips) {
    if (!active.has(t.serviceId) || `Towards ${t.towards}` !== direction || !t.frequencyBased) continue;
    const i = t.stops.indexOf(q.stopId);
    const offset = t.dep[i]!;
    for (const [s, e, h] of data.frequencies[t.id] ?? []) {
      const startAt = instantAt(q.serviceDate, s + offset, tz);
      const endAt = instantAt(q.serviceDate, e + offset, tz);
      if (Date.parse(endAt) <= afterMs) continue; // window already over
      rows.push({
        id: `${t.id}.${s}`.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80),
        feedId: q.feedId ?? data.feedId,
        stopId: q.stopId,
        routeId: t.routeId,
        routeLabel: routeLabel(t.routeId),
        ...(routeById.get(t.routeId)?.color ? { routeColor: routeById.get(t.routeId)!.color } : {}),
        direction: `Towards ${t.towards}`,
        serviceDate: q.serviceDate,
        source: 'gtfs-static',
        fetchedAt,
        stale: false,
        basis: 'frequency',
        frequencySeconds: { min: h, max: h },
        serviceWindow: { startAt, endAt },
      });
    }
  }
  rows.sort((a, b) => (a.basis === 'frequency' && b.basis === 'frequency' ? Date.parse(a.serviceWindow!.startAt) - Date.parse(b.serviceWindow!.startAt) : 0));
  return {
    stop: { feedId: q.feedId ?? data.feedId, stopId: q.stopId, name: stop.name, directions },
    serviceDate: q.serviceDate,
    departures: rows.slice(0, 6),
    validThrough: data.validThrough,
    attribution: data.attribution,
  };
}

/** Headway range for a rail route on a date around an instant (used to label OTP rail legs honestly). */
export function railHeadway(routeId: string, serviceDate: string, atMs: number): { min: number; max: number } | null {
  const active = servicesOn(serviceDate);
  const hs: number[] = [];
  for (const t of data.trips) {
    if (t.routeId !== routeId || !active.has(t.serviceId)) continue;
    for (const [s, e, h] of data.frequencies[t.id] ?? []) {
      const a = Date.parse(instantAt(serviceDate, s, data.timezone));
      const b = Date.parse(instantAt(serviceDate, e, data.timezone));
      if (atMs >= a && atMs < b) hs.push(h);
    }
  }
  return hs.length ? { min: Math.min(...hs), max: Math.max(...hs) } : null;
}

export const railMeta = { validThrough: data.validThrough, validFrom: data.validFrom, version: data.version, generatedAt: data.generatedAt };
