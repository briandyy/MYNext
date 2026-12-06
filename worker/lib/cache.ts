/**
 * Edge cache for public, non-personal provider data only (weather by rounded coordinate/hour, OTP stop
 * departures, catalog). Never used for AI responses, documents or Mapbox Search results (PRD §12).
 * Keys are synthetic URLs on a reserved host so nothing collides with real routes.
 */
const store = (): Cache | null => {
  const c = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return c?.default ?? null;
};

export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const cache = store();
  const req = new Request(`https://cache.mynext.internal/${encodeURIComponent(key)}`);
  if (cache) {
    const hit = await cache.match(req).catch(() => undefined);
    if (hit) return (await hit.json()) as T;
  }
  const value = await load();
  if (cache) {
    const res = new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttlSeconds}` } });
    await cache.put(req, res).catch(() => undefined);
  }
  return value;
}
