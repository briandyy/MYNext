import type { Action, Event, ExtractedCandidate, ImportIntent, Series, Task, Workspace } from '../contracts';
import { buildRRule, weekdayCodeOf, occurrenceAt } from './recurrence';
import { eventsInRange, findConflicts, normalizeLabel, targetOf } from './query';
import { addDays, isoWeekday, localKeyOf, localTimeOf, zonedToInstant } from './time';

/**
 * Deterministic candidate → action reconciliation (PRD §7.6). AI-independent:
 * - identical rows already in the workspace → `duplicate` (no-op)
 * - change notices only target a single unambiguous existing occurrence
 * - a row absent from a document never produces a removal
 * - recurring rows require an explicit term range before they become actionable
 */

export type ReviewStatus = 'new' | 'duplicate' | 'move' | 'update' | 'cancel' | 'unresolved';

export interface ReviewItem {
  candidate: ExtractedCandidate;
  status: ReviewStatus;
  action?: Action;
  /** needs explicit user confirmation even when selected (destructive or fixed-event change) */
  needsConfirmation: boolean;
  reasons: string[]; // codes for i18n: MISSING_DATE, MISSING_TERM_RANGE, AMBIGUOUS_MATCH, NO_MATCH, CONFLICT, DUPLICATE_IN_DOCUMENT ...
  conflicts: Event[];
  matchedEventId?: string;
  defaultSelected: boolean;
}

export interface ReconcileInput {
  workspace: Workspace;
  candidates: ExtractedCandidate[];
  intent: ImportIntent;
  /** user-supplied term range for recurring rows, keyed by candidateId or '*' for all */
  termRanges?: Record<string, { startDate: string; endDate: string }>;
  newId: (prefix: string) => string;
  /** reference date to resolve horizon of searches */
  today: string;
}

function rowKey(c: ExtractedCandidate): string {
  return [c.kind, normalizeLabel(c.title), c.localDate, c.weekday, c.startLocal, c.endLocal, c.dueDate, c.dueLocal, normalizeLabel(c.locationLabel)].join('|');
}

export function findSeriesMatch(ws: Workspace, title: string, weekday: number): Series[] {
  const t = normalizeLabel(title);
  return ws.series.filter((s) => {
    if (normalizeLabel(s.template.title) !== t) return false;
    const by = /BYDAY=([A-Z,]+)/.exec(s.rrule)?.[1];
    const wdCode = weekdayCodeOf(weekday);
    const tStart = s.template.startAt ? isoWeekday(localKeyOf(s.template.startAt, s.timezone).slice(0, 10)) : null;
    const dayOk = by ? by.split(',').includes(wdCode) : tStart === weekday;
    return dayOk;
  });
}

function placeLabelFor(ws: Workspace, e: Event): string | null {
  return e.placeId ? (ws.places.find((p) => p.id === e.placeId)?.label ?? null) : null;
}

