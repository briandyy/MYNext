import { z } from 'zod';

/** Contract version for the /api/v1 envelope and all payloads in this folder. */
export const CONTRACT_VERSION = 'v1' as const;
/** Bump on any schema change; recorded in docs/API_CONTRACT.md. */
export const SCHEMA_REVISION = '2026-12-05.a1' as const;

const isRealInstant = (s: string) => !Number.isNaN(Date.parse(s));

/** ISO 8601 instant with explicit offset or Z. Canonical storage is UTC (`...Z`). */
export const Instant = z.iso.datetime({ offset: true }).refine(isRealInstant, 'invalid instant');
export type Instant = z.infer<typeof Instant>;

/** Calendar date without time zone (all-day, due dates). */
export const LocalDate = z.iso.date();
export type LocalDate = z.infer<typeof LocalDate>;

/** 24h wall clock used internally only (UI always renders AM/PM). */
export const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:mm');
export type LocalTime = z.infer<typeof LocalTime>;

export const Id = z.string().min(1).max(80).regex(/^[A-Za-z0-9_.:-]+$/);
export type Id = z.infer<typeof Id>;

export const Timezone = z.string().min(1).max(64).refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'unknown IANA time zone');

/** lat/lon object form. GeoJSON uses [lon, lat] arrays — see LineString. */
export const Coordinates = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
export type Coordinates = z.infer<typeof Coordinates>;

const Position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export const LineString = z.strictObject({
  type: z.literal('LineString'),
  coordinates: z.array(Position).min(2).max(5000),
});
export type LineString = z.infer<typeof LineString>;
export const MultiLineString = z.strictObject({
  type: z.literal('MultiLineString'),
  coordinates: z.array(z.array(Position).min(2).max(5000)).min(1).max(50),
});

export const Title = z.string().trim().min(1).max(200);
export const ShortText = z.string().max(500);
export const Params = z.record(z.string().max(60), z.union([z.string().max(300), z.number()]));
export const Warning = z.strictObject({ code: z.string().max(60), params: Params.optional() });
export type Warning = z.infer<typeof Warning>;
