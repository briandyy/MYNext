import { z } from 'zod';
import { Coordinates, Id, Instant, LineString, LocalDate, MultiLineString, Timezone, Title, ShortText } from './primitives';

export const Mode = z.enum(['walk', 'transit', 'car', 'bike']);
export type Mode = z.infer<typeof Mode>;

/** live = official provider prediction; estimated = derived model; scheduled = static GTFS; frequency = headway only. */
export const TimeBasis = z.enum(['live', 'estimated', 'scheduled', 'frequency', 'unavailable']);
export type TimeBasis = z.infer<typeof TimeBasis>;

export const Source = z.enum(['fixture', 'local', 'mapbox', 'otp', 'gtfs-static', 'gtfs-rt', 'estimate', 'weather', 'ai', 'manual']);
export type Source = z.infer<typeof Source>;

export const Place = z.strictObject({
  id: Id,
  label: Title,
  coordinates: Coordinates.optional(),
  source: Source,
  /** user = user-authored; permitted = provider allows storage; temporary = must not persist beyond session */
  storagePolicy: z.enum(['user', 'permitted', 'temporary']),
  confirmed: z.boolean(),
});
export type Place = z.infer<typeof Place>;

export const PlaceCandidate = Place.extend({ secondary: z.string().max(200).optional() });
export type PlaceCandidate = z.infer<typeof PlaceCandidate>;

export const RouteRequest = z.strictObject({
  origin: Coordinates,
  destination: Coordinates,
  timeMode: z.enum(['now', 'departAt', 'arriveBy']),
  at: Instant,
  timezone: Timezone,
  modes: z.array(Mode).min(1).max(4),
  maxWalkMeters: z.number().int().positive().max(20000).optional(),
});
export type RouteRequest = z.infer<typeof RouteRequest>;

export const Leg = z
  .strictObject({
    id: Id,
    mode: z.enum(['walk', 'bus', 'rail', 'car', 'bike', 'wait', 'transfer']),
    startAt: Instant.optional(),
    endAt: Instant.optional(),
    durationSeconds: z.number().int().nonnegative().optional(),
    distanceMeters: z.number().nonnegative().optional(),
    fromLabel: z.string().max(200),
    toLabel: z.string().max(200),
    routeId: z.string().max(80).optional(),
    routeLabel: z.string().max(120).optional(),
    routeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    feedId: z.string().max(80).optional(),
    fromStopId: z.string().max(80).optional(),
    toStopId: z.string().max(80).optional(),
    direction: z.string().max(200).optional(),
    stopCount: z.number().int().nonnegative().optional(),
    geometry: LineString.optional(),
    timeBasis: TimeBasis,
    source: Source,
  })
  .refine((l) => !(l.startAt && l.endAt) || Date.parse(l.endAt) >= Date.parse(l.startAt), 'leg end before start');
export type Leg = z.infer<typeof Leg>;

export const RouteEstimate = z
  .strictObject({
    id: Id,
    mode: Mode,
    departureAt: Instant,
    arrivalAt: Instant,
    durationSeconds: z.number().int().positive(),
    distanceMeters: z.number().nonnegative().optional(),
    walkingMeters: z.number().nonnegative().optional(),
    transfers: z.number().int().nonnegative().optional(),
    legs: z.array(Leg).min(1).max(30),
    geometry: z.union([LineString, MultiLineString]).optional(),
    timezone: Timezone,
    warnings: z.array(z.string().max(60)).max(20),
    source: Source,
    fetchedAt: Instant,
    /** Road estimates from historical traffic must say so. */
    trafficBasis: z.enum(['historical', 'none', 'unknown']).optional(),
  })
  .refine((r) => Date.parse(r.arrivalAt) > Date.parse(r.departureAt), 'arrival must be after departure')
  .refine(
    (r) => Math.abs((Date.parse(r.arrivalAt) - Date.parse(r.departureAt)) / 1000 - r.durationSeconds) <= 60,
    'durationSeconds must match departure/arrival',
  );
export type RouteEstimate = z.infer<typeof RouteEstimate>;