export function reconcile(input: ReconcileInput): ReviewItem[] {
  const { workspace: ws, newId } = input;
  const tz = ws.preferences.timezone;
  const seen = new Set<string>();
  const items: ReviewItem[] = [];

  for (const c of input.candidates) {
    const reasons: string[] = [...c.ambiguityCodes];
    const base = { candidate: c, needsConfirmation: false, reasons, conflicts: [] as Event[] };
    const key = rowKey(c);
    if (seen.has(key)) {
      items.push({ ...base, status: 'duplicate', reasons: [...reasons, 'DUPLICATE_IN_DOCUMENT'], defaultSelected: false });
      continue;
    }
    seen.add(key);

    if (reasons.includes('EMBEDDED_INSTRUCTION_IGNORED') && c.kind === 'unknown') {
      items.push({ ...base, status: 'unresolved', defaultSelected: false });
      continue;
    }

    // ---- tasks ----
    if (c.kind === 'task') {
      if (!c.title) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'MISSING_TITLE'], defaultSelected: false });
        continue;
      }
      const dueAt = c.dueDate && c.dueLocal ? zonedToInstant(c.dueDate, c.dueLocal, tz) : null;
      const dup = ws.tasks.find(
        (t) =>
          normalizeLabel(t.title) === normalizeLabel(c.title) &&
          t.status !== 'cancelled' &&
          (dueAt ? t.dueAt === dueAt : (t.dueDate ?? null) === c.dueDate && !t.dueAt),
      );
      if (dup) {
        items.push({ ...base, status: 'duplicate', matchedEventId: dup.id, defaultSelected: false });
        continue;
      }
      const task: Task = {
        id: newId('tsk'),
        title: c.title,
        completedMinutes: 0,
        importance: 'normal',
        status: 'open',
        origin: 'import',
        ...(dueAt ? { dueAt } : c.dueDate ? { dueDate: c.dueDate } : {}),
      };
      if (!c.dueDate) reasons.push('MISSING_DATE');
      items.push({ ...base, status: 'new', action: { type: 'CREATE_TASK', task }, defaultSelected: true });
      continue;
    }

    // ---- change notices: move / cancel one occurrence ----
    if (c.kind === 'changeNotice' && c.notice) {
      const op = c.notice.operation;
      const origDate = c.notice.originalLocalDate;
      if (!c.title || !origDate) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'MISSING_DATE'], defaultSelected: false });
        continue;
      }
      const dayStart = zonedToInstant(origDate, '00:00', tz);
      const dayEnd = zonedToInstant(addDays(origDate, 1), '00:00', tz);
      const matches = eventsInRange(ws, dayStart, dayEnd).filter(
        (e) =>
          e.startAt &&
          e.status !== 'cancelled' &&
          normalizeLabel(e.title) === normalizeLabel(c.title) &&
          (!c.notice!.originalStartLocal || localTimeOf(e.startAt, tz) === c.notice!.originalStartLocal),
      );
      if (matches.length !== 1) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, matches.length ? 'AMBIGUOUS_MATCH' : 'NO_MATCH'], defaultSelected: false });
        continue;
      }
      const target = matches[0]!;
      const scope = target.seriesId ? ('this' as const) : undefined;
      if (op === 'cancel') {
        items.push({
          ...base,
          status: 'cancel',
          matchedEventId: target.id,
          needsConfirmation: true,
          action: { type: 'CANCEL_EVENT', target: targetOf(target), ...(scope ? { scope } : {}), confirmed: false },
          defaultSelected: false,
        });
        continue;
      }
      if (op === 'move') {
        const date = c.localDate ?? origDate;
        if (!c.startLocal) {
          items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'MISSING_TIME'], matchedEventId: target.id, defaultSelected: false });
          continue;
        }
        const startAt = zonedToInstant(date, c.startLocal, tz);
        const durMs = Date.parse(target.endAt!) - Date.parse(target.startAt!);
        const endAt = c.endLocal
          ? zonedToInstant(c.endDayOffset === 1 ? addDays(date, 1) : date, c.endLocal, tz)
          : new Date(Date.parse(startAt) + durMs).toISOString();
        const conflicts = findConflicts(ws, startAt, endAt, [target.id]);
        items.push({
          ...base,
          status: 'move',
          matchedEventId: target.id,
          conflicts,
          needsConfirmation: target.fixed,
          reasons: conflicts.length ? [...reasons, 'CONFLICT'] : reasons,
          action: { type: 'MOVE_EVENT', target: targetOf(target), ...(scope ? { scope } : {}), to: { startAt, endAt }, before: { startAt: target.startAt!, endAt: target.endAt! } },
          defaultSelected: true,
        });
        continue;
      }
      items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'UNSUPPORTED_NOTICE'], defaultSelected: false });
      continue;
    }

    // ---- events (dated or weekly) ----
    if (c.kind === 'event' || c.kind === 'travel') {
      if (!c.title) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'MISSING_TITLE'], defaultSelected: false });
        continue;
      }
      if (!c.startLocal || !c.endLocal) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, c.startLocal ? 'MISSING_END_TIME' : 'MISSING_TIME'], defaultSelected: false });
        continue;
      }
      const recurring = c.recurrenceSuggestion !== null && c.weekday !== null;
      if (recurring) {
        const range = input.termRanges?.[c.candidateId] ?? input.termRanges?.['*'] ??
          (c.recurrenceSuggestion!.startDate && c.recurrenceSuggestion!.endDate
            ? { startDate: c.recurrenceSuggestion!.startDate, endDate: c.recurrenceSuggestion!.endDate }
            : undefined);
        // duplicate / update check against existing series
        const match = findSeriesMatch(ws, c.title, c.weekday!);
        if (match.length > 1) {
          items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'AMBIGUOUS_MATCH'], defaultSelected: false });
          continue;
        }
        if (match.length === 1) {
          const s = match[0]!;
          const sameTime = s.template.startAt && localTimeOf(s.template.startAt, s.timezone) === c.startLocal && localTimeOf(s.template.endAt!, s.timezone) === c.endLocal;
          if (sameTime) {
            items.push({ ...base, status: 'duplicate', matchedEventId: s.id, defaultSelected: false });
            continue;
          }
          if (input.intent === 'reconcile' || input.intent === 'replace') {
            // update all future occurrences from the next occurrence on/after today
            const nextOcc = eventsInRange(ws, zonedToInstant(input.today, '00:00', tz), zonedToInstant(addDays(input.today, 400), '00:00', tz)).find(
              (e) => e.seriesId === s.id && e.status !== 'cancelled',
            );
            if (!nextOcc) {
              items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'NO_MATCH'], defaultSelected: false });
              continue;
            }
            const date = nextOcc.occurrenceKey!.slice(0, 10);
            const startAt = zonedToInstant(date, c.startLocal, tz);
            const endAt = zonedToInstant(c.endDayOffset === 1 ? addDays(date, 1) : date, c.endLocal, tz);
            items.push({
              ...base,
              status: 'update',
              matchedEventId: s.id,
              needsConfirmation: false,
              action: {
                type: 'MOVE_EVENT',
                target: { seriesId: s.id, occurrenceKey: nextOcc.occurrenceKey! },
                scope: 'following',
                to: { startAt, endAt },
                before: { startAt: nextOcc.startAt!, endAt: nextOcc.endAt! },
              },
              defaultSelected: true,
            });
            continue;
          }
        }
        if (!range) {
          items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'MISSING_TERM_RANGE'], defaultSelected: false });
          continue;
        }
        // first date on/after start with the weekday
        let first = range.startDate;
        while (isoWeekday(first) !== c.weekday) first = addDays(first, 1);
        if (first > range.endDate) {
          items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'EMPTY_RANGE'], defaultSelected: false });
          continue;
        }
        const startAt = zonedToInstant(first, c.startLocal, tz);
        const endAt = zonedToInstant(c.endDayOffset === 1 ? addDays(first, 1) : first, c.endLocal, tz);
        const rrule = buildRRule({ kind: 'weekly', weekdays: [weekdayCodeOf(c.weekday!)], end: { type: 'until', date: range.endDate } })!;
        const id = newId('ser');
        const placeId = c.locationLabel ? newId('plc') : undefined;
        items.push({
          ...base,
          status: 'new',
          action: {
            type: 'CREATE_EVENT',
            event: { id, title: c.title, kind: 'event', startAt, endAt, timezone: tz, fixed: true, status: 'planned', origin: 'import', ...(placeId ? { placeId } : {}) },
            recurrence: { rrule },
            ...(placeId ? { place: { id: placeId, label: c.locationLabel!, source: 'manual', storagePolicy: 'user', confirmed: false } } : {}),
          },
          defaultSelected: true,
        });
        continue;
      }
      // dated one-off
      if (!c.localDate) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'MISSING_DATE'], defaultSelected: false });
        continue;
      }
      const startAt = zonedToInstant(c.localDate, c.startLocal, tz);
      const endAt = zonedToInstant(c.endDayOffset === 1 ? addDays(c.localDate, 1) : c.localDate, c.endLocal, tz);
      if (Date.parse(endAt) <= Date.parse(startAt)) {
        items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'END_BEFORE_START'], defaultSelected: false });
        continue;
      }
      const existing = eventsInRange(ws, startAt, endAt).find(
        (e) => normalizeLabel(e.title) === normalizeLabel(c.title) && e.startAt === startAt && e.endAt === endAt && e.status !== 'cancelled',
      );
      if (existing) {
        items.push({ ...base, status: 'duplicate', matchedEventId: existing.id, defaultSelected: false });
        continue;
      }
      const conflicts = findConflicts(ws, startAt, endAt);
      const placeId = c.locationLabel ? newId('plc') : undefined;
      items.push({
        ...base,
        status: 'new',
        conflicts,
        reasons: conflicts.length ? [...reasons, 'CONFLICT'] : reasons,
        action: {
          type: 'CREATE_EVENT',
          event: {
            id: newId('evt'),
            title: c.title,
            kind: c.kind === 'travel' ? 'travel' : 'event',
            startAt,
            endAt,
            timezone: tz,
            fixed: true,
            status: 'planned',
            origin: 'import',
            ...(placeId ? { placeId } : {}),
          },
          ...(placeId ? { place: { id: placeId, label: c.locationLabel!, source: 'manual', storagePolicy: 'user', confirmed: false } } : {}),
        },
        defaultSelected: true,
      });
      continue;
    }

    items.push({ ...base, status: 'unresolved', reasons: [...reasons, 'UNKNOWN_KIND'], defaultSelected: false });
  }
  return items;
}

