import { z } from 'zod';
import { Id, Instant, Warning } from './primitives';
import { Event, EventPatch, Preferences, RRuleText, Series, Strategy, Task, ChangeSet } from './workspace';
import { Journey, Place } from './mobility';

/** A standalone event or one occurrence of a series. */
export const EventTarget = z.union([
  z.strictObject({ eventId: Id }),
  z.strictObject({ seriesId: Id, occurrenceKey: z.string().max(40) }),
]);
export type EventTarget = z.infer<typeof EventTarget>;

/** this = one occurrence; following = split the series; all = whole series. Required for series targets. */
export const Scope = z.enum(['this', 'following', 'all']);
export type Scope = z.infer<typeof Scope>;

const TimeRange = z.strictObject({ startAt: Instant, endAt: Instant }).refine((r) => Date.parse(r.endAt) > Date.parse(r.startAt), 'end must be after start');

export const Action = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('CREATE_EVENT'),
    event: Event,
    recurrence: z.strictObject({ rrule: RRuleText }).optional(),
    journey: Journey.optional(),
    place: Place.optional(),
  }),
  z.strictObject({ type: z.literal('MOVE_EVENT'), target: EventTarget, scope: Scope.optional(), to: TimeRange, before: TimeRange.optional() }),
  z.strictObject({ type: z.literal('RESIZE_EVENT'), target: EventTarget, scope: Scope.optional(), endAt: Instant }),
  z.strictObject({ type: z.literal('UPDATE_EVENT'), target: EventTarget, scope: Scope.optional(), patch: EventPatch, place: Place.optional() }),
  z.strictObject({ type: z.literal('CANCEL_EVENT'), target: EventTarget, scope: Scope.optional(), confirmed: z.boolean() }),
  z.strictObject({ type: z.literal('REMOVE_EVENT'), target: EventTarget, scope: Scope.optional(), confirmed: z.boolean() }),
  z.strictObject({ type: z.literal('CREATE_TASK'), task: Task }),
  z.strictObject({ type: z.literal('UPDATE_TASK'), taskId: Id, patch: z.record(z.string(), z.unknown()) }),
  z.strictObject({ type: z.literal('CANCEL_TASK'), taskId: Id, confirmed: z.boolean() }),
  z.strictObject({ type: z.literal('MARK_COMPLETE'), taskId: Id.optional(), target: EventTarget.optional() }),
  z.strictObject({ type: z.literal('MARK_MISSED'), target: EventTarget }),
  z.strictObject({ type: z.literal('BLOCK_TIME'), id: Id, title: z.string().max(200).optional(), range: TimeRange, timezone: z.string() }),
  z.strictObject({ type: z.literal('UNBLOCK_TIME'), eventId: Id }),
  z.strictObject({ type: z.literal('UPDATE_PREFERENCES'), patch: Preferences.partial() }),
  /** Intent only: expanded into concrete actions by the local solver before review; never applied directly. */
  z.strictObject({ type: z.literal('REPLAN'), strategy: Strategy, fromDate: z.string(), horizonDays: z.number().int().min(1).max(14) }),
  z.strictObject({ type: z.literal('UNDO'), changeSetId: Id }),
]);
export type Action = z.infer<typeof Action>;
export type ActionType = Action['type'];

/** Internal-only inverse used for undo. Never accepted from AI or the network. */
export const RestoreAction = z.strictObject({
  type: z.literal('RESTORE'),
  upsert: z.strictObject({
    events: z.array(Event),
    series: z.array(Series),
    tasks: z.array(Task),
    journeys: z.array(Journey),
    places: z.array(Place),
  }),
  remove: z.strictObject({ events: z.array(Id), series: z.array(Id), tasks: z.array(Id), journeys: z.array(Id), places: z.array(Id) }),
  preferences: Preferences.optional(),
});
export type RestoreAction = z.infer<typeof RestoreAction>;
export type WorkspaceAction = Action | RestoreAction;

export const DocumentActionEvidence = z.strictObject({
  actionIndex: z.number().int().nonnegative(),
  candidateIds: z.array(Id).min(1).max(50),
  rationaleCode: z.string().max(60),
});
export type DocumentActionEvidence = z.infer<typeof DocumentActionEvidence>;

export const MAX_ACTIONS_PER_PROPOSAL = 120;

export const PlanProposal = z.strictObject({
  proposalId: Id,
  baseRevision: z.number().int().nonnegative(),
  source: z.enum(['ai', 'local', 'fixture']),
  actions: z.array(Action).max(MAX_ACTIONS_PER_PROPOSAL),
  warnings: z.array(Warning).max(50),
  unallocated: z.array(z.strictObject({ taskId: Id, minutes: z.number().int().positive(), reasonCode: z.string().max(60) })).max(200),
  requiresConfirmation: z.boolean(),
  /** Short, locale-appropriate text. Rendered as plain text only. */
  explanation: z.string().max(1200).optional(),
  clarification: z.strictObject({ question: z.string().max(400), options: z.array(z.string().max(80)).max(6).optional() }).optional(),
  documentEvidence: z.array(DocumentActionEvidence).max(MAX_ACTIONS_PER_PROPOSAL).optional(),
  documentSummary: z
    .strictObject({ added: z.number().int(), updated: z.number().int(), moved: z.number().int(), cancelled: z.number().int(), unresolved: z.number().int() })
    .optional(),
});
export type PlanProposal = z.infer<typeof PlanProposal>;

export { ChangeSet };
