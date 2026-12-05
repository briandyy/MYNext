import type { DepartureBoard, StopDeparture, TransitCatalog, TransitPattern, TransitStop, TripDetail } from '@shared/contracts';
import { localDateOf } from '@shared/domain';

/**
 * SYNTHETIC transit catalog shaped like the existing GTFS/OTP data (PRD §9.3–9.4). It is a small DEMO SUBSET with
 * approximate coordinates and illustrative colours — not the official network, not verified coverage, and not
 * derived from the supplied PDF artwork. `partial: true` is always set. Session B replaces it with the real catalog.
 */
const FEED = 'demo-kv';
const TZ = 'Asia/Kuala_Lumpur';

type S = [id: string, name: string, lat: number, lon: number];
const LINES: { id: string; code: string; label: string; color: string; stops: S[] }[] = [
  {
    id: 'PYL',
    code: 'PY',
    label: 'MRT Putrajaya Line',
    color: '#E0A100',
    stops: [
      ['titiwangsa', 'Titiwangsa', 3.1735, 101.6955],
      ['hkl', 'Hospital Kuala Lumpur', 3.1716, 101.7019],
      ['ampangpark', 'Ampang Park', 3.1599, 101.7188],
      ['persiaranklcc', 'Persiaran KLCC', 3.1569, 101.7187],
      ['trx', 'Tun Razak Exchange (TRX)', 3.1425, 101.7208],
      ['chansowlin', 'Chan Sow Lin', 3.1279, 101.7155],
      ['serdangjaya', 'Serdang Jaya', 3.0218, 101.7098],
      ['upm', 'UPM', 3.0062, 101.7038],
      ['putrajayasentral', 'Putrajaya Sentral', 2.9311, 101.6724],
    ],
  },
  {
    id: 'KGL',
    code: 'KG',
    label: 'MRT Kajang Line',
    color: '#1E8A4C',
    stops: [
      ['muziumnegara', 'Muzium Negara', 3.1374, 101.6877],
      ['pasarseni', 'Pasar Seni', 3.1424, 101.6955],
      ['merdeka', 'Merdeka', 3.1416, 101.7016],
      ['bukitbintang', 'Bukit Bintang', 3.1466, 101.7113],
      ['trx', 'Tun Razak Exchange (TRX)', 3.1425, 101.7208],
      ['cochrane', 'Cochrane', 3.1323, 101.7228],
      ['maluri', 'Maluri', 3.1235, 101.7273],
      ['kajang', 'Kajang', 2.9831, 101.7906],
    ],
  },
  {
    id: 'KJL',
    code: 'KJ',
    label: 'LRT Kelana Jaya Line',
    color: '#D1344B',
    stops: [
      ['klcc', 'KLCC', 3.1590, 101.7135],
      ['kampungbaru', 'Kampung Baru', 3.1613, 101.7068],
      ['dangwangi', 'Dang Wangi', 3.1568, 101.7019],
      ['masjidjamek', 'Masjid Jamek', 3.1494, 101.6965],
      ['pasarseni', 'Pasar Seni', 3.1424, 101.6955],
      ['klsentral', 'KL Sentral', 3.1343, 101.6862],
      ['bangsar', 'Bangsar', 3.1278, 101.6791],
    ],
  },
  {
    id: 'MRL',
    code: 'MR',
    label: 'KL Monorail',
    color: '#7FAE2E',
    stops: [
      ['klsentral-mr', 'KL Sentral', 3.1325, 101.6878],
      ['tunsambanthan', 'Tun Sambanthan', 3.1312, 101.6907],
      ['hangtuah', 'Hang Tuah', 3.1399, 101.7057],
      ['bukitbintang-mr', 'Bukit Bintang', 3.1460, 101.7112],
      ['rajachulan', 'Raja Chulan', 3.1508, 101.7105],
      ['medantuanku', 'Medan Tuanku', 3.1592, 101.6983],
      ['titiwangsa-mr', 'Titiwangsa', 3.1739, 101.6960],
    ],
  },
];

const stopIdOf = (line: string, sid: string) => (['trx', 'pasarseni'].includes(sid) ? sid : `${line.toLowerCase()}-${sid}`);

function provenance(now: string) {
  return { source: 'fixture' as const, version: 'demo-2026-12', fetchedAt: now, validFrom: '2026-12-01', validThrough: '2026-12-31', attribution: 'Demo data (synthetic)', stale: false };
}

export function fixtureCatalog(now: string): TransitCatalog {
  const stops = new Map<string, TransitStop>();
  const patterns: TransitPattern[] = [];
  for (const l of LINES) {
    const ordered = l.stops.map(([sid, name, lat, lon]) => {
      const id = stopIdOf(l.id, sid);
      const ex = stops.get(id);
      if (ex) ex.routeRefs.push({ feedId: FEED, id: l.id });
      else stops.set(id, { ref: { feedId: FEED, id }, name, coordinates: { lat, lon }, routeRefs: [{ feedId: FEED, id: l.id }], provenance: provenance(now) });
      return { feedId: FEED, id };
    });
    patterns.push({ id: `${l.id}-0`, routeRef: { feedId: FEED, id: l.id }, label: l.label, code: l.code, direction: l.stops.at(-1)![1], orderedStops: ordered, color: l.color, provenance: provenance(now) });
  }
  const t = (a: string, b: string) => ({ from: { feedId: FEED, id: a }, to: { feedId: FEED, id: b }, source: 'explicit' as const, provenance: provenance(now) });
  // two demo bus stops (no pattern geometry): one normal, one deliberately stale to exercise the stale state
  for (const b of [BUS_STOP, STALE_STOP])
    stops.set(b.stopId, { ref: { feedId: FEED, id: b.stopId }, name: b.name, coordinates: b.coordinates, routeRefs: [], provenance: provenance(now) });
  return {
    stops: [...stops.values()],
    patterns,
    // only interchanges explicitly listed in this fixture; shared stop IDs (TRX, Pasar Seni) are already one station
    transfers: [t('kjl-klsentral', 'mrl-klsentral-mr'), t('kgl-bukitbintang', 'mrl-bukitbintang-mr'), t('pyl-titiwangsa', 'mrl-titiwangsa-mr')],
    partial: true,
    warnings: ['DEMO_SUBSET'],
  };
}

