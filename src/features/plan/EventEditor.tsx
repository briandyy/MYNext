import { usePhone } from '@/app/useBreakpoint';
import { useMemo, useState } from 'react';
import { Button, Collapse, Group, Modal, SegmentedControl, Stack, Switch, Textarea, TextInput, UnstyledButton } from '@mantine/core';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Action, Event, EventTarget, Place, Scope } from '@shared/contracts';
import {
  addDays,
  buildRRule,
  findConflicts,
  localDateOf,
  localTimeOf,
  newId,
  parseRepeat,
  resolveTarget,
  toMinutes,
  weekdayCodeOf,
  isoWeekday,
  zonedToInstant,
  fromMinutes,
  type RepeatSpec,
} from '@shared/domain';
import { useStore } from '@/app/store';
import { DateField, PlaceInput, RepeatFields, ScopeChooser, TimeField } from './formParts';
import { persistablePlace } from '../shared';
import classes from './Editor.module.css';

function roundedNext(nowMs: number, tz: string) {
  const local = localTimeOf(nowMs, tz);
  const m = Math.ceil((toMinutes(local) + 1) / 30) * 30;
  return { date: localDateOf(nowMs + (m >= 1440 ? 86400000 : 0), tz), start: fromMinutes(m), end: fromMinutes(m + 60) };
}

