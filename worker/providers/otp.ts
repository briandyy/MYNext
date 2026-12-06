import type { DepartureBoard, Leg, RouteEstimate, RouteRequest, StopDeparture, TripDetail } from '../../shared/contracts';
import { localDateOf, localTimeOf } from '../../shared/domain/time';
import { fail } from '../lib/errors';
import { Gate, upstreamJson, WindowLimiter } from '../lib/http';
import { capLine, decodePolyline } from '../lib/geo';
import { railHeadway, railRouteFor } from './rail';

/**
 * Existing OTP 2.10 GraphQL endpoint (PRD §9.1). Fixed query templates with validated variables only —
 * never a passthrough. The server allows 60 req/min/IP (burst 20); Workers share egress IPs, so we keep a
 * per-isolate ceiling well below that plus a small concurrency gate, and surface 429 as RATE_LIMITED.
 * Field names verified against the official v2.10.0 schema.graphqls.
 */
const gate = new Gate(3);
const limiter = new WindowLimiter(40, 60000);

const PLAN = `query Plan($from: InputCoordinates!, $to: InputCoordinates!, $date: String!, $time: String!, $arriveBy: Boolean!) {
  plan(from: $from, to: $to, date: $date, time: $time, arriveBy: $arriveBy, transportModes: [{mode: WALK}, {mode: TRANSIT}], numItineraries: 4, locale: "en") {
    routingErrors { code }
    itineraries {
      start end duration walkDistance numberOfTransfers
      legs {
        mode duration distance headsign transitLeg
        start { scheduledTime estimated { time } }
        end { scheduledTime estimated { time } }
        from { name lat lon stop { gtfsId } }
        to { name lat lon stop { gtfsId } }
        route { gtfsId shortName longName color mode }
        trip { gtfsId }
        intermediateStops { gtfsId }
        legGeometry { points }
      }
    }
  }
}`;

const DEPARTURES = `query Departures($id: String!, $start: Long!, $range: Int!) {
  stop(id: $id) {
    gtfsId name
    stoptimesForPatterns(startTime: $start, timeRange: $range, numberOfDepartures: 4, omitNonPickups: true) { ...Group }
  }
}
fragment Group on StoptimesInPattern {
  pattern { headsign directionId route { gtfsId shortName longName color mode } }
  stoptimes { scheduledDeparture realtimeDeparture realtime serviceDay headsign trip { gtfsId } }
}`;

const TRIP = `query Trip($id: String!, $date: String!) {
  trip(id: $id) {
    gtfsId tripHeadsign
    route { shortName longName mode }
    stoptimesForDate(serviceDate: $date) { stop { gtfsId name } stopPosition scheduledArrival scheduledDeparture serviceDay }
  }
}`;

type OtpLegTime = { scheduledTime: string; estimated?: { time: string } | null };
type OtpLeg = {
  mode: string;
  duration: number;
  distance: number;
  headsign?: string | null;
  transitLeg: boolean;
  start: OtpLegTime;
  end: OtpLegTime;
  from: { name?: string | null; lat: number; lon: number; stop?: { gtfsId: string } | null };
  to: { name?: string | null; lat: number; lon: number; stop?: { gtfsId: string } | null };
  route?: { gtfsId: string; shortName?: string | null; longName?: string | null; color?: string | null; mode?: string | null } | null;
  trip?: { gtfsId: string } | null;
  intermediateStops?: { gtfsId: string }[] | null;
  legGeometry?: { points?: string | null } | null;
};
type OtpItinerary = { start: string; end: string; duration: number; walkDistance: number; numberOfTransfers: number; legs: OtpLeg[] };

