import type { z } from 'zod';
import type {
  AiCommandRequest,
  AiPlanRequest,
  AiTitle,
  AiTitleRequest,
  ApiResponse,
  CatalogQuery,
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
} from '@shared/contracts';

/**
 * The only way UI code talks to external data. FixtureApi (Session A) and HttpApi (Session C, same-origin /api/v1)
 * implement the same typed methods and both validate responses against the shared Zod schemas.
 */
export interface ApiClient {
  readonly mode: 'fixture' | 'http';
  health(signal?: AbortSignal): Promise<ApiResponse<Health>>;
  searchPlaces(q: z.input<typeof PlaceSearchQuery>, signal?: AbortSignal): Promise<ApiResponse<PlaceCandidate[]>>;
  reversePlace(req: z.input<typeof ReverseRequest>, signal?: AbortSignal): Promise<ApiResponse<PlaceCandidate[]>>;
  compareRoutes(req: RouteRequest, signal?: AbortSignal): Promise<ApiResponse<RouteComparison>>;
  predictTravel(req: z.input<typeof PredictRequest>, signal?: AbortSignal): Promise<ApiResponse<TravelPrediction>>;
  transitCatalog(q: z.input<typeof CatalogQuery>, signal?: AbortSignal): Promise<ApiResponse<TransitCatalog>>;
  departures(q: z.input<typeof DeparturesQuery>, signal?: AbortSignal): Promise<ApiResponse<DepartureBoard>>;
  trip(q: z.input<typeof TripQuery>, signal?: AbortSignal): Promise<ApiResponse<TripDetail>>;
  weather(q: z.input<typeof WeatherQuery>, signal?: AbortSignal): Promise<ApiResponse<WeatherResult>>;
  interpretImport(req: ImportVisionRequest, signal?: AbortSignal): Promise<ApiResponse<ImportVisionResult>>;
  aiCommand(req: AiCommandRequest, signal?: AbortSignal): Promise<ApiResponse<PlanProposal>>;
  aiPlan(req: AiPlanRequest, signal?: AbortSignal): Promise<ApiResponse<PlanProposal>>;
  /** Short topic title for a locally saved conversation (sent once, from the first message). */
  aiTitle(req: AiTitleRequest, signal?: AbortSignal): Promise<ApiResponse<AiTitle>>;
}

let client: ApiClient | null = null;

export async function getApi(): Promise<ApiClient> {
  if (client) return client;
  const mode = (import.meta.env.VITE_API_MODE as string | undefined) ?? 'fixture';
  let c: ApiClient;
  if (mode === 'http') {
    const { HttpApi } = await import('./httpApi');
    c = new HttpApi('/api/v1');
  } else {
    const { FixtureApi } = await import('./fixtureApi');
    c = new FixtureApi();
  }
  client = c;
  return c;
}

/** Synchronous access after bootstrap (main.tsx awaits getApi once). */
export function api(): ApiClient {
  if (!client) throw new Error('ApiClient not initialised');
  return client;
}

/** Test hook. */
export function setApi(c: ApiClient) {
  client = c;
}
