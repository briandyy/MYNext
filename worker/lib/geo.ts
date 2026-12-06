import type { Coordinates } from '../../shared/contracts';

export function haversine(a: Coordinates, b: Coordinates): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Google encoded polyline (precision 5, as OTP's legGeometry.points) → GeoJSON [lon, lat] positions. */
export function decodePolyline(str: string, precision = 5): [number, number][] {
  const factor = 10 ** precision;
  const out: [number, number][] = [];
  let lat = 0;
  let lon = 0;
  let i = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0;
      let result = 0;
      let b: number;
      do {
        b = str.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && i < str.length);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta;
      else lon += delta;
    }
    out.push([Number((lon / factor).toFixed(6)), Number((lat / factor).toFixed(6))]);
  }
  return out;
}

/** Keep LineString within the contract's 5000-point cap by uniform thinning (endpoints kept). */
export function capLine(coords: [number, number][], max = 5000): [number, number][] {
  if (coords.length <= max) return coords;
  const step = (coords.length - 1) / (max - 1);
  const out: [number, number][] = [];
  for (let k = 0; k < max; k++) out.push(coords[Math.round(k * step)]!);
  return out;
}

/** Stable, contract-safe id fragment. */
export const safeId = (s: string, max = 80) => s.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, max) || 'x';
