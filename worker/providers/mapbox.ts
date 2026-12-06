import type { Coordinates, Leg, PlaceCandidate, RouteEstimate, RouteRequest, TravelPrediction } from '../../shared/contracts';
import { fail } from '../lib/errors';
import { upstreamJson } from '../lib/http';
import { capLine, haversine, safeId } from '../lib/geo';

const API = 'https://api.mapbox.com';
/** Bias searches to the app's service area (Klang Valley) unless the client sends a bbox. */
const DEFAULT_PROXIMITY = '101.6869,3.1390';
/** Beyond these, a door-to-door walk/ride is not a sensible option to offer; reported as NO_ROUTE for the mode. */
const MAX_DISTANCE_M = { walk: 30000, bike: 100000, car: Infinity } as const;

type Feature = {
  geometry?: { coordinates?: [number, number] };
  properties?: { name?: string; mapbox_id?: string; feature_type?: string; full_address?: string; place_formatted?: string };
};

export function mapboxLanguage(locale?: string): string {
  const l = (locale ?? 'en').toLowerCase();
  if (l.startsWith('zh')) return 'zh';
  if (l.startsWith('ms')) return 'ms';
  if (l.startsWith('id')) return 'id';
  return 'en';
}

function toCandidate(f: Feature): PlaceCandidate | null {
  const p = f.properties ?? {};
  const c = f.geometry?.coordinates;
  const name = (p.name ?? '').trim().slice(0, 200);
  if (!name || !c || !p.mapbox_id) return null;
  const secondary = (p.place_formatted ?? p.full_address ?? '').trim().slice(0, 200);
  return {
    id: `mbx_${safeId(p.mapbox_id, 72)}`,
    label: name,
    ...(secondary && secondary !== name ? { secondary } : {}),
    coordinates: { lat: Number(c[1].toFixed(6)), lon: Number(c[0].toFixed(6)) },
    source: 'mapbox',
    // Search Box results carry no permanent-storage right: the client strips coordinates before persisting
    storagePolicy: 'temporary',
    confirmed: false,
  };
}