async function gql<T>(url: string, token: string | undefined, query: string, variables: Record<string, unknown>, timeoutMs: number): Promise<T> {
  if (!url) throw fail('CATALOG_UNAVAILABLE', false, 503);
  const wait = limiter.take();
  if (wait !== null) throw fail('RATE_LIMITED', true, 429, { retryAfterSeconds: wait });
  return gate.run(async () => {
    const { status, body } = await upstreamJson<{ data?: T; errors?: unknown[] }>(
      'otp',
      url,
      { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ query, variables }) },
      timeoutMs,
    );
    if (status >= 500) throw fail('CATALOG_UNAVAILABLE', true, 502);
    // GraphQL can fail with HTTP 200 (PRD §9.1): any `errors` → provider failure, never an empty "no route"
    if (body.errors?.length || !body.data) throw fail('CATALOG_UNAVAILABLE', true, 502);
    return body.data;
  });
}

/** "feed:id" → [feed, id] (OTP gtfsId). */
export function splitGtfsId(gid: string): [string, string] {
  const i = gid.indexOf(':');
  return i < 0 ? ['', gid] : [gid.slice(0, i), gid.slice(i + 1)];
}

const legMode = (m: string): Leg['mode'] => (m === 'WALK' ? 'walk' : m === 'BUS' || m === 'COACH' || m === 'TROLLEYBUS' ? 'bus' : m === 'BICYCLE' ? 'bike' : m === 'CAR' ? 'car' : 'rail');
const hex = (c?: string | null) => (c && /^[0-9a-fA-F]{6}$/.test(c) ? `#${c.toUpperCase()}` : undefined);
const iso = (s: string) => new Date(Date.parse(s)).toISOString();
const clip = (s: string | null | undefined, n: number) => (s ?? '').slice(0, n);

const ROUTING_ERROR: Record<string, 'UNSUPPORTED_COVERAGE' | 'NO_ROUTE' | 'NO_SERVICE'> = {
  OUTSIDE_BOUNDS: 'UNSUPPORTED_COVERAGE',
  LOCATION_NOT_FOUND: 'UNSUPPORTED_COVERAGE',
  NO_STOPS_IN_RANGE: 'UNSUPPORTED_COVERAGE',
  OUTSIDE_SERVICE_PERIOD: 'NO_SERVICE',
  NO_TRANSIT_CONNECTION: 'NO_ROUTE',
  NO_TRANSIT_CONNECTION_IN_SEARCH_WINDOW: 'NO_ROUTE',
  WALKING_BETTER_THAN_TRANSIT: 'NO_ROUTE',
  NO_DIRECT_MODE_CONNECTION: 'NO_ROUTE',
};

export async function transitRoutes(url: string, token: string | undefined, req: RouteRequest, nowMs: number, tz: string, timeoutMs: number): Promise<RouteEstimate[]> {
  const atMs = req.timeMode === 'now' ? nowMs : Date.parse(req.at);
  const vars = {
    from: { lat: req.origin.lat, lon: req.origin.lon },
    to: { lat: req.destination.lat, lon: req.destination.lon },
    date: localDateOf(atMs, tz),
    time: `${localTimeOf(atMs, tz)}:00`,
    arriveBy: req.timeMode === 'arriveBy',
  };
  const data = await gql<{ plan: { routingErrors: { code: string }[]; itineraries: OtpItinerary[] } }>(url, token, PLAN, vars, timeoutMs);
  const its = data.plan.itineraries.filter((it) => it.legs.some((l) => l.transitLeg));
  if (!its.length) {
    const code = data.plan.routingErrors.map((e) => ROUTING_ERROR[e.code]).find(Boolean) ?? 'NO_ROUTE';
    throw fail(code, false, code === 'UNSUPPORTED_COVERAGE' ? 422 : 404);
  }
  let usable = its;
  if (req.timeMode === 'arriveBy') usable = its.filter((it) => Date.parse(it.end) <= atMs + 60000);
  else usable = its.filter((it) => Date.parse(it.start) >= atMs - 60000);
  if (!usable.length) throw fail('NO_ROUTE', false, 404);
  const maxWalk = req.maxWalkMeters;
  const withinWalk = maxWalk ? usable.filter((it) => it.walkDistance <= maxWalk) : usable;
  const chosen = (withinWalk.length ? withinWalk : usable).slice(0, 3);
  return chosen.map((it, n) => toEstimate(it, n, req, nowMs, !!maxWalk && withinWalk.length === 0));
}

