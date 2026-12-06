import type { Coordinates, WeatherResult } from '../../shared/contracts';
import { fail } from '../lib/errors';
import { upstreamJson } from '../lib/http';
import { cached } from '../lib/cache';

/** Open-Meteo forecast horizon (default forecast_days max = 16). Beyond it we say so instead of guessing. */
const HORIZON_DAYS = 15;

/** WMO weather interpretation codes → contract condition codes. */
export function wmoToCondition(code: number | null | undefined): 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog' | 'unknown' {
  if (code === null || code === undefined || !Number.isFinite(code)) return 'unknown';
  if (code <= 1) return 'clear';
  if (code <= 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 95) return 'storm';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 86) || (code >= 71 && code <= 77)) return 'rain';
  return 'unknown';
}

export async function weatherAt(base: string, apiKey: string | undefined, q: { coordinates: Coordinates; at: string }, nowMs: number, timeoutMs: number): Promise<WeatherResult> {
  const atMs = Date.parse(q.at);
  const horizonEnd = Math.floor(nowMs / 3600000) * 3600000 + HORIZON_DAYS * 86400000;
  if (atMs > horizonEnd) return { status: 'outsideHorizon', horizonEndsAt: new Date(horizonEnd).toISOString(), source: 'weather' };
  // the past beyond a day is not a forecast question either
  if (atMs < nowMs - 86400000) return { status: 'outsideHorizon', horizonEndsAt: new Date(horizonEnd).toISOString(), source: 'weather' };
  const hour = new Date(Math.round(atMs / 3600000) * 3600000);
  const hourKey = hour.toISOString().slice(0, 13) + ':00';
  // ~1 km grid: rounding keeps the cache useful without storing a precise user position in the key
  const lat = Number(q.coordinates.lat.toFixed(2));
  const lon = Number(q.coordinates.lon.toFixed(2));
  const row = await cached(`wx:${lat}:${lon}:${hourKey}`, 1800, async () => {
    const u = new URL(`${base}/forecast`);
    u.searchParams.set('latitude', String(lat));
    u.searchParams.set('longitude', String(lon));
    u.searchParams.set('hourly', 'temperature_2m,precipitation_probability,weather_code');
    u.searchParams.set('timezone', 'GMT');
    u.searchParams.set('start_hour', hourKey);
    u.searchParams.set('end_hour', hourKey);
    if (apiKey) u.searchParams.set('apikey', apiKey);
    const { status, body } = await upstreamJson<{ error?: boolean; hourly?: { time: string[]; temperature_2m: (number | null)[]; precipitation_probability?: (number | null)[]; weather_code?: (number | null)[] } }>('weather', u.toString(), {}, timeoutMs);
    if (status === 400 || body.error) return null; // out of the provider's allowed range
    if (status >= 400 || !body.hourly?.time?.length) throw fail('PROVIDER_TIMEOUT', true, 502);
    return { t: body.hourly.temperature_2m[0] ?? null, p: body.hourly.precipitation_probability?.[0] ?? null, w: body.hourly.weather_code?.[0] ?? null };
  });
  if (!row || row.t === null) return { status: 'outsideHorizon', horizonEndsAt: new Date(horizonEnd).toISOString(), source: 'weather' };
  return {
    status: 'ok',
    at: q.at,
    temperatureC: Math.round(row.t * 10) / 10,
    ...(row.p !== null ? { precipitationProbability: Math.max(0, Math.min(100, Math.round(row.p))) } : {}),
    conditionCode: wmoToCondition(row.w),
    source: 'weather',
    fetchedAt: new Date(nowMs).toISOString(),
  };
}