function dedupe(list: PlaceCandidate[]): PlaceCandidate[] {
  const seen = new Set<string>();
  return list.filter((p) => {
    const k = `${p.label.toLowerCase()}|${p.coordinates?.lat.toFixed(3)}|${p.coordinates?.lon.toFixed(3)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function searchPlaces(token: string, q: { q: string; country?: string; bbox?: [number, number, number, number]; locale?: string }, timeoutMs: number): Promise<PlaceCandidate[]> {
  const u = new URL(`${API}/search/searchbox/v1/forward`);
  u.searchParams.set('q', q.q.slice(0, 120));
  u.searchParams.set('auto_complete', 'true');
  u.searchParams.set('limit', '10');
  u.searchParams.set('language', mapboxLanguage(q.locale));
  u.searchParams.set('country', (q.country ?? 'my').toLowerCase());
  if (q.bbox) u.searchParams.set('bbox', q.bbox.join(','));
  else u.searchParams.set('proximity', DEFAULT_PROXIMITY);
  u.searchParams.set('access_token', token);
  const { status, body } = await upstreamJson<{ features?: Feature[] }>('mapbox', u.toString(), {}, timeoutMs);
  if (status === 400 || status === 422) throw fail('INVALID_REQUEST', false, 400);
  if (status >= 400) throw fail('PROVIDER_TIMEOUT', status >= 500, 502);
  return dedupe((body.features ?? []).map(toCandidate).filter((x): x is PlaceCandidate => !!x)).slice(0, 20);
}

export async function reversePlace(token: string, c: Coordinates, locale: string | undefined, timeoutMs: number): Promise<PlaceCandidate[]> {
  const u = new URL(`${API}/search/searchbox/v1/reverse`);
  u.searchParams.set('longitude', String(c.lon));
  u.searchParams.set('latitude', String(c.lat));
  u.searchParams.set('limit', '5');
  // poi/address/street first: a bare postcode is not a useful label for "my location"
  u.searchParams.set('types', 'poi,address,street,neighborhood,locality,place');
  u.searchParams.set('language', mapboxLanguage(locale));
  u.searchParams.set('access_token', token);
  const { status, body } = await upstreamJson<{ features?: Feature[] }>('mapbox', u.toString(), {}, timeoutMs);
  if (status >= 400) throw fail(status === 422 || status === 400 ? 'INVALID_REQUEST' : 'PROVIDER_TIMEOUT', status >= 500, 502);
  return dedupe((body.features ?? []).map(toCandidate).filter((x): x is PlaceCandidate => !!x)).slice(0, 20);
}

type DirectionsBody = { code?: string; message?: string; routes?: { duration: number; distance: number; geometry?: { type: 'LineString'; coordinates: [number, number][] } }[] };

const PROFILE = { walk: 'walking', bike: 'cycling', car: 'driving-traffic' } as const;

async function directions(token: string, profile: string, o: Coordinates, d: Coordinates, extra: Record<string, string>, timeoutMs: number) {
  const u = new URL(`${API}/directions/v5/mapbox/${profile}/${o.lon},${o.lat};${d.lon},${d.lat}`);
  u.searchParams.set('geometries', 'geojson');
  u.searchParams.set('overview', 'full');
  u.searchParams.set('steps', 'false');
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  u.searchParams.set('access_token', token);
  const { status, body } = await upstreamJson<DirectionsBody>('mapbox', u.toString(), {}, timeoutMs);
  if (body.code === 'NoRoute') throw fail('NO_ROUTE', false, 404);
  if (body.code === 'NoSegment') throw fail('UNSUPPORTED_COVERAGE', false, 422);
  if (body.code === 'InvalidInput' || status === 422) throw fail('INVALID_REQUEST', false, 400);
  if (status >= 400 || body.code !== 'Ok' || !body.routes?.[0]) throw fail('NO_ROUTE', status >= 500, 502);
  return body.routes[0];
}

/** Mapbox accepts YYYY-MM-DDThh:mm (origin-local), YYYY-MM-DDThh:mm:ss or YYYY-MM-DDThh:mm:ssZ — not hh:mmZ (verified). */
export const minuteIso = (ms: number) => `${new Date(Math.floor(ms / 60000) * 60000).toISOString().slice(0, 16)}:00Z`;

export async function roadRoute(token: string, mode: 'walk' | 'bike' | 'car', req: RouteRequest, nowMs: number, timeoutMs: number): Promise<RouteEstimate> {
  if (haversine(req.origin, req.destination) > MAX_DISTANCE_M[mode]) throw fail('NO_ROUTE', false, 404);
  const at = req.timeMode === 'now' ? nowMs : Date.parse(req.at);
  const future = at > nowMs + 5 * 60000;
  let profile: string = PROFILE[mode];
  const extra: Record<string, string> = {};
  let historical = false;
  if (mode === 'car' && future) {
    historical = true;
    // arrive_by exists only on mapbox/driving; depart_at on driving-traffic (both: historical speeds)
    if (req.timeMode === 'arriveBy') {
      profile = 'driving';
      extra.arrive_by = minuteIso(at);
    } else extra.depart_at = minuteIso(at);
  }
  const r = await directions(token, profile, req.origin, req.destination, extra, timeoutMs);
  const dur = Math.max(1, Math.round(r.duration));
  const dep = req.timeMode === 'arriveBy' ? at - dur * 1000 : at;
  const arr = dep + dur * 1000;
  const iso = (ms: number) => new Date(ms).toISOString();
  const coords = r.geometry?.coordinates && r.geometry.coordinates.length >= 2 ? capLine(r.geometry.coordinates) : null;
  const geometry = coords ? ({ type: 'LineString', coordinates: coords } as const) : undefined;
  const leg: Leg = {
    id: `${mode}-1`,
    mode,
    startAt: iso(dep),
    endAt: iso(arr),
    durationSeconds: dur,
    distanceMeters: Math.round(r.distance),
    fromLabel: 'origin',
    toLabel: 'destination',
    ...(geometry ? { geometry } : {}),
    timeBasis: 'estimated',
    source: 'mapbox',
  };
  return {
    id: `mbx-${mode}`,
    mode,
    departureAt: iso(dep),
    arrivalAt: iso(arr),
    durationSeconds: dur,
    distanceMeters: Math.round(r.distance),
    ...(mode === 'walk' ? { walkingMeters: Math.round(r.distance) } : {}),
    legs: [leg],
    ...(geometry ? { geometry } : {}),
    timezone: req.timezone,
    warnings: historical ? ['HISTORICAL_TRAFFIC_ESTIMATE'] : [],
    source: 'mapbox',
    fetchedAt: iso(nowMs),
    // "now" on driving-traffic mixes live and typical traffic; future times are typical (historical) only
    trafficBasis: mode === 'car' ? (historical ? 'historical' : 'unknown') : 'none',
  };
}

/** Up to six departure slots, car only (walk/bike durations do not depend on the hour: basis none, no calls). */
export async function predict(token: string, req: { origin: Coordinates; destination: Coordinates; timestamps: string[]; profile: 'car' | 'walk' | 'bike' }, nowMs: number, timeoutMs: number): Promise<TravelPrediction> {
  if (req.profile !== 'car') {
    return { profile: req.profile, samples: req.timestamps.slice(0, 6).map((at) => ({ at, durationSeconds: null })), basis: 'none', source: 'mapbox' };
  }
  const samples = await Promise.all(
    req.timestamps.slice(0, 6).map(async (at) => {
      const ms = Date.parse(at);
      // the past has no prediction; a slot that fails individually stays null instead of failing the set
      if (ms < nowMs - 60000) return { at, durationSeconds: null };
      try {
        const r = await directions(token, 'driving-traffic', req.origin, req.destination, ms > nowMs + 5 * 60000 ? { depart_at: minuteIso(ms) } : {}, timeoutMs);
        return { at, durationSeconds: Math.max(1, Math.round(r.duration)) };
      } catch {
        return { at, durationSeconds: null };
      }
    }),
  );
  return { profile: 'car', samples, basis: 'historical', source: 'mapbox' };
}

export const placeIdFor = (p: PlaceCandidate) => p.id;