export function EventEditor({ target, prefill, onClose }: { target?: EventTarget; prefill?: { date?: string; start?: string; end?: string; allDay?: boolean; title?: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const { ws, nowMs, commit } = useStore();
  const tz = ws.preferences.timezone;
  const mobile = usePhone();
  const existing = useMemo(() => (target ? resolveTarget(ws, target) : null), [ws, target]);
  const ev = existing?.event;
  const series = existing?.series;
  const def = roundedNext(nowMs, tz);

  const [title, setTitle] = useState(ev?.title ?? prefill?.title ?? '');
  const [allDay, setAllDay] = useState(ev ? !!ev.allDay : !!prefill?.allDay);
  const [date, setDate] = useState<string | null>(ev ? (ev.allDay ? ev.allDay.startDate : localDateOf(ev.startAt!, tz)) : (prefill?.date ?? def.date));
  const [start, setStart] = useState(ev?.startAt ? localTimeOf(ev.startAt, tz) : (prefill?.start ?? def.start));
  const [end, setEnd] = useState(ev?.endAt ? localTimeOf(ev.endAt, tz) : (prefill?.end ?? def.end));
  const [fixed, setFixed] = useState(ev ? ev.fixed : true);
  const existingPlace = ev?.placeId ? ws.places.find((p) => p.id === ev.placeId) : undefined;
  const [placeText, setPlaceText] = useState(existingPlace?.label ?? '');
  const [place, setPlace] = useState<Place | undefined>(existingPlace);
  const [notes, setNotes] = useState(ev?.notes ?? '');
  const initialRepeat: RepeatSpec = series ? parseRepeat(series.rrule) : { kind: 'none' };
  const [repeat, setRepeat] = useState<RepeatSpec>(initialRepeat);
  const [more, setMore] = useState(!!(series || ev?.notes));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [scopeOpen, setScopeOpen] = useState<null | 'edit' | 'delete'>(null);

  const crossesMidnight = !allDay && toMinutes(end) <= toMinutes(start);

  function build(): { event: Event; place?: Place } | null {
    const errs: Record<string, string> = {};
    if (!title.trim()) errs.title = t('errors.form.titleRequired');
    if (!date) errs.date = t('errors.form.dateRequired');
    if (!allDay && start === end) errs.end = t('errors.form.endAfterStart');
    setErrors(errs);
    if (Object.keys(errs).length) return null;
    let p: Place | undefined;
    const label = placeText.trim();
    if (label) p = place && place.label === label ? persistablePlace(place) : { id: existingPlace?.label === label ? existingPlace.id : newId('plc'), label, source: 'manual', storagePolicy: 'user', confirmed: false };
    const base = {
      id: ev && !series ? ev.id : newId(repeat.kind !== 'none' ? 'ser' : 'evt'),
      title: title.trim(),
      kind: ev?.kind ?? ('event' as const),
      timezone: tz,
      fixed,
      status: ev?.status ?? ('planned' as const),
      ...(p ? { placeId: p.id } : {}),
      ...(notes.trim() ? { notes: notes.trim().slice(0, 500) } : {}),
      ...(ev?.taskId ? { taskId: ev.taskId } : {}),
      ...(ev?.journeyId ? { journeyId: ev.journeyId } : {}),
      origin: ev?.origin ?? ('user' as const),
    };
    const event: Event = allDay
      ? { ...base, allDay: { startDate: date!, endDateExclusive: addDays(date!, 1) } }
      : { ...base, startAt: zonedToInstant(date!, start, tz), endAt: zonedToInstant(crossesMidnight ? addDays(date!, 1) : date!, end, tz) };
    return { event, ...(p ? { place: p } : {}) };
  }

  const draft = useMemo(() => {
    if (allDay || !date) return [];
    const s = zonedToInstant(date, start, tz);
    const e = zonedToInstant(crossesMidnight ? addDays(date, 1) : date, end, tz);
    if (Date.parse(e) <= Date.parse(s)) return [];
    return findConflicts(ws, s, e, ev ? [ev.id, ...(series ? [series.id] : [])] : []);
  }, [ws, allDay, date, start, end, tz, crossesMidnight, ev, series]);

  function ruleFor(r: RepeatSpec, d: string): string | null {
    if (r.kind === 'weekly' && !r.weekdays?.length) return buildRRule({ ...r, weekdays: [weekdayCodeOf(isoWeekday(d))] });
    return buildRRule(r);
  }

  function save(scope?: Scope) {
    const b = build();
    if (!b) return;
    const rrule = ruleFor(repeat, date!);
    const actions: Action[] = [];
    if (!ev) {
      actions.push({ type: 'CREATE_EVENT', event: b.event, ...(rrule ? { recurrence: { rrule } } : {}), ...(b.place ? { place: b.place } : {}) });
    } else if (!series) {
      if (rrule) {
        // standalone → series: replace atomically
        actions.push({ type: 'REMOVE_EVENT', target: { eventId: ev.id }, confirmed: true });
        actions.push({ type: 'CREATE_EVENT', event: { ...b.event, id: newId('ser') }, recurrence: { rrule }, ...(b.place ? { place: b.place } : {}) });
      } else if (!!ev.allDay !== allDay) {
        // timed ↔ all-day changes the representation: replace in one transaction, same id
        actions.push({ type: 'REMOVE_EVENT', target: { eventId: ev.id }, confirmed: true });
        // REMOVE_EVENT also drops a linked journey (travel cannot be all-day), so the new event carries no journeyId
        const { journeyId: _j, ...fresh } = b.event;
        actions.push({ type: 'CREATE_EVENT', event: { ...fresh, id: ev.id }, ...(b.place ? { place: b.place } : {}) });
      } else {
        const { id: _id, ...patch } = b.event;
        actions.push({ type: 'UPDATE_EVENT', target: { eventId: ev.id }, patch: stripUndefined(patch), ...(b.place ? { place: b.place } : {}) });
      }
    } else {
      if (!scope) {
        setScopeOpen('edit');
        return;
      }
      const tgt = { seriesId: series.id, occurrenceKey: ev.occurrenceKey! };
      const ruleChanged = rrule !== series.rrule && scope !== 'this';
      if (ruleChanged) {
        actions.push({ type: 'REMOVE_EVENT', target: tgt, scope, confirmed: true });
        if (rrule) actions.push({ type: 'CREATE_EVENT', event: { ...b.event, id: newId('ser') }, recurrence: { rrule }, ...(b.place ? { place: b.place } : {}) });
        else actions.push({ type: 'CREATE_EVENT', event: { ...b.event, id: newId('evt') }, ...(b.place ? { place: b.place } : {}) });
      } else {
        const { id: _id, ...patch } = b.event;
        actions.push({ type: 'UPDATE_EVENT', target: tgt, scope, patch: stripUndefined(patch), ...(b.place ? { place: b.place } : {}) });
      }
    }
    const r = commit(actions, { message: ev ? t('toast.eventUpdated') : t('toast.eventAdded') });
    if (r.ok) onClose();
  }

  function remove(scope?: Scope) {
    if (!ev) return;
    if (series && !scope) {
      setScopeOpen('delete');
      return;
    }
    const tgt: EventTarget = series ? { seriesId: series.id, occurrenceKey: ev.occurrenceKey! } : { eventId: ev.id };
    const r = commit([{ type: 'REMOVE_EVENT', target: tgt, ...(series ? { scope } : {}), confirmed: true }], { message: t('toast.eventDeleted') });
    if (r.ok) onClose();
  }

  return (
    <Modal opened onClose={onClose} title={ev ? t('event.editTitle') : t('event.newTitle')} size="md" fullScreen={mobile} zIndex={2000}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Stack gap="md">
          <TextInput label={t('event.title')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} error={errors.title} data-autofocus required maxLength={200} />
          <Switch label={t('common.allDay')} checked={allDay} onChange={(e) => setAllDay(e.currentTarget.checked)} />
          <DateField label={t('event.date')} value={date} onChange={setDate} error={errors.date} required />
          {!allDay && (
            <Group grow align="flex-start">
              <TimeField label={t('event.start')} value={start} onChange={setStart} />
              <TimeField label={t('event.end')} value={end} onChange={setEnd} error={errors.end} />
            </Group>
          )}
          {crossesMidnight && start !== end && <p className={classes.hint}>{t('event.endsNextDay')}</p>}
          <PlaceInput label={t('event.location')} placeholder={t('common.optional')} value={placeText} onChange={(label, p) => { setPlaceText(label); setPlace(p); }} />
          <div>
            <SegmentedControl
              fullWidth
              value={fixed ? 'fixed' : 'flex'}
              onChange={(v) => setFixed(v === 'fixed')}
              data={[
                { value: 'fixed', label: t('event.keepTime') },
                { value: 'flex', label: t('event.canMove') },
              ]}
              aria-label={t('event.flexibility')}
            />
            <p className={classes.hint}>{fixed ? t('event.keepTimeHint') : t('event.canMoveHint')}</p>
          </div>
          {draft.length > 0 && (
            <div className={classes.warn} role="status">
              {t('event.conflictsWith', { titles: draft.slice(0, 3).map((d) => d.title).join(', '), count: draft.length })}
            </div>
          )}
          <UnstyledButton className={classes.more} onClick={() => setMore((m) => !m)} aria-expanded={more}>
            <ChevronDown size={16} style={{ transform: more ? 'rotate(180deg)' : undefined, transition: 'transform 160ms' }} aria-hidden />
            {t('common.moreOptions')}
          </UnstyledButton>
          <Collapse expanded={more}>
            <Stack gap="md">
              <RepeatFields value={repeat} onChange={setRepeat} startDate={date ?? def.date} />
              <Textarea label={t('event.notes')} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} autosize minRows={2} maxRows={5} maxLength={500} />
            </Stack>
          </Collapse>
          <Group justify="space-between" mt="sm">
            {ev ? (
              <Button variant="subtle" color="red" onClick={() => remove()}>
                {t('common.delete')}
              </Button>
            ) : (
              <span />
            )}
            <Group gap="sm">
              <Button variant="default" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit">{t('common.save')}</Button>
            </Group>
          </Group>
        </Stack>
      </form>
      <ScopeChooser
        opened={scopeOpen !== null}
        action={scopeOpen ?? 'edit'}
        onClose={() => setScopeOpen(null)}
        onPick={(s) => {
          const which = scopeOpen;
          setScopeOpen(null);
          if (which === 'delete') remove(s);
          else save(s);
        }}
      />
    </Modal>
  );
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