export const ModeError = z.strictObject({ mode: Mode, code: z.string().max(60) });
export const RouteComparison = z.strictObject({
  routes: z.array(RouteEstimate).max(12),
  errors: z.array(ModeError).max(4),
});
export type RouteComparison = z.infer<typeof RouteComparison>;

/** Departure-board entry. Discriminated by basis so frequency/unavailable rows cannot carry a vehicle clock. */
const DepartureBase = z.strictObject({
  id: Id,
  feedId: z.string().max(80),
  stopId: z.string().max(80),
  routeId: z.string().max(80),
  routeLabel: z.string().max(120),
  routeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  direction: z.string().max(200).optional(),
  serviceDate: LocalDate,
  source: Source,
  fetchedAt: Instant,
  stale: z.boolean(),
});
export const StopDeparture = z.discriminatedUnion('basis', [
  DepartureBase.extend({
    basis: z.enum(['live', 'estimated', 'scheduled']),
    tripId: z.string().max(120).optional(),
    arrivalAt: Instant.optional(),
    departureAt: Instant.optional(),
  }).refine((d) => d.arrivalAt || d.departureAt, 'timed departure needs an instant'),
  DepartureBase.extend({
    basis: z.literal('frequency'),
    frequencySeconds: z.strictObject({ min: z.number().int().positive(), max: z.number().int().positive() }),
    serviceWindow: z.strictObject({ startAt: Instant, endAt: Instant }).optional(),
  }),
  DepartureBase.extend({ basis: z.literal('unavailable'), reasonCode: z.string().max(60) }),
]);
export type StopDeparture = z.infer<typeof StopDeparture>;

export const DepartureBoard = z.strictObject({
  stop: z.strictObject({ feedId: z.string(), stopId: z.string(), name: z.string().max(200), directions: z.array(z.string().max(200)).max(10) }),
  serviceDate: LocalDate,
  departures: z.array(StopDeparture).max(50),
  validThrough: LocalDate.optional(),
  attribution: z.string().max(200).optional(),
});
export type DepartureBoard = z.infer<typeof DepartureBoard>;

export const TransitRef = z.strictObject({ feedId: z.string().max(80), id: z.string().max(80) });
export type TransitRef = z.infer<typeof TransitRef>;
export const TransitProvenance = z.strictObject({
  source: z.enum(['otp', 'gtfs-static', 'gtfs-rt', 'fixture']),
  version: z.string().max(80).optional(),
  fetchedAt: Instant,
  validFrom: LocalDate.optional(),
  validThrough: LocalDate.optional(),
  attribution: z.string().max(200).optional(),
  stale: z.boolean(),
});
export const TransitStop = z.strictObject({
  ref: TransitRef,
  name: z.string().max(200),
  coordinates: Coordinates.optional(),
  parentStation: TransitRef.optional(),
  routeRefs: z.array(TransitRef).max(40),
  provenance: TransitProvenance,
});
export type TransitStop = z.infer<typeof TransitStop>;
export const TransitPattern = z.strictObject({
  id: z.string().max(80),
  routeRef: TransitRef,
  label: z.string().max(120),
  code: z.string().max(12).optional(),
  direction: z.string().max(200).optional(),
  orderedStops: z.array(TransitRef).min(2).max(200),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  provenance: TransitProvenance,
});
export type TransitPattern = z.infer<typeof TransitPattern>;
export const TransitTransfer = z.strictObject({
  from: TransitRef,
  to: TransitRef,
  source: z.enum(['explicit', 'verified-station-group']),
  provenance: TransitProvenance,
});
export const TransitCatalog = z
  .strictObject({
    stops: z.array(TransitStop).max(2000),
    patterns: z.array(TransitPattern).max(200),
    transfers: z.array(TransitTransfer).max(500),
    partial: z.boolean(),
    warnings: z.array(z.string().max(60)).max(20),
  })
  .superRefine((c, ctx) => {
    const keys = new Set<string>();
    for (const s of c.stops) {
      const k = `${s.ref.feedId}:${s.ref.id}`;
      if (keys.has(k)) ctx.addIssue({ code: 'custom', message: `duplicate stop ${k}` });
      keys.add(k);
    }
    if (!c.partial) {
      for (const p of c.patterns)
        for (const r of p.orderedStops)
          if (!keys.has(`${r.feedId}:${r.id}`)) ctx.addIssue({ code: 'custom', message: `unresolved stop ${r.id} in ${p.id}` });
    }
    for (const t of c.transfers)
      for (const r of [t.from, t.to])
        if (!keys.has(`${r.feedId}:${r.id}`)) ctx.addIssue({ code: 'custom', message: `unverified transfer edge ${r.id}` });
  });
