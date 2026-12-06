import { z } from 'zod';
import {
  CONTRACT_VERSION,
  DepartureBoard,
  envelope,
  Health,
  ImportVisionRequest,
  ImportVisionResult,
  PlaceCandidate,
  PlanProposal,
  RouteComparison,
  RouteRequest,
  TransitCatalog,
  TravelPrediction,
  TripDetail,
  WeatherResult,
  type ApiResponse,
  type ErrorCode,
  AiCommandRequest,
  AiPlanRequest,
  AiTitle,
  AiTitleRequest,
  validateCandidateRefs,
} from '@shared/contracts';
import { localDateOf } from '@shared/domain';
import type { ApiClient } from './api';
import { searchFixturePlaces, FIXTURE_PLACES } from './fixtures/places';
import { fixtureCompare, haversine } from './fixtures/routes';
import { BUS_STOP, STALE_STOP, fixtureCatalog, fixtureDepartures, fixtureTrip } from './fixtures/transit';
import { fixtureInterpret } from './fixtures/vision';
import { fixtureCommand } from './fixtures/assistant';

/**
 * Deterministic fixture adapter (Session A). Every payload is validated against the same schemas as HttpApi,
 * carries meta.source = "fixture", and is rendered as "Demo data" by the UI.
 * Special inputs for exercising failure states:
 *   place search "timeout" → PROVIDER_TIMEOUT · "busy" → RATE_LIMITED
 *   assistant command containing "#malformed" → SCHEMA_INVALID · "#offline" → AI_UNAVAILABLE
 */
export class FixtureApi implements ApiClient {
  readonly mode = 'fixture' as const;
  /** Fixture clock; tests may override. Default: real time. */
  now: () => string = () => new Date().toISOString();
  latencyMs = 250;