export function summarizeReview(items: ReviewItem[], selected: Set<string>) {
  const s = { added: 0, updated: 0, moved: 0, cancelled: 0, unresolved: 0, duplicates: 0 };
  for (const i of items) {
    if (i.status === 'unresolved') s.unresolved++;
    else if (i.status === 'duplicate') s.duplicates++;
    else if (!selected.has(i.candidate.candidateId)) continue;
    else if (i.status === 'new') s.added++;
    else if (i.status === 'update') s.updated++;
    else if (i.status === 'move') s.moved++;
    else if (i.status === 'cancel') s.cancelled++;
  }
  return s;
}

/** Turn selected review items into executable actions; confirmations flip `confirmed` only when the user ticked it. */
export function actionsFromReview(items: ReviewItem[], selected: Set<string>, confirmed: Set<string>): Action[] {
  const out: Action[] = [];
  for (const i of items) {
    if (!i.action || !selected.has(i.candidate.candidateId)) continue;
    if (i.needsConfirmation && !confirmed.has(i.candidate.candidateId)) continue;
    const a = i.action;
    if (a.type === 'CANCEL_EVENT' || a.type === 'REMOVE_EVENT') out.push({ ...a, confirmed: true });
    else out.push(a);
  }
  return out;
}

export { occurrenceAt, placeLabelFor };
