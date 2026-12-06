import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  AiCommandRequest,
  AiPlanRequest,
  AiTitle,
  AiTitleRequest,
  CatalogQuery,
  CONTRACT_VERSION,
  DepartureBoard,
  DeparturesQuery,
  Health,
  ImportVisionRequest,
  ImportVisionResult,
  PlaceCandidate,
  PlaceSearchQuery,
  PlanProposal,
  PredictRequest,
  ReverseRequest,
  RouteComparison,
  RouteRequest,
  TransitCatalog,
  TravelPrediction,
  TripDetail,
  TripQuery,
  WeatherQuery,
  WeatherResult,
  type ErrorCode,
  type RouteEstimate,
} from '../shared/contracts';
import { cfg, type Env } from './env';
import { ApiFailure, fail, STATUS } from './lib/errors';
import { DailyBudget, WindowLimiter } from './lib/http';
import { cached } from './lib/cache';
import * as mapbox from './providers/mapbox';
import * as otp from './providers/otp';
import { isRailStop, RAIL_FEED, railCatalog, railDepartures } from './providers/rail';
import { weatherAt } from './providers/weather';
import { interpretPage } from './ai/vision';
import { aiCommand, planAsCommand } from './ai/command';
import { aiTitle } from './ai/title';

type Vars = { requestId: string; started: number };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const app = new Hono<{ Bindings: Env; Variables: Vars }>().basePath('/api/v1');

// ---------- per-isolate guards (best effort; documented in BACKEND_HANDOFF.md) ----------
const ipLimiters = new Map<string, WindowLimiter>();
const aiIpLimiters = new Map<string, WindowLimiter>();
function limitFor(map: Map<string, WindowLimiter>, ip: string, max: number) {
  if (map.size > 5000) map.clear(); // bounded memory
  let l = map.get(ip);
  if (!l) map.set(ip, (l = new WindowLimiter(max, 60000)));
  return l;
}
let aiBudget: DailyBudget | null = null;
let visionBudget: DailyBudget | null = null;

const BODY_LIMIT: Record<string, number> = {
  '/api/v1/import/interpret': 6 * 1024 * 1024,
  '/api/v1/ai/command': 1024 * 1024,
  '/api/v1/ai/plan': 1024 * 1024,
};
const DEFAULT_BODY_LIMIT = 64 * 1024;

