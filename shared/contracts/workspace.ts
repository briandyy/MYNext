import { z } from 'zod';
import { Id, Instant, LocalDate, LocalTime, ShortText, Timezone, Title } from './primitives';
import { Journey, Mode, Place } from './mobility';

export const EventKind = z.enum(['event', 'taskBlock', 'travel', 'unavailable']);
export const EventStatus = z.enum(['planned', 'completed', 'missed', 'cancelled']);
export const EntityOrigin = z.enum(['user', 'import', 'assistant', 'manual', 'sample', 'scheduler']);

export const AllDay = z
  .strictObject({ startDate: LocalDate, endDateExclusive: LocalDate })
  .refine((a) => a.endDateExclusive > a.startDate, 'all-day end must be after start');

const EventShape = z.strictObject({
  id: Id,
  title: Title,
  kind: EventKind,
  startAt: Instant.optional(),
  endAt: Instant.optional(),
  allDay: AllDay.optional(),
  timezone: Timezone,
  /** true = "Keep this time" (fixed appointment). false = "Can move". */
  fixed: z.boolean(),
  status: EventStatus,
  placeId: Id.optional(),
  taskId: Id.optional(),
  journeyId: Id.optional(),
  seriesId: Id.optional(),
  occurrenceKey: z.string().max(40).optional(),
  categoryId: z.string().max(40).optional(),
  notes: ShortText.optional(),
  origin: EntityOrigin.optional(),
});

/** Exactly one of timed (startAt+endAt) or allDay; end > start. */
export const eventInvariant = (e: z.infer<typeof EventShape>) => {
  const timed = e.startAt !== undefined && e.endAt !== undefined;
  const partial = (e.startAt === undefined) !== (e.endAt === undefined);
  if (partial) return false;
  if (timed && e.allDay) return false;
  if (!timed && !e.allDay) return false;
  if (timed && Date.parse(e.endAt!) <= Date.parse(e.startAt!)) return false;
  return true;
};
export const Event = EventShape.refine(eventInvariant, 'event needs exactly one valid timed or all-day range (end after start)');
export type Event = z.infer<typeof Event>;
export const EventPatch = EventShape.omit({ id: true, seriesId: true, occurrenceKey: true }).partial();
export type EventPatch = z.infer<typeof EventPatch>;

/** RFC 5545 RRULE body without DTSTART (DTSTART = template.startAt in series timezone). */
export const RRuleText = z
  .string()
  .max(300)
  .regex(/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+\-T:]+)*$/, 'unsupported RRULE');

export const Series = z.strictObject({
  id: Id,
  template: Event,
  rrule: RRuleText,
  timezone: Timezone,
  /** occurrence keys (local "YYYY-MM-DDTHH:mm" in series tz) removed from the series */
  exclusions: z.array(z.string().max(40)).max(2000),
  overrides: z.record(z.string().max(40), EventPatch),
});
export type Series = z.infer<typeof Series>;

export const RubricItem = z.strictObject({
  criterion: z.string().min(1).max(120),
  weight: z.number().min(0).max(100),
  estimatedMinutes: z.number().int().positive().optional(),
});

export const Task = z
  .strictObject({
    id: Id,
    title: Title,
    dueAt: Instant.optional(),
    dueDate: LocalDate.optional(),
    estimateMinutes: z.number().int().positive().max(100000).optional(),
    completedMinutes: z.number().int().nonnegative(),
    importance: z.enum(['low', 'normal', 'high']),
    status: z.enum(['open', 'completed', 'cancelled']),
    minChunkMinutes: z.number().int().positive().max(480).optional(),
    dependencies: z.array(Id).max(20).optional(),
    rubric: z.array(RubricItem).max(20).optional(),
    notes: ShortText.optional(),
    origin: EntityOrigin.optional(),
  })
  .refine((t) => t.estimateMinutes === undefined || t.completedMinutes <= t.estimateMinutes, 'completed effort exceeds estimate');
export type Task = z.infer<typeof Task>;

export const WeeklyInterval = z.strictObject({
  weekday: z.number().int().min(1).max(7),
  start: LocalTime,
  end: LocalTime,
});
export const Availability = z.strictObject({
  /** planning day window used by the scheduler */
  dayStart: LocalTime,
  dayEnd: LocalTime,
  /** windows when the user does NOT want flexible work */
  protected: z.array(WeeklyInterval).max(50),
  dateExceptions: z.array(z.strictObject({ date: LocalDate, start: LocalTime, end: LocalTime })).max(200),
  restMinutesBetween: z.number().int().min(0).max(120),
});
export type Availability = z.infer<typeof Availability>;

export const Strategy = z.enum(['balanced', 'importance', 'urgency', 'efficiency', 'recovery']);
export type Strategy = z.infer<typeof Strategy>;

export const Preferences = z.strictObject({
  locale: z.string().min(2).max(20),
  appearance: z.enum(['light', 'dark', 'system']),
  timezone: Timezone,
  allowedModes: z.array(Mode).min(1).max(4),
  arrivalBufferMinutes: z.number().int().min(0).max(120),
  maxWalkMeters: z.number().int().positive().max(20000).optional(),
  availability: Availability,
  strategy: Strategy,
  autoApply: z.boolean(),
});
export type Preferences = z.infer<typeof Preferences>;

export const ChangeSet = z.strictObject({
  id: Id,
  proposalId: Id.optional(),
  fromRevision: z.number().int().nonnegative(),
  toRevision: z.number().int().positive(),
  appliedAt: Instant,
  inverse: z.array(z.any()).max(1), // RESTORE action (see actions.ts); typed via WorkspaceAction at use sites
  summaryCodes: z.array(z.string().max(60)).max(50),
  undone: z.boolean().optional(),
});
export type ChangeSet = z.infer<typeof ChangeSet>;

export const WORKSPACE_SCHEMA_VERSION = 1;
export const Workspace = z.strictObject({
  schemaVersion: z.literal(WORKSPACE_SCHEMA_VERSION),
  revision: z.number().int().nonnegative(),
  events: z.array(Event).max(20000),
  series: z.array(Series).max(2000),
  tasks: z.array(Task).max(5000),
  places: z.array(Place).max(2000),
  journeys: z.array(Journey).max(5000),
  preferences: Preferences,
  history: z.array(ChangeSet).max(50),
});
export type Workspace = z.infer<typeof Workspace>;

export { Title };
