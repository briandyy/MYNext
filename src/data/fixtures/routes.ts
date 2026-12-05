import type { Coordinates, Leg, Mode, RouteComparison, RouteEstimate, RouteRequest } from '@shared/contracts';
import { FIXTURE_LINES, stopIdOf, FIXTURE_FEED } from './transit';
import { inDemoTransitArea } from './places';

/**
 * SYNTHETIC route generator (Session A). Produces schema-valid RouteEstimates from straight-line distance with
 * fixed speed factors, gently bent demo geometry, and a transit option built from the demo catalog.
 * It is NOT a router; every result is labelled source "fixture" and rendered as Demo data.
 */

const R = 6371000;
export function haversine(a: Coordinates, b: Coordinates): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function bent(a: Coordinates, b: Coordinates, k = 0.12, n = 8): [number, number][] {
  const pts: [number, number][] = [];
  const dx = b.lon - a.lon;
  const dy = b.lat - a.lat;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const off = Math.sin(Math.PI * t) * k;
    pts.push([a.lon + dx * t - dy * off, a.lat + dy * t + dx * off]);
  }
  return pts;
}

const SPEED: Record<Exclude<Mode, 'transit'>, number> = { walk: 1.3, bike: 4.0, car: 7.5 }; // m/s door-to-door incl. lights
const DETOUR: Record<Exclude<Mode, 'transit'>, number> = { walk: 1.25, bike: 1.3, car: 1.45 };

function times(req: RouteRequest, durationS: number, nowIso: string) {
  const at = req.timeMode === 'now' ? Date.parse(nowIso) : Date.parse(req.at);
  const dep = req.timeMode === 'arriveBy' ? at - durationS * 1000 : at;
  return { dep, arr: dep + durationS * 1000 };
}
const iso = (ms: number) => new Date(ms).toISOString();

function roadRoute(mode: Exclude<Mode, 'transit'>, req: RouteRequest, now: string): RouteEstimate {
  const d = haversine(req.origin, req.destination) * DETOUR[mode];
  let dur = Math.round(d / SPEED[mode]);
  if (mode === 'car') dur += 240; // parking/pickup allowance in demo only
  const { dep, arr } = times(req, dur, now);
  const coords = bent(req.origin, req.destination, mode === 'car' ? 0.1 : 0.06);
  const leg: Leg = {
    id: `${mode}-1`,
    mode,
    startAt: iso(dep),
    endAt: iso(arr),
    durationSeconds: dur,
    distanceMeters: Math.round(d),
    fromLabel: 'origin',
    toLabel: 'destination',
    geometry: { type: 'LineString', coordinates: coords },
    timeBasis: 'estimated',
    source: 'fixture',
  };
  return {
    id: `fx-${mode}`,
    mode,
    departureAt: iso(dep),
    arrivalAt: iso(arr),
    durationSeconds: dur,
    distanceMeters: Math.round(d),
    ...(mode === 'walk' ? { walkingMeters: Math.round(d) } : {}),
    legs: [leg],
    geometry: { type: 'LineString', coordinates: coords },
    timezone: req.timezone,
    warnings: mode === 'car' ? ['HISTORICAL_TRAFFIC_ESTIMATE'] : [],
    source: 'fixture',
    fetchedAt: now,
    trafficBasis: mode === 'car' ? 'historical' : 'none',
  };
}

function nearestStation(p: Coordinates) {
  let best: { line: (typeof FIXTURE_LINES)[number]; idx: number; dist: number } | null = null;
  for (const line of FIXTURE_LINES)
    line.stops.forEach(([, , lat, lon], idx) => {
      const dist = haversine(p, { lat, lon });
      if (!best || dist < best.dist) best = { line, idx, dist };
    });
  return best!;
}