const newId = (p: string) => `${p}_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;

function meta(c: C, source: string, expiresInSeconds?: number) {
  const now = Date.now();
  return {
    requestId: c.get('requestId'),
    contractVersion: CONTRACT_VERSION,
    source: source.slice(0, 40),
    fetchedAt: new Date(now).toISOString(),
    ...(expiresInSeconds ? { expiresAt: new Date(now + expiresInSeconds * 1000).toISOString() } : {}),
  };
}

/** Validate the payload we are about to send against the frozen contract: a provider-mapping bug must never reach the client as "ok". */
function ok<T extends z.ZodType>(c: C, schema: T, data: unknown, source: string, opts: { expires?: number; cache?: number } = {}) {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    console.error(JSON.stringify({ at: 'response-schema', path: new URL(c.req.url).pathname, requestId: c.get('requestId'), issues: parsed.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.'), code: i.code })) }));
    throw fail('SCHEMA_INVALID', true, 502);
  }
  c.header('Cache-Control', opts.cache ? `public, max-age=${opts.cache}` : 'no-store');
  return c.json({ ok: true, data: parsed.data, meta: meta(c, source, opts.expires) }, 200);
}

function errorResponse(c: C, code: ErrorCode, retryable: boolean, status: number, params?: Record<string, string | number>) {
  c.header('Cache-Control', 'no-store');
  if (params?.retryAfterSeconds) c.header('Retry-After', String(params.retryAfterSeconds));
  return c.json({ ok: false, error: { code, retryable, ...(params ? { params } : {}) }, meta: meta(c, 'worker') }, status as 400);
}

/** GET query → object; JSON-encoded values (objects/arrays, as HttpApi sends them) are decoded. */
function readQuery(c: C): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of new URL(c.req.url).searchParams) {
    if (v.startsWith('{') || v.startsWith('[')) {
      try {
        out[k] = JSON.parse(v);
        continue;
      } catch {
        throw fail('INVALID_REQUEST', false, 400);
      }
    }
    out[k] = v;
  }
  return out;
}

async function readBody(c: C): Promise<unknown> {
  const path = new URL(c.req.url).pathname;
  const limit = BODY_LIMIT[path] ?? DEFAULT_BODY_LIMIT;
  const declared = Number(c.req.header('content-length') ?? '0');
  if (declared > limit) throw fail(path.includes('import') ? 'INVALID_DOCUMENT' : 'INVALID_REQUEST', false, 413);
  if (!(c.req.header('content-type') ?? '').toLowerCase().includes('application/json')) throw fail('INVALID_REQUEST', false, 415);
  const text = await c.req.text();
  if (text.length > limit) throw fail(path.includes('import') ? 'INVALID_DOCUMENT' : 'INVALID_REQUEST', false, 413);
  try {
    return JSON.parse(text);
  } catch {
    throw fail('INVALID_REQUEST', false, 400);
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown, code: ErrorCode = 'INVALID_REQUEST'): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw fail(code, false, 400);
  return r.data;
}

const requireKey = (v: string | undefined, code: ErrorCode) => {
  if (!v) throw fail(code, false, 503);
  return v;
};

// ---------- middleware ----------
app.use('*', async (c, next) => {
  c.set('requestId', `req_${crypto.randomUUID()}`);
  c.set('started', Date.now());
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Request-Id', c.get('requestId'));
  const method = c.req.method;
  if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') return errorResponse(c, 'INVALID_REQUEST', false, 405);
  // Browser origin check (PRD §12). Same-origin requests and server-side tools (no Origin header) pass;
  // cross-site browsers must be on the allow-list. No CORS headers are emitted: the API is same-origin only.
  const origin = c.req.header('origin');
  if (origin) {
    const self = new URL(c.req.url).origin;
    const allowed = (c.env.ALLOWED_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (origin !== self && !allowed.includes(origin)) return errorResponse(c, 'INVALID_REQUEST', false, 403);
  }
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const wait = limitFor(ipLimiters, ip, 120).take();
  if (wait !== null) return errorResponse(c, 'RATE_LIMITED', true, 429, { retryAfterSeconds: wait });
  await next();
  console.log(JSON.stringify({ requestId: c.get('requestId'), method, path: new URL(c.req.url).pathname, status: c.res.status, ms: Date.now() - c.get('started') }));
});

app.onError((err, c) => {
  if (err instanceof ApiFailure) return errorResponse(c as C, err.code, err.retryable, err.status ?? STATUS[err.code] ?? 502, err.params);
  // unexpected: log the type only (no payloads, no secrets), answer generically
  console.error(JSON.stringify({ at: 'unhandled', requestId: (c as C).get('requestId'), name: (err as Error)?.name, message: String((err as Error)?.message ?? '').slice(0, 120) }));
  return errorResponse(c as C, 'PROVIDER_TIMEOUT', true, 500);
});
app.notFound((c) => errorResponse(c as C, 'INVALID_REQUEST', false, 404));

// ---------- health ----------
app.get('/health', (c) => {
  const k = cfg(c.env);
  const has = (v?: string) => (v ? 'available' : 'unavailable');
  const capabilities = {
    places: has(c.env.MAPBOX_SERVER_TOKEN),
    routes: c.env.MAPBOX_SERVER_TOKEN ? (k.otpUrl ? 'available' : 'degraded') : k.otpUrl ? 'degraded' : 'unavailable',
    transit: k.otpUrl ? 'available' : 'degraded',
    departures: k.otpUrl ? 'available' : 'degraded',
    weather: 'available',
    vision: has(c.env.WANDB_API_KEY),
    ai: has(c.env.WANDB_API_KEY),
  };
  return ok(c, Health, { contractVersion: CONTRACT_VERSION, capabilities }, 'worker');
});

// ---------- places ----------
app.get('/places/search', async (c) => {
  const q = parse(PlaceSearchQuery, readQuery(c));
  const token = requireKey(c.env.MAPBOX_SERVER_TOKEN, 'PROVIDER_TIMEOUT');
  const list = await mapbox.searchPlaces(token, q, cfg(c.env).timeoutMs);
  return ok(c, z.array(PlaceCandidate).max(20), list, 'mapbox');
});

app.post('/places/reverse', async (c) => {
  const req = parse(ReverseRequest, await readBody(c));
  const token = requireKey(c.env.MAPBOX_SERVER_TOKEN, 'PROVIDER_TIMEOUT');
  const list = await mapbox.reversePlace(token, req.coordinates, req.locale, cfg(c.env).timeoutMs);
  return ok(c, z.array(PlaceCandidate).max(20), list, 'mapbox');
});

// ---------- routes ----------
app.post('/routes/compare', async (c) => {
  const req = parse(RouteRequest, await readBody(c));
  const k = cfg(c.env);
  const now = Date.now();
  if (req.timeMode !== 'now' && Date.parse(req.at) < now - 6 * 3600000) throw fail('INVALID_REQUEST', false, 400);
  const modes = [...new Set(req.modes)];
  const routes: RouteEstimate[] = [];
  const errors: { mode: (typeof modes)[number]; code: ErrorCode }[] = [];
  await Promise.all(
    modes.map(async (mode) => {
      try {
        if (mode === 'transit') {
          if (!k.otpUrl) throw fail('CATALOG_UNAVAILABLE', false, 503);
          routes.push(...(await otp.transitRoutes(k.otpUrl, c.env.OTP_AUTH_TOKEN, req, now, k.timezone, k.timeoutMs)));
        } else {
          const token = requireKey(c.env.MAPBOX_SERVER_TOKEN, 'PROVIDER_TIMEOUT');
          routes.push(await mapbox.roadRoute(token, mode, req, now, k.timeoutMs));
        }
      } catch (e) {
        if (!(e instanceof ApiFailure)) throw e;
        if (e.code === 'INVALID_REQUEST') throw e;
        errors.push({ mode, code: e.code });
      }
    }),
  );
  const order = ['transit', 'walk', 'bike', 'car'];
  routes.sort((a, b) => order.indexOf(a.mode) - order.indexOf(b.mode) || a.durationSeconds - b.durationSeconds);
  const source = routes.some((r) => r.source === 'otp') ? (routes.some((r) => r.source === 'mapbox') ? 'otp+mapbox' : 'otp') : 'mapbox';
  return ok(c, RouteComparison, { routes: routes.slice(0, 12), errors: errors.slice(0, 4) }, source, { expires: 300 });
});

app.post('/routes/predict', async (c) => {
  const req = parse(PredictRequest, await readBody(c));
  const token = req.profile === 'car' ? requireKey(c.env.MAPBOX_SERVER_TOKEN, 'PROVIDER_TIMEOUT') : '';
  const p = await mapbox.predict(token, req, Date.now(), cfg(c.env).timeoutMs);
  return ok(c, TravelPrediction, p, 'mapbox', { expires: 900 });
});

// ---------- transit ----------
app.get('/transit/catalog', async (c) => {
  const q = parse(CatalogQuery, readQuery(c));
  if (q.feedId && q.feedId !== RAIL_FEED) throw fail('CATALOG_UNAVAILABLE', false, 404);
  if (q.bbox && (q.bbox[0] >= q.bbox[2] || q.bbox[1] >= q.bbox[3])) throw fail('INVALID_REQUEST', false, 400);
  const cat = railCatalog(q);
  return ok(c, TransitCatalog, cat, 'gtfs-static', { cache: 3600, expires: 3600 });
});

app.get('/transit/departures', async (c) => {
  const q = parse(DeparturesQuery, readQuery(c));
  const k = cfg(c.env);
  const now = Date.now();
  if (isRailStop(q.feedId, q.stopId)) {
    return ok(c, DepartureBoard, railDepartures(q, new Date(now).toISOString()), 'gtfs-static', { expires: 300 });
  }
  if (!k.otpUrl) throw fail('DEPARTURES_UNAVAILABLE', false, 503);
  const afterMinute = Math.floor(Date.parse(q.after) / 60000);
  // shared schedule data, no user data in the key → safe to cache briefly (protects OTP's 60 req/min)
  const board = await cached(`dep:${q.feedId}:${q.stopId}:${q.serviceDate}:${afterMinute}:${q.direction ?? ''}`, 30, () =>
    otp.otpDepartures(k.otpUrl, c.env.OTP_AUTH_TOKEN, q, now, k.timezone, k.timeoutMs).catch((e) => {
      if (e instanceof ApiFailure && e.code === 'CATALOG_UNAVAILABLE') throw fail('DEPARTURES_UNAVAILABLE', e.retryable, 502);
      throw e;
    }),
  );
  return ok(c, DepartureBoard, board, 'otp', { expires: 60 });
});

app.get('/transit/trip', async (c) => {
  const q = parse(TripQuery, readQuery(c));
  const k = cfg(c.env);
  if (!k.otpUrl) throw fail('TRIP_UNAVAILABLE', false, 503);
  const trip = await otp.otpTrip(k.otpUrl, c.env.OTP_AUTH_TOKEN, q, k.timeoutMs).catch((e) => {
    if (e instanceof ApiFailure && e.code === 'CATALOG_UNAVAILABLE') throw fail('TRIP_UNAVAILABLE', e.retryable, 502);
    throw e;
  });
  return ok(c, TripDetail, trip, 'otp', { expires: 3600 });
});

// ---------- weather ----------
app.get('/weather', async (c) => {
  const q = parse(WeatherQuery, readQuery(c));
  const k = cfg(c.env);
  const w = await weatherAt(k.meteoBase, c.env.OPEN_METEO_API_KEY, q, Date.now(), k.timeoutMs);
  return ok(c, WeatherResult, w, 'open-meteo', { expires: 1800 });
});

// ---------- vision import ----------
app.post('/import/interpret', async (c) => {
  const k = cfg(c.env);
  const req = parse(ImportVisionRequest, await readBody(c), 'INVALID_DOCUMENT');
  const apiKey = requireKey(c.env.WANDB_API_KEY, 'VISION_UNAVAILABLE');
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const wait = limitFor(aiIpLimiters, ip, 20).take();
  if (wait !== null) throw fail('RATE_LIMITED', true, 429, { retryAfterSeconds: wait });
  visionBudget ??= new DailyBudget(() => k.visionPerDay);
  if (!visionBudget.take(1)) throw fail('BUDGET_EXHAUSTED', false, 429);
  const result = await interpretPage({ base: k.wandbBase, model: k.wandbModel, apiKey, project: c.env.WANDB_PROJECT, timeoutMs: 28000 }, req);
  return ok(c, ImportVisionResult, result, 'wandb');
});

// ---------- assistant ----------
async function runAi(c: C, req: AiCommandRequest) {
  const k = cfg(c.env);
  const apiKey = requireKey(c.env.WANDB_API_KEY, 'AI_UNAVAILABLE');
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const wait = limitFor(aiIpLimiters, ip, 20).take();
  if (wait !== null) throw fail('RATE_LIMITED', true, 429, { retryAfterSeconds: wait });
  aiBudget ??= new DailyBudget(() => k.aiPerDay);
  if (!aiBudget.take(1)) throw fail('BUDGET_EXHAUSTED', false, 429);
  // "now" comes from the client for wording only; the server clock bounds it (no time-travel planning)
  const clientNow = Date.parse(req.now);
  const now = Math.abs(clientNow - Date.now()) < 36 * 3600000 ? clientNow : Date.now();
  const proposal = await aiCommand({ base: k.wandbBase, model: k.wandbModel, apiKey, project: c.env.WANDB_PROJECT, timeoutMs: 28000 }, req, now, newId);
  return ok(c, PlanProposal, proposal, 'wandb');
}

app.post('/ai/command', async (c) => runAi(c, parse(AiCommandRequest, await readBody(c))));
app.post('/ai/plan', async (c) => runAi(c, planAsCommand(parse(AiPlanRequest, await readBody(c)))));

app.post('/ai/title', async (c) => {
  const k = cfg(c.env);
  const req = parse(AiTitleRequest, await readBody(c));
  const apiKey = requireKey(c.env.WANDB_API_KEY, 'AI_UNAVAILABLE');
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const wait = limitFor(aiIpLimiters, ip, 20).take();
  if (wait !== null) throw fail('RATE_LIMITED', true, 429, { retryAfterSeconds: wait });
  aiBudget ??= new DailyBudget(() => k.aiPerDay);
  if (!aiBudget.take(1)) throw fail('BUDGET_EXHAUSTED', false, 429);
  const title = await aiTitle({ base: k.wandbBase, model: k.wandbModel, apiKey, project: c.env.WANDB_PROJECT, timeoutMs: 15000 }, req);
  return ok(c, AiTitle, title, 'wandb');
});

export { app };

export default { fetch: app.fetch };
