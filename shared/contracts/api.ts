import { z } from 'zod';
import { CONTRACT_VERSION, Coordinates, Id, Instant, LocalDate, Params, Timezone } from './primitives';
import { Event, Series, Strategy, Task } from './workspace';
import { PlanProposal } from './actions';
import { ReviewedDocumentContext } from './import';
import { Mode } from './mobility';

export const ERROR_CODES = [
  'INVALID_REQUEST',
  'NO_ROUTE',
  'UNSUPPORTED_COVERAGE',
  'NO_SERVICE',
  'STALE_DATA',
  'PROVIDER_TIMEOUT',
  'RATE_LIMITED',
  'AI_UNAVAILABLE',
  'SCHEMA_INVALID',
  'REVISION_CONFLICT',
  'BUDGET_EXHAUSTED',
  'VISION_UNAVAILABLE',
  'IMPORT_AMBIGUOUS',
  'CATALOG_UNAVAILABLE',
  'DEPARTURES_UNAVAILABLE',
  'INVALID_DOCUMENT',
  'UNSUPPORTED_FILE_TYPE',
  'IMPORT_INCOMPLETE',
  'AMBIGUOUS_MATCH',
  'DUPLICATE_CANDIDATE',
  'INVALID_EVIDENCE',
  // client-side only
  'NETWORK_ERROR',
  'ABORTED',
  'TRIP_UNAVAILABLE',
] as const;
export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const Meta = z.strictObject({
  requestId: z.string().max(80),
  contractVersion: z.literal(CONTRACT_VERSION),
  source: z.string().max(40),
  fetchedAt: Instant,
  expiresAt: Instant.optional(),
});
export type Meta = z.infer<typeof Meta>;

export const ApiError = z.strictObject({ code: ErrorCode, retryable: z.boolean(), params: Params.optional() });
export type ApiError = z.infer<typeof ApiError>;

export const envelope = <T extends z.ZodType>(data: T) =>
  z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), data, meta: Meta }),
    z.strictObject({ ok: z.literal(false), error: ApiError, meta: Meta }),
  ]);
export type ApiResponse<T> = { ok: true; data: T; meta: Meta } | { ok: false; error: ApiError; meta: Meta };

export const Health = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  capabilities: z.record(z.string().max(40), z.enum(['available', 'degraded', 'unavailable', 'fixture'])),
});
export type Health = z.infer<typeof Health>;

export const PlaceSearchQuery = z.strictObject({
  q: z.string().trim().min(1).max(120),
  country: z.string().length(2).optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  locale: z.string().max(20).optional(),
  session: z.string().max(80).optional(),
});
export const ReverseRequest = z.strictObject({ coordinates: Coordinates, locale: z.string().max(20).optional() });

export const PredictRequest = z.strictObject({
  origin: Coordinates,
  destination: Coordinates,
  timestamps: z.array(Instant).min(1).max(6),
  profile: z.enum(['car', 'walk', 'bike']),
  timezone: Timezone,
});

export const CatalogQuery = z.strictObject({
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  feedId: z.string().max(80).optional(),
  lineId: z.string().max(80).optional(),
  stopId: z.string().max(80).optional(),
  serviceDate: LocalDate,
  view: z.enum(['street', 'network']).optional(),
});
export const DeparturesQuery = z.strictObject({
  feedId: z.string().max(80),
  stopId: z.string().max(80),
  serviceDate: LocalDate,
  after: Instant,
  routeId: z.string().max(80).optional(),
  direction: z.string().max(200).optional(),
});
export const TripQuery = z.strictObject({ feedId: z.string().max(80), tripId: z.string().max(120), serviceDate: LocalDate });
export const WeatherQuery = z.strictObject({ coordinates: Coordinates, at: Instant, timezone: Timezone });

/** Minimized snapshot sent to the AI endpoints. No notes, no precise coordinates. */
export const WorkspaceSnapshot = z.strictObject({
  revision: z.number().int().nonnegative(),
  events: z.array(Event).max(400),
  series: z.array(Series).max(100),
  tasks: z.array(Task).max(300),
  allowedIds: z.array(Id).max(1000),
});
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshot>;

export const ConversationTurn = z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().max(2000) });

export const AiCommandRequest = z.strictObject({
  revision: z.number().int().nonnegative(),
  context: WorkspaceSnapshot,
  command: z.string().max(2000),
  now: Instant,
  locale: z.string().max(20),
  timezone: Timezone,
  strategy: Strategy.optional(),
  documentContext: ReviewedDocumentContext.optional(),
  conversation: z.array(ConversationTurn).max(12).optional(),
});
export type AiCommandRequest = z.infer<typeof AiCommandRequest>;

export const AiPlanRequest = z.strictObject({
  revision: z.number().int().nonnegative(),
  context: WorkspaceSnapshot,
  goal: z.string().max(2000),
  strategy: Strategy,
  now: Instant,
  locale: z.string().max(20),
  timezone: Timezone,
});
export type AiPlanRequest = z.infer<typeof AiPlanRequest>;

/**
 * Short title for a saved assistant conversation, generated once from the first message (chat history is
 * local-only; the server keeps nothing). The text is the user's own first message, bounded.
 */
export const AiTitleRequest = z.strictObject({
  text: z.string().trim().min(1).max(500),
  locale: z.string().max(20),
});
export type AiTitleRequest = z.infer<typeof AiTitleRequest>;
export const AiTitle = z.strictObject({ title: z.string().trim().min(1).max(60) });
export type AiTitle = z.infer<typeof AiTitle>;

export { PlanProposal, Mode };