function transitRoute(req: RouteRequest, now: string): RouteEstimate | 'UNSUPPORTED_COVERAGE' | 'NO_ROUTE' {
  if (!inDemoTransitArea(req.origin.lat, req.origin.lon) || !inDemoTransitArea(req.destination.lat, req.destination.lon)) return 'UNSUPPORTED_COVERAGE';
  const a = nearestStation(req.origin);
  // prefer a station on the same line as origin for a single-seat demo ride; else any nearest
  let b = nearestStation(req.destination);
  const sameLine = a.line.stops.map(([, , lat, lon], idx) => ({ idx, dist: haversine(req.destination, { lat, lon }) })).sort((x, y) => x.dist - y.dist)[0]!;
  if (sameLine.dist < b.dist + 1500) b = { line: a.line, idx: sameLine.idx, dist: sameLine.dist };
  if (a.line.id === b.line.id && a.idx === b.idx) return 'NO_ROUTE';
  if (a.dist > 3000 || b.dist > 3000) return 'NO_ROUTE';
  const st = (l: typeof a) => l.line.stops[l.idx]!;
  const [, aName, aLat, aLon] = st(a);
  const [bId, bName, bLat, bLon] = st(b);
  const walk1 = Math.round((a.dist * 1.25) / 1.3);
  const walk2 = Math.round((b.dist * 1.25) / 1.3);
  const legs: Omit<Leg, 'startAt' | 'endAt'>[] = [
    { id: 'w1', mode: 'walk', durationSeconds: walk1, distanceMeters: Math.round(a.dist * 1.25), fromLabel: 'origin', toLabel: aName, geometry: { type: 'LineString', coordinates: bent(req.origin, { lat: aLat, lon: aLon }, 0.05, 4) }, timeBasis: 'estimated', source: 'fixture' },
  ];
  const rideLeg = (line: typeof a.line, from: number, to: number, id: string): Omit<Leg, 'startAt' | 'endAt'> => {
    const seq = from <= to ? line.stops.slice(from, to + 1) : line.stops.slice(to, from + 1).reverse();
    const meters = seq.slice(1).reduce((m, s, i) => m + haversine({ lat: seq[i]![2], lon: seq[i]![3] }, { lat: s[2], lon: s[3] }), 0);
    return {
      id,
      mode: 'rail',
      durationSeconds: Math.round(meters / 11) + 30 * seq.length,
      distanceMeters: Math.round(meters),
      fromLabel: seq[0]![1],
      toLabel: seq.at(-1)![1],
      routeId: line.id,
      routeLabel: line.label,
      routeColor: line.color,
      feedId: FIXTURE_FEED,
      fromStopId: stopIdOf(line.id, seq[0]![0]),
      toStopId: stopIdOf(line.id, seq.at(-1)![0]),
      direction: `Towards ${(from <= to ? line.stops.at(-1)! : line.stops[0]!)[1]}`,
      stopCount: seq.length - 1,
      geometry: { type: 'LineString', coordinates: seq.map((s) => [s[3], s[2]] as [number, number]) },
      timeBasis: 'frequency',
      source: 'fixture',
    };
  };
  let transfers = 0;
  if (a.line.id === b.line.id) {
    legs.push({ id: 'wait1', mode: 'wait', durationSeconds: 270, fromLabel: aName, toLabel: aName, timeBasis: 'frequency', source: 'fixture' });
    legs.push(rideLeg(a.line, a.idx, b.idx, 'r1'));
  } else {
    // transfer at a shared stop name if one exists, else give up (no invented interchange)
    const shared = a.line.stops.map(([, name], i) => ({ name, i, j: b.line.stops.findIndex(([, n]) => n === name) })).find((x) => x.j >= 0);
    if (!shared) return 'NO_ROUTE';
    legs.push({ id: 'wait1', mode: 'wait', durationSeconds: 270, fromLabel: aName, toLabel: aName, timeBasis: 'frequency', source: 'fixture' });
    legs.push(rideLeg(a.line, a.idx, shared.i, 'r1'));
    legs.push({ id: 'x1', mode: 'transfer', durationSeconds: 240, fromLabel: shared.name, toLabel: shared.name, timeBasis: 'estimated', source: 'fixture' });
    legs.push({ id: 'wait2', mode: 'wait', durationSeconds: 270, fromLabel: shared.name, toLabel: shared.name, timeBasis: 'frequency', source: 'fixture' });
    legs.push(rideLeg(b.line, shared.j, b.idx, 'r2'));
    transfers = 1;
  }
  legs.push({ id: 'w2', mode: 'walk', durationSeconds: walk2, distanceMeters: Math.round(b.dist * 1.25), fromLabel: bName, toLabel: 'destination', geometry: { type: 'LineString', coordinates: bent({ lat: bLat, lon: bLon }, req.destination, 0.05, 4) }, timeBasis: 'estimated', source: 'fixture' });
  void bId;
  // a walk of a few metres (origin is the station itself) is noise, not a step
  const steps = legs.filter((l) => !(l.mode === 'walk' && (l.distanceMeters ?? 0) < 30));
  const total = steps.reduce((s, l) => s + (l.durationSeconds ?? 0), 0);
  const { dep } = times(req, total, now);
  let t = dep;
  const timed: Leg[] = steps.map((l) => {
    const s = t;
    t += (l.durationSeconds ?? 0) * 1000;
    return { ...l, startAt: iso(s), endAt: iso(t) };
  });
  const lines = timed.filter((l) => l.geometry).map((l) => l.geometry!.coordinates);
  return {
    id: 'fx-transit',
    mode: 'transit',
    departureAt: iso(dep),
    arrivalAt: iso(t),
    durationSeconds: total,
    walkingMeters: Math.round((a.dist + b.dist) * 1.25),
    transfers,
    legs: timed,
    geometry: { type: 'MultiLineString', coordinates: lines },
    timezone: req.timezone,
    warnings: ['FREQUENCY_BASED_TIMES'],
    source: 'fixture',
    fetchedAt: now,
  };
}

export function fixtureCompare(req: RouteRequest, now: string): RouteComparison {
  const routes: RouteEstimate[] = [];
  const errors: RouteComparison['errors'] = [];
  const dist = haversine(req.origin, req.destination);
  for (const mode of req.modes) {
    if (dist < 30) {
      errors.push({ mode, code: 'NO_ROUTE' });
      continue;
    }
    if (mode === 'transit') {
      const r = transitRoute(req, now);
      if (typeof r === 'string') errors.push({ mode, code: r });
      else routes.push(r);
      continue;
    }
    if (mode === 'walk' && dist > 15000) {
      errors.push({ mode, code: 'NO_ROUTE' });
      continue;
    }
    if (mode === 'bike' && dist > 40000) {
      errors.push({ mode, code: 'NO_ROUTE' });
      continue;
    }
    routes.push(roadRoute(mode, req, now));
  }
  return { routes, errors };
}