export type TransitCatalog = z.infer<typeof TransitCatalog>;

export const TripStopTime = z.strictObject({
  stop: TransitRef,
  sequence: z.number().int().nonnegative(),
  name: z.string().max(200),
  arrivalAt: Instant.optional(),
  departureAt: Instant.optional(),
  basis: TimeBasis,
});
export const TripDetail = z.strictObject({
  tripId: z.string().max(120),
  routeLabel: z.string().max(120),
  direction: z.string().max(200).optional(),
  serviceDate: LocalDate,
  basis: TimeBasis,
  stops: z.array(TripStopTime).max(200),
  frequencySeconds: z.strictObject({ min: z.number().int().positive(), max: z.number().int().positive() }).optional(),
});
export type TripDetail = z.infer<typeof TripDetail>;

export const VehiclePosition = z.strictObject({
  id: z.string().max(80),
  routeId: z.string().max(80).optional(),
  coordinates: Coordinates,
  bearing: z.number().min(0).max(360).optional(),
  timestamp: Instant,
  source: z.literal('gtfs-rt').or(z.literal('fixture')),
  stale: z.boolean(),
});

export const WeatherResult = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('ok'),
    at: Instant,
    temperatureC: z.number(),
    precipitationProbability: z.number().min(0).max(100).optional(),
    conditionCode: z.enum(['clear', 'cloudy', 'rain', 'storm', 'fog', 'unknown']),
    source: Source,
    fetchedAt: Instant,
  }),
  z.strictObject({ status: z.literal('outsideHorizon'), horizonEndsAt: Instant, source: Source }),
]);
export type WeatherResult = z.infer<typeof WeatherResult>;

export const TravelPrediction = z.strictObject({
  profile: z.enum(['car', 'walk', 'bike']),
  samples: z
    .array(z.strictObject({ at: Instant, durationSeconds: z.number().int().positive().nullable() }))
    .min(1)
    .max(6),
  basis: z.enum(['historical', 'none']),
  source: Source,
});
export type TravelPrediction = z.infer<typeof TravelPrediction>;

/** Journey: provider route OR user-entered manual travel. Manual journeys never use live basis or provider geometry. */
const JourneyBase = z.strictObject({
  id: Id,
  eventId: Id.optional(),
  targetArrivalAt: Instant.optional(),
  arrivalBufferMinutes: z.number().int().min(0).max(180),
  state: z.enum(['planned', 'active', 'complete', 'cancelled', 'missed']),
  currentLegId: Id.optional(),
});
export const ProviderJourney = JourneyBase.extend({
  sourceKind: z.literal('provider'),
  origin: Place,
  destination: Place,
  route: RouteEstimate,
});
export const ManualJourney = JourneyBase.extend({
  sourceKind: z.literal('manual'),
  title: Title,
  origin: Place.optional(),
  destination: Place.optional(),
  modeLabel: z.enum(['walk', 'car', 'bike', 'transit', 'shuttle', 'other']).optional(),
  departureAt: Instant,
  arrivalAt: Instant,
  durationSeconds: z.number().int().positive(),
  note: ShortText.optional(),
});
export const Journey = z
  .discriminatedUnion('sourceKind', [ProviderJourney, ManualJourney])
  .refine(
    (j) =>
      j.sourceKind !== 'manual' ||
      (Date.parse(j.arrivalAt) > Date.parse(j.departureAt) &&
        Math.abs((Date.parse(j.arrivalAt) - Date.parse(j.departureAt)) / 1000 - j.durationSeconds) <= 60),
    'manual journey duration must agree with departure/arrival',
  );
export type Journey = z.infer<typeof Journey>;
