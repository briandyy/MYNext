import { fail, ApiFailure } from './errors';

export type UpstreamKind = 'mapbox' | 'otp' | 'wandb' | 'weather' | 'gtfs';

/** Error code used when a provider is down or answers garbage, per capability. */
const UNAVAILABLE = {
  mapbox: 'PROVIDER_TIMEOUT',
  otp: 'CATALOG_UNAVAILABLE',
  wandb: 'AI_UNAVAILABLE',
  weather: 'PROVIDER_TIMEOUT',
  gtfs: 'DEPARTURES_UNAVAILABLE',
} as const;

/**
 * fetch with a hard timeout, no redirects to foreign hosts, Retry-After honoured as a typed RATE_LIMITED,
 * and no provider body leaking into the client error.
 */
export async function upstream(kind: UpstreamKind, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // Workers support only 'follow' | 'manual': take 'manual' and refuse any redirect (no hop to a foreign host)
    const res = await fetch(url, { ...init, signal: ctrl.signal, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) throw fail(UNAVAILABLE[kind], false, 502);
    if (res.status === 429) {
      const ra = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
      throw fail('RATE_LIMITED', true, 429, Number.isFinite(ra) ? { retryAfterSeconds: Math.min(ra, 3600) } : undefined);
    }
    return res;
  } catch (e) {
    if (e instanceof ApiFailure) throw e;
    if (ctrl.signal.aborted) throw fail('PROVIDER_TIMEOUT', true, 504);
    // DNS/TLS/connection failure: the provider is unreachable from this edge (log the class only, never the URL: it may hold a token)
    console.warn(JSON.stringify({ at: 'upstream', kind, error: (e as Error)?.name ?? 'Error', message: String((e as Error)?.message ?? '').replace(/access_token=[^&\s]+/g, 'access_token=***').slice(0, 160) }));
    throw fail(UNAVAILABLE[kind], true, 502);
  } finally {
    clearTimeout(timer);
  }
}

export async function upstreamJson<T = unknown>(kind: UpstreamKind, url: string, init: RequestInit, timeoutMs: number): Promise<{ status: number; body: T }> {
  const res = await upstream(kind, url, init, timeoutMs);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw fail(UNAVAILABLE[kind], res.status >= 500, 502);
  }
  return { status: res.status, body: body as T };
}

/** Small concurrency gate so one request cannot fan out into a burst against a shared upstream (OTP: 60/min/IP). */
export class Gate {
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(private readonly max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/**
 * Per-isolate sliding-window limiter. Workers isolates are not global, so this protects an upstream from one
 * hot isolate rather than enforcing an account-wide quota (documented in docs/BACKEND_HANDOFF.md).
 */
export class WindowLimiter {
  private hits: number[] = [];
  constructor(private readonly max: number, private readonly windowMs: number) {}
  take(now = Date.now()): number | null {
    this.hits = this.hits.filter((t) => now - t < this.windowMs);
    if (this.hits.length >= this.max) return Math.ceil((this.windowMs - (now - this.hits[0]!)) / 1000);
    this.hits.push(now);
    return null;
  }
}

/** Per-isolate daily counter (UTC day) for spend guards. Best effort, see WindowLimiter. */
export class DailyBudget {
  private day = '';
  private used = 0;
  constructor(private readonly limit: () => number) {}
  take(n = 1): boolean {
    const d = new Date().toISOString().slice(0, 10);
    if (d !== this.day) {
      this.day = d;
      this.used = 0;
    }
    if (this.used + n > this.limit()) return false;
    this.used += n;
    return true;
  }
}