function toEstimate(it: OtpItinerary, n: number, req: RouteRequest, nowMs: number, overWalk: boolean): RouteEstimate {
  const legs: Leg[] = [];
  let frequency = false;
  const last = it.legs.length - 1;
  it.legs.forEach((l, i) => {
    const startAt = iso(l.start.scheduledTime);
    const endAt = iso(l.end.scheduledTime);
    const prevEnd = legs.at(-1)?.endAt;
    const mode = legMode(l.mode);
    const rail = l.transitLeg && mode === 'rail' ? railRouteFor(l.route?.shortName) ?? railRouteFor(l.route?.gtfsId ? splitGtfsId(l.route.gtfsId)[1] : null) : undefined;
    const basis: Leg['timeBasis'] = !l.transitLeg ? 'estimated' : rail ? 'frequency' : 'scheduled';
    if (basis === 'frequency') frequency = true;
    // explicit wait between legs (OTP folds it into the gap); keeps "wait" visible instead of double-counting
    if (prevEnd && Date.parse(startAt) - Date.parse(prevEnd) >= 60000) {
      legs.push({
        id: `w${n}-${i}`,
        mode: 'wait',
        startAt: prevEnd,
        endAt: startAt,
        durationSeconds: Math.round((Date.parse(startAt) - Date.parse(prevEnd)) / 1000),
        fromLabel: clip(l.from.name, 200) || 'stop',
        toLabel: clip(l.from.name, 200) || 'stop',
        timeBasis: basis === 'frequency' ? 'frequency' : 'scheduled',
        source: 'otp',
      });
    }
    const coords = l.legGeometry?.points ? capLine(decodePolyline(l.legGeometry.points)) : [];
    const [feedId, fromStop] = l.from.stop ? splitGtfsId(l.from.stop.gtfsId) : ['', ''];
    const [, toStop] = l.to.stop ? splitGtfsId(l.to.stop.gtfsId) : ['', ''];
    const routeId = l.route?.gtfsId ? splitGtfsId(l.route.gtfsId)[1] : undefined;
    const label = l.route ? clip([l.route.shortName, l.route.longName].filter(Boolean).join(' · ') || routeId, 120) : undefined;
    legs.push({
      id: `l${n}-${i}`,
      mode,
      startAt,
      endAt,
      durationSeconds: Math.max(0, Math.round((Date.parse(endAt) - Date.parse(startAt)) / 1000)),
      distanceMeters: Math.round(l.distance),
      fromLabel: i === 0 ? 'origin' : clip(l.from.name, 200) || 'stop',
      toLabel: i === last ? 'destination' : clip(l.to.name, 200) || 'stop',
      ...(l.transitLeg && routeId ? { routeId: routeId.slice(0, 80) } : {}),
      ...(l.transitLeg && label ? { routeLabel: label } : {}),
      ...(l.transitLeg && hex(l.route?.color) ? { routeColor: hex(l.route?.color) } : {}),
      ...(l.transitLeg && feedId ? { feedId: feedId.slice(0, 80) } : {}),
      ...(l.transitLeg && fromStop ? { fromStopId: fromStop.slice(0, 80) } : {}),
      ...(l.transitLeg && toStop ? { toStopId: toStop.slice(0, 80) } : {}),
      ...(l.transitLeg && l.headsign ? { direction: `Towards ${l.headsign}`.slice(0, 200) } : {}),
      ...(l.transitLeg ? { stopCount: (l.intermediateStops?.length ?? 0) + 1 } : {}),
      ...(coords.length >= 2 ? { geometry: { type: 'LineString' as const, coordinates: coords } } : {}),
      timeBasis: basis,
      source: 'otp',
    });
  });
  // a walk of a few metres (origin is the stop itself) is noise, not a step
  const steps = legs.filter((l) => !(l.mode === 'walk' && (l.distanceMeters ?? 0) < 30 && legs.length > 1));
  const departureAt = iso(it.start);
  const arrivalAt = iso(it.end);
  const lines = steps.filter((l) => l.geometry).map((l) => l.geometry!.coordinates).slice(0, 50);
  const warnings: string[] = [];
  if (frequency) warnings.push('FREQUENCY_BASED_TIMES');
  if (overWalk) warnings.push('LONG_WALK');
  return {
    id: `otp-${n}`,
    mode: 'transit',
    departureAt,
    arrivalAt,
    durationSeconds: Math.max(1, Math.round((Date.parse(arrivalAt) - Date.parse(departureAt)) / 1000)),
    walkingMeters: Math.round(it.walkDistance),
    transfers: it.numberOfTransfers,
    legs: steps.slice(0, 30),
    ...(lines.length ? { geometry: { type: 'MultiLineString' as const, coordinates: lines } } : {}),
    timezone: req.timezone,
    warnings,
    source: 'otp',
    fetchedAt: new Date(nowMs).toISOString(),
  };
}