export const BUS_STOP = { feedId: FEED, stopId: 'bus-themines', name: 'The Mines (Bus Stop)', coordinates: { lat: 3.0289, lon: 101.7171 } };
export const STALE_STOP = { feedId: FEED, stopId: 'bus-stale-demo', name: 'Jalan Demo (stale feed example)', coordinates: { lat: 3.0402, lon: 101.7041 } };

function lineFor(stopId: string) {
  return LINES.filter((l) => l.stops.some(([sid]) => stopIdOf(l.id, sid) === stopId));
}

export function fixtureDepartures(stopId: string, serviceDate: string, now: string, direction?: string): DepartureBoard | null {
  const nowMs = Date.parse(now);
  const base = { feedId: FEED, stopId, serviceDate, source: 'fixture' as const, fetchedAt: now, stale: false };
  const at = (min: number) => new Date(nowMs + min * 60000).toISOString();
  if (stopId === BUS_STOP.stopId) {
    const dirs = ['Towards MRT Serdang Jaya', 'Towards Seri Kembangan'];
    const dir = direction ?? dirs[0]!;
    const deps: StopDeparture[] =
      dir === dirs[0]
        ? [
            { ...base, id: 'b1', routeId: 'T569', routeLabel: 'Rapid KL T569', direction: dir, basis: 'estimated', tripId: 'T569-a', departureAt: at(8) },
            { ...base, id: 'b2', routeId: 'T569', routeLabel: 'Rapid KL T569', direction: dir, basis: 'scheduled', tripId: 'T569-b', departureAt: at(27) },
            { ...base, id: 'b3', routeId: 'T569', routeLabel: 'Rapid KL T569', direction: dir, basis: 'scheduled', tripId: 'T569-c', departureAt: at(47) },
          ]
        : [{ ...base, id: 'b4', routeId: 'T569', routeLabel: 'Rapid KL T569', direction: dir, basis: 'scheduled', tripId: 'T569-d', departureAt: at(15) }];
    return { stop: { feedId: FEED, stopId, name: BUS_STOP.name, directions: dirs }, serviceDate, departures: serviceDate === localDateOf(now, TZ) ? deps : deps.map((d) => ({ ...d, serviceDate })), validThrough: '2026-12-31', attribution: 'Demo data (synthetic)' };
  }
  if (stopId === STALE_STOP.stopId) {
    return {
      stop: { feedId: FEED, stopId, name: STALE_STOP.name, directions: ['Towards Bukit Jalil'] },
      serviceDate,
      departures: [{ ...base, id: 's1', routeId: 'T570', routeLabel: 'Rapid KL T570', direction: 'Towards Bukit Jalil', basis: 'estimated', departureAt: at(3), fetchedAt: new Date(nowMs - 9 * 60000).toISOString(), stale: true }],
      attribution: 'Demo data (synthetic)',
    };
  }
  const lines = lineFor(stopId);
  if (!lines.length) return null;
  const stopName = lines[0]!.stops.find(([sid]) => stopIdOf(lines[0]!.id, sid) === stopId)![1];
  const directions = lines.flatMap((l) => [`Towards ${l.stops.at(-1)![1]}`, `Towards ${l.stops[0]![1]}`]);
  const dir = direction ?? directions[0]!;
  const departures: StopDeparture[] = lines
    .flatMap((l) => [`Towards ${l.stops.at(-1)![1]}`, `Towards ${l.stops[0]![1]}`].map((d) => ({ l, d })))
    .filter(({ d }) => d === dir)
    .map(({ l, d }, i) => ({
      ...base,
      id: `f${i}`,
      routeId: l.id,
      routeLabel: l.label,
      routeColor: l.color,
      direction: d,
      basis: 'frequency' as const, // rail exact_times=0 in tested feeds → headway only, never an exact clock
      frequencySeconds: l.id === 'MRL' ? { min: 360, max: 600 } : { min: 240, max: 300 },
    }));
  return { stop: { feedId: FEED, stopId, name: stopName, directions }, serviceDate, departures, validThrough: '2026-12-31', attribution: 'Demo data (synthetic)' };
}

export function fixtureTrip(tripId: string, serviceDate: string, now: string): TripDetail | null {
  const offsets: Record<string, number> = { 'T569-a': 8, 'T569-b': 27, 'T569-c': 47 };
  const offset = offsets[tripId];
  if (offset === undefined) return null; // trip detail unsupported → typed TRIP_UNAVAILABLE
  const nowMs = Date.parse(now);
  const names = ['The Mines (Bus Stop)', 'Jalan Besar Seri Kembangan', 'Taman Universiti', 'MRT Serdang Jaya'];
  return {
    tripId,
    routeLabel: 'Rapid KL T569',
    direction: 'Towards MRT Serdang Jaya',
    serviceDate,
    basis: 'scheduled',
    stops: names.map((name, i) => ({
      stop: { feedId: FEED, id: `t569-${i}` },
      sequence: i,
      name,
      departureAt: new Date(nowMs + (offset + i * 4) * 60000).toISOString(),
      basis: 'scheduled' as const,
    })),
  };
}

export { LINES as FIXTURE_LINES, FEED as FIXTURE_FEED, stopIdOf };
