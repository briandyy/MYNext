import type { PlaceCandidate } from '@shared/contracts';

/**
 * SYNTHETIC fixture places (Session A). Approximate coordinates of public landmarks for layout/demo only —
 * not provider results, not user addresses. Search in live mode comes from the Worker (Mapbox Search Box).
 */
const P = (id: string, label: string, secondary: string, lat: number, lon: number): PlaceCandidate => ({
  id: `fx_${id}`,
  label,
  secondary,
  coordinates: { lat, lon },
  source: 'fixture',
  storagePolicy: 'permitted', // synthetic project-owned demo data, safe to keep
  confirmed: false,
});

export const FIXTURE_PLACES: PlaceCandidate[] = [
  P('klcc', 'Suria KLCC', 'Kuala Lumpur City Centre', 3.1579, 101.7123),
  P('klsentral', 'KL Sentral', 'Brickfields, Kuala Lumpur', 3.1343, 101.6862),
  P('bukitbintang', 'Bukit Bintang', 'Kuala Lumpur', 3.1466, 101.7113),
  P('pasarseni', 'Pasar Seni', 'Kuala Lumpur', 3.1424, 101.6955),
  P('midvalley', 'Mid Valley Megamall', 'Lingkaran Syed Putra', 3.1177, 101.6776),
  P('themines', 'The Mines', 'Seri Kembangan, Selangor', 3.0285, 101.7179),
  P('serdangjaya', 'MRT Serdang Jaya', 'Seri Kembangan, Selangor', 3.0218, 101.7098),
  P('upm', 'Universiti Putra Malaysia', 'Serdang, Selangor', 3.0021, 101.7069),
  P('apu', 'Asia Pacific University', 'Technology Park Malaysia, Bukit Jalil', 3.0553, 101.7006),
  P('bukitjalil', 'Bukit Jalil', 'Kuala Lumpur', 3.0582, 101.6922),
  P('titiwangsa', 'Titiwangsa', 'Kuala Lumpur', 3.1735, 101.6955),
  P('trx', 'Tun Razak Exchange (TRX)', 'Kuala Lumpur', 3.1425, 101.7208),
  P('putrajaya', 'Putrajaya Sentral', 'Putrajaya', 2.9311, 101.6724),
  P('klia', 'KLIA Terminal 1', 'Sepang, Selangor', 2.7456, 101.7072),
  P('genting', 'Genting Highlands', 'Pahang — outside demo transit coverage', 3.4236, 101.7932),
  P('penang', 'George Town', 'Penang — outside demo transit coverage', 5.4141, 100.3288),
];

export function searchFixturePlaces(q: string): PlaceCandidate[] {
  const n = q.normalize('NFKC').toLowerCase().trim();
  return FIXTURE_PLACES.filter((p) => `${p.label} ${p.secondary}`.toLowerCase().includes(n) || p.id.includes(n.replace(/\s+/g, ''))).slice(0, 8);
}

/** Demo coverage area for synthetic transit (Klang Valley). Outside → UNSUPPORTED_COVERAGE. */
export function inDemoTransitArea(lat: number, lon: number): boolean {
  return lat > 2.7 && lat < 3.3 && lon > 101.45 && lon < 101.85;
}