type OtpStoptime = { scheduledDeparture: number; realtimeDeparture: number; realtime: boolean; serviceDay: number; headsign?: string | null; trip?: { gtfsId: string } | null };
type OtpGroup = { pattern: { headsign?: string | null; directionId?: number | null; route: { gtfsId: string; shortName?: string | null; longName?: string | null; color?: string | null; mode?: string | null } }; stoptimes: OtpStoptime[] | null };
type OtpDepartures = {
  stop: {
    gtfsId: string;
    name: string;
    stoptimesForPatterns: OtpGroup[] | null;
  } | null;
};

/** Bus stop departures from OTP's static schedule (no realtime matcher on this server → basis "scheduled"). */
export async function otpDepartures(url: string, token: string | undefined, q: { feedId: string; stopId: string; serviceDate: string; after: string; direction?: string }, nowMs: number, tz: string, timeoutMs: number): Promise<DepartureBoard> {
  const afterMs = Math.max(Date.parse(q.after), Date.parse(`${q.serviceDate}T00:00:00Z`) - 14 * 3600000);
  const data = await gql<OtpDepartures>(url, token, DEPARTURES, { id: `${q.feedId}:${q.stopId}`, start: Math.floor(afterMs / 1000), range: 4 * 3600 }, timeoutMs);
  if (!data.stop) throw fail('DEPARTURES_UNAVAILABLE', false, 404);
  const fetchedAt = new Date(nowMs).toISOString();
  const all: (StopDeparture & { _t: number })[] = [];
  const groups = data.stop.stoptimesForPatterns ?? [];
  // Live check (2026-12-06): the production OTP returned no stoptimes at every stop tried, for any date, even where
  // its planner boards trips at that stop (stoptimesForServiceDate was empty too). An empty list from OTP is
  // therefore not evidence of "no service": report the board as unavailable instead of a misleading empty one.
  if (!groups.some((g) => g.stoptimes?.length)) throw fail('DEPARTURES_UNAVAILABLE', true, 502);
  const endMs = afterMs + 4 * 3600000;
  for (const g of groups) {
    const routeId = splitGtfsId(g.pattern.route.gtfsId)[1];
    const rail = g.pattern.route.mode !== 'BUS' ? railRouteFor(g.pattern.route.shortName) : undefined;
    const routeLabelText = clip([g.pattern.route.shortName, g.pattern.route.longName].filter(Boolean).join(' · ') || routeId, 120);
    for (const st of g.stoptimes ?? []) {
      const t = (st.serviceDay + st.scheduledDeparture) * 1000;
      if (t < afterMs - 60000 || t > endMs) continue;
      if (localDateOf(t, tz) !== q.serviceDate && localDateOf(st.serviceDay * 1000 + 43200000, tz) !== q.serviceDate) continue;
      const direction = `Towards ${clip(st.headsign || g.pattern.headsign, 180) || '—'}`;
      const base = {
        id: `${st.trip?.gtfsId ?? routeId}.${st.scheduledDeparture}`.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80),
        feedId: q.feedId,
        stopId: q.stopId,
        routeId: routeId.slice(0, 80),
        routeLabel: routeLabelText,
        ...(hex(g.pattern.route.color) ? { routeColor: hex(g.pattern.route.color) } : {}),
        direction,
        serviceDate: q.serviceDate,
        source: 'otp' as const,
        fetchedAt,
        stale: false,
      };
      if (rail) {
        // OTP expands frequency trips into a headway model; never present those as exact departures
        const h = railHeadway(rail.id, q.serviceDate, t);
        if (h) all.push({ ...base, basis: 'frequency', frequencySeconds: h, _t: t });
        continue;
      }
      all.push({ ...base, basis: 'scheduled', ...(st.trip ? { tripId: st.trip.gtfsId.slice(0, 120) } : {}), departureAt: new Date(t).toISOString(), _t: t });
    }
  }
  const directions = [...new Set(all.map((d) => d.direction!))].slice(0, 10);
  const direction = q.direction && directions.includes(q.direction) ? q.direction : directions[0];
  const seenFreq = new Set<string>();
  const departures = all
    .filter((d) => d.direction === direction)
    .sort((a, b) => a._t - b._t)
    .filter((d) => (d.basis === 'frequency' ? !seenFreq.has(d.routeId) && !!seenFreq.add(d.routeId) : true))
    .slice(0, 8)
    .map(({ _t, ...d }) => d as StopDeparture);
  return { stop: { feedId: q.feedId, stopId: q.stopId, name: clip(data.stop.name, 200) || q.stopId, directions }, serviceDate: q.serviceDate, departures, attribution: 'Schedule via OpenTripPlanner (static GTFS)' };
}