  private meta() {
    return { requestId: `fx-${Math.random().toString(36).slice(2, 10)}`, contractVersion: CONTRACT_VERSION, source: 'fixture', fetchedAt: this.now() };
  }
  private async wait(signal?: AbortSignal, ms = this.latencyMs) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      });
    });
  }
  private async ok<T extends z.ZodType>(schema: T, data: unknown, signal?: AbortSignal, ms?: number): Promise<ApiResponse<z.infer<T>>> {
    try {
      await this.wait(signal, ms);
    } catch {
      return this.err('ABORTED', false);
    }
    const parsed = envelope(schema).safeParse({ ok: true, data, meta: this.meta() });
    if (!parsed.success) {
      if (import.meta.env.DEV) console.error('[fixture] schema violation', parsed.error.issues.slice(0, 3));
      return this.err('SCHEMA_INVALID', false);
    }
    return parsed.data as ApiResponse<z.infer<T>>;
  }
  private err<T>(code: ErrorCode, retryable: boolean, params?: Record<string, string | number>): ApiResponse<T> {
    return { ok: false, error: { code, retryable, ...(params ? { params } : {}) }, meta: this.meta() };
  }

  async health(signal?: AbortSignal) {
    const capabilities = Object.fromEntries(['places', 'routes', 'transit', 'departures', 'weather', 'vision', 'ai'].map((k) => [k, 'fixture' as const]));
    return this.ok(Health, { contractVersion: CONTRACT_VERSION, capabilities }, signal, 0);
  }

  async searchPlaces(q: { q: string }, signal?: AbortSignal) {
    const text = q.q.trim().toLowerCase();
    if (text === 'timeout') {
      await this.wait(signal, 600).catch(() => undefined);
      return this.err<PlaceCandidate[]>('PROVIDER_TIMEOUT', true);
    }
    if (text === 'busy') return this.err<PlaceCandidate[]>('RATE_LIMITED', true, { retryAfterSeconds: 20 });
    return this.ok(z.array(PlaceCandidate), searchFixturePlaces(q.q), signal, 150);
  }

  async reversePlace(req: { coordinates: { lat: number; lon: number } }, signal?: AbortSignal) {
    const near = [...FIXTURE_PLACES].sort((a, b) => haversine(a.coordinates!, req.coordinates) - haversine(b.coordinates!, req.coordinates))[0]!;
    const pinned: PlaceCandidate = {
      id: `fx_pin_${req.coordinates.lat.toFixed(4)}_${req.coordinates.lon.toFixed(4)}`.replace(/[^A-Za-z0-9_.:-]/g, ''),
      label: `${req.coordinates.lat.toFixed(4)}, ${req.coordinates.lon.toFixed(4)}`,
      secondary: `Near ${near.label}`,
      coordinates: req.coordinates,
      source: 'fixture',
      storagePolicy: 'user',
      confirmed: false,
    };
    return this.ok(z.array(PlaceCandidate), [pinned], signal, 120);
  }

  async compareRoutes(req: RouteRequest, signal?: AbortSignal) {
    const v = RouteRequest.safeParse(req);
    if (!v.success) return this.err<z.infer<typeof RouteComparison>>('INVALID_REQUEST', false);
    return this.ok(RouteComparison, fixtureCompare(v.data, this.now()), signal, 500);
  }

  async predictTravel(req: { origin: { lat: number; lon: number }; destination: { lat: number; lon: number }; timestamps: string[]; profile: 'car' | 'walk' | 'bike' }, signal?: AbortSignal) {
    const base = haversine(req.origin, req.destination) * 1.45;
    const samples = req.timestamps.slice(0, 6).map((at) => {
      const h = new Date(at).getUTCHours() + 8; // MYT demo curve
      const peak = (h % 24 >= 7 && h % 24 <= 9) || (h % 24 >= 17 && h % 24 <= 19) ? 1.6 : 1;
      return { at, durationSeconds: req.profile === 'car' ? Math.round((base / 9) * peak + 240) : null };
    });
    return this.ok(TravelPrediction, { profile: req.profile, samples, basis: req.profile === 'car' ? 'historical' : 'none', source: 'fixture' }, signal, 300);
  }

  async transitCatalog(_q: unknown, signal?: AbortSignal) {
    return this.ok(TransitCatalog, fixtureCatalog(this.now()), signal, 200);
  }

  async departures(q: { stopId: string; serviceDate: string; direction?: string }, signal?: AbortSignal) {
    const board = fixtureDepartures(q.stopId, q.serviceDate, this.now(), q.direction);
    if (!board) {
      await this.wait(signal, 150).catch(() => undefined);
      return this.err<z.infer<typeof DepartureBoard>>('DEPARTURES_UNAVAILABLE', false);
    }
    return this.ok(DepartureBoard, board, signal, 250);
  }

  async trip(q: { tripId: string; serviceDate: string }, signal?: AbortSignal) {
    const trip = fixtureTrip(q.tripId, q.serviceDate, this.now());
    if (!trip) return this.err<z.infer<typeof TripDetail>>('TRIP_UNAVAILABLE', false);
    return this.ok(TripDetail, trip, signal, 200);
  }

  async weather(q: { coordinates: { lat: number; lon: number }; at: string }, signal?: AbortSignal) {
    const horizonEnds = Date.parse(this.now()) + 16 * 86400000;
    if (Date.parse(q.at) > horizonEnds) return this.ok(WeatherResult, { status: 'outsideHorizon', horizonEndsAt: new Date(horizonEnds).toISOString(), source: 'fixture' }, signal, 100);
    const h = (new Date(q.at).getUTCHours() + 8) % 24;
    const rainy = h >= 14 && h <= 18;
    return this.ok(
      WeatherResult,
      { status: 'ok', at: q.at, temperatureC: rainy ? 27 : h < 9 ? 25 : 31, precipitationProbability: rainy ? 70 : 15, conditionCode: rainy ? 'rain' : 'cloudy', source: 'fixture', fetchedAt: this.now() },
      signal,
      120,
    );
  }

  async interpretImport(req: z.infer<typeof ImportVisionRequest>, signal?: AbortSignal): Promise<ApiResponse<z.infer<typeof ImportVisionResult>>> {
    const v = ImportVisionRequest.safeParse(req);
    if (!v.success) return this.err<z.infer<typeof ImportVisionResult>>('INVALID_DOCUMENT', false);
    const page = v.data.pages[0]!;
    const r = fixtureInterpret(v.data.documentId, page.pageNumber, this.now(), v.data.timezone);
    try {
      await this.wait(signal, 900);
    } catch {
      return this.err('ABORTED', false);
    }
    if (r === 'RETRYABLE_FAILURE') return this.err('PROVIDER_TIMEOUT', true, { page: page.pageNumber });
    if (r === 'MALFORMED') {
      // what a broken model output looks like: fails the strict schema → adapter must reject
      const bad = envelope(ImportVisionResult).safeParse({ ok: true, data: { documentId: v.data.documentId, processedPageNumbers: [page.pageNumber], candidates: [{ title: 42 }], warnings: [] }, meta: this.meta() });
      return bad.success ? (bad.data as unknown as ApiResponse<z.infer<typeof ImportVisionResult>>) : this.err<z.infer<typeof ImportVisionResult>>('SCHEMA_INVALID', true);
    }
    if (validateCandidateRefs(r).length) return this.err('INVALID_EVIDENCE', false);
    return this.ok(ImportVisionResult, r, signal, 0);
  }

  async aiCommand(req: z.infer<typeof AiCommandRequest>, signal?: AbortSignal) {
    const v = AiCommandRequest.safeParse(req);
    if (!v.success) return this.err<z.infer<typeof PlanProposal>>('INVALID_REQUEST', false);
    if (/#offline/.test(v.data.command)) {
      await this.wait(signal, 300).catch(() => undefined);
      return this.err<z.infer<typeof PlanProposal>>('AI_UNAVAILABLE', true);
    }
    if (/#malformed/.test(v.data.command)) {
      await this.wait(signal, 300).catch(() => undefined);
      return this.err<z.infer<typeof PlanProposal>>('SCHEMA_INVALID', true);
    }
    return this.ok(PlanProposal, fixtureCommand(v.data), signal, 700);
  }

  async aiPlan(req: z.infer<typeof AiPlanRequest>, signal?: AbortSignal) {
    const v = AiPlanRequest.safeParse(req);
    if (!v.success) return this.err<z.infer<typeof PlanProposal>>('INVALID_REQUEST', false);
    return this.aiCommand({ revision: v.data.revision, context: v.data.context, command: `plan ${v.data.goal}`, now: v.data.now, locale: v.data.locale, timezone: v.data.timezone, strategy: v.data.strategy }, signal);
  }

  /** Demo mode never calls a model: the title is just the first words of the message. */
  async aiTitle(req: z.infer<typeof AiTitleRequest>, signal?: AbortSignal) {
    const v = AiTitleRequest.safeParse(req);
    if (!v.success) return this.err<z.infer<typeof AiTitle>>('INVALID_REQUEST', false);
    const words = v.data.text.replace(/\s+/g, ' ').trim();
    const title = words.length > 40 ? `${words.slice(0, 39).trimEnd()}…` : words;
    return this.ok(AiTitle, { title }, signal, 0);
  }
}

export { BUS_STOP, STALE_STOP, localDateOf };
