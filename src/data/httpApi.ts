import { z } from 'zod';
import {
  CONTRACT_VERSION,
  DepartureBoard,
  envelope,
  ErrorCode,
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
  AiCommandRequest,
  AiPlanRequest,
  AiTitle,
  AiTitleRequest,
  type ApiResponse,
} from '@shared/contracts';
import type { ApiClient } from './api';

const TIMEOUT_MS = 30000;

function clientError<T>(code: z.infer<typeof ErrorCode>, retryable: boolean, params?: Record<string, string | number>): ApiResponse<T> {
  return {
    ok: false,
    error: { code, retryable, ...(params ? { params } : {}) },
    meta: { requestId: `client-${Date.now()}`, contractVersion: CONTRACT_VERSION, source: 'client', fetchedAt: new Date().toISOString() },
  };
}

/**
 * Same-origin HTTP adapter for the Hono Worker (Session B/C). Validates the request before sending and the
 * envelope + payload after receiving. Never substitutes fixture data on failure.
 */
export class HttpApi implements ApiClient {
  readonly mode = 'http' as const;
  constructor(private base: string) {}

  private async call<T extends z.ZodType>(
    method: 'GET' | 'POST',
    path: string,
    schema: T,
    payload?: unknown,
    signal?: AbortSignal,
  ): Promise<ApiResponse<z.infer<T>>> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort('timeout'), TIMEOUT_MS);
    const onAbort = () => ctrl.abort('aborted');
    signal?.addEventListener('abort', onAbort);
    try {
      let url = `${this.base}${path}`;
      const init: RequestInit = { method, signal: ctrl.signal, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
      if (method === 'GET' && payload) {
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
          if (v === undefined) continue;
          q.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
        }
        url += `?${q}`;
      } else if (payload !== undefined) {
        init.body = JSON.stringify(payload);
        (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
      }
      const res = await fetch(url, init);
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('application/json')) return clientError('SCHEMA_INVALID', false, { status: res.status }); // e.g. SPA HTML fallthrough
      const json: unknown = await res.json();
      const parsed = envelope(schema).safeParse(json);
      if (!parsed.success) return clientError('SCHEMA_INVALID', false);
      return parsed.data as ApiResponse<z.infer<T>>;
    } catch (e) {
      if (ctrl.signal.aborted) return clientError(ctrl.signal.reason === 'timeout' ? 'PROVIDER_TIMEOUT' : 'ABORTED', ctrl.signal.reason === 'timeout');
      return clientError('NETWORK_ERROR', true, { message: String((e as Error).message).slice(0, 100) });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  health(signal?: AbortSignal) {
    return this.call('GET', '/health', Health, undefined, signal);
  }
  searchPlaces(q: Parameters<ApiClient['searchPlaces']>[0], signal?: AbortSignal) {
    return this.call('GET', '/places/search', z.array(PlaceCandidate).max(20), q, signal);
  }
  reversePlace(req: Parameters<ApiClient['reversePlace']>[0], signal?: AbortSignal) {
    return this.call('POST', '/places/reverse', z.array(PlaceCandidate).max(20), req, signal);
  }
  compareRoutes(req: z.infer<typeof RouteRequest>, signal?: AbortSignal) {
    const v = RouteRequest.safeParse(req);
    if (!v.success) return Promise.resolve(clientError<z.infer<typeof RouteComparison>>('INVALID_REQUEST', false));
    return this.call('POST', '/routes/compare', RouteComparison, v.data, signal);
  }
  predictTravel(req: Parameters<ApiClient['predictTravel']>[0], signal?: AbortSignal) {
    return this.call('POST', '/routes/predict', TravelPrediction, req, signal);
  }
  transitCatalog(q: Parameters<ApiClient['transitCatalog']>[0], signal?: AbortSignal) {
    return this.call('GET', '/transit/catalog', TransitCatalog, q, signal);
  }
  departures(q: Parameters<ApiClient['departures']>[0], signal?: AbortSignal) {
    return this.call('GET', '/transit/departures', DepartureBoard, q, signal);
  }
  trip(q: Parameters<ApiClient['trip']>[0], signal?: AbortSignal) {
    return this.call('GET', '/transit/trip', TripDetail, q, signal);
  }
  weather(q: Parameters<ApiClient['weather']>[0], signal?: AbortSignal) {
    return this.call('GET', '/weather', WeatherResult, q, signal);
  }
  interpretImport(req: z.infer<typeof ImportVisionRequest>, signal?: AbortSignal) {
    const v = ImportVisionRequest.safeParse(req);
    if (!v.success) return Promise.resolve(clientError<z.infer<typeof ImportVisionResult>>('INVALID_DOCUMENT', false));
    return this.call('POST', '/import/interpret', ImportVisionResult, v.data, signal);
  }
  aiCommand(req: z.infer<typeof AiCommandRequest>, signal?: AbortSignal) {
    const v = AiCommandRequest.safeParse(req);
    if (!v.success) return Promise.resolve(clientError<z.infer<typeof PlanProposal>>('INVALID_REQUEST', false));
    return this.call('POST', '/ai/command', PlanProposal, v.data, signal);
  }
  aiPlan(req: z.infer<typeof AiPlanRequest>, signal?: AbortSignal) {
    const v = AiPlanRequest.safeParse(req);
    if (!v.success) return Promise.resolve(clientError<z.infer<typeof PlanProposal>>('INVALID_REQUEST', false));
    return this.call('POST', '/ai/plan', PlanProposal, v.data, signal);
  }
  aiTitle(req: z.infer<typeof AiTitleRequest>, signal?: AbortSignal) {
    const v = AiTitleRequest.safeParse(req);
    if (!v.success) return Promise.resolve(clientError<z.infer<typeof AiTitle>>('INVALID_REQUEST', false));
    return this.call('POST', '/ai/title', AiTitle, v.data, signal);
  }
}