type OtpTrip = {
  trip: {
    gtfsId: string;
    tripHeadsign?: string | null;
    route: { shortName?: string | null; longName?: string | null; mode?: string | null };
    stoptimesForDate: { stop: { gtfsId: string; name: string }; stopPosition: number; scheduledArrival: number; scheduledDeparture: number; serviceDay: number }[];
  } | null;
};

export async function otpTrip(url: string, token: string | undefined, q: { feedId: string; tripId: string; serviceDate: string }, timeoutMs: number): Promise<TripDetail> {
  const gid = q.tripId.includes(':') ? q.tripId : `${q.feedId}:${q.tripId}`;
  const data = await gql<OtpTrip>(url, token, TRIP, { id: gid, date: q.serviceDate.replaceAll('-', '') }, timeoutMs);
  const t = data.trip;
  if (!t || !t.stoptimesForDate.length) throw fail('NO_SERVICE', false, 404);
  const rail = t.route.mode !== 'BUS' ? railRouteFor(t.route.shortName) : undefined;
  const label = clip([t.route.shortName, t.route.longName].filter(Boolean).join(' · '), 120) || 'Route';
  const stops = t.stoptimesForDate.slice(0, 200).map((s, i) => {
    const [feedId, id] = splitGtfsId(s.stop.gtfsId);
    const timed = !rail;
    return {
      stop: { feedId: feedId.slice(0, 80), id: id.slice(0, 80) },
      sequence: Number.isFinite(s.stopPosition) ? s.stopPosition : i,
      name: clip(s.stop.name, 200) || id,
      ...(timed ? { arrivalAt: new Date((s.serviceDay + s.scheduledArrival) * 1000).toISOString(), departureAt: new Date((s.serviceDay + s.scheduledDeparture) * 1000).toISOString() } : {}),
      basis: (timed ? 'scheduled' : 'frequency') as 'scheduled' | 'frequency',
    };
  });
  return {
    tripId: t.gtfsId.slice(0, 120),
    routeLabel: label,
    ...(t.tripHeadsign ? { direction: `Towards ${t.tripHeadsign}`.slice(0, 200) } : {}),
    serviceDate: q.serviceDate,
    basis: rail ? 'frequency' : 'scheduled',
    stops,
  };
}
