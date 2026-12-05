import { usePhone } from '@/app/useBreakpoint';
import { useMemo, useState } from 'react';
import { Button, Checkbox, Collapse, Group, Modal, NumberInput, SegmentedControl, Select, Stack, Textarea, TextInput, UnstyledButton } from '@mantine/core';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Action, Event, Journey } from '@shared/contracts';
import { addDays, buildRRule, eventsInRange, findConflicts, formatClock, localDateOf, localTimeOf, newId, toMinutes, zonedToInstant, fromMinutes, isoWeekday, weekdayCodeOf, type RepeatSpec } from '@shared/domain';
import { useStore } from '@/app/store';
import { SourceBadge } from '@/components/SourceBadge';
import { DateField, RepeatFields, TimeField } from '../plan/formParts';
import classes from '../plan/Editor.module.css';

type Basis = 'departDuration' | 'departArrive' | 'arriveDuration';

/**
 * Manual Journey (R32): user-entered personal travel, e.g. a campus/hotel shuttle missing from existing feeds.
 * Saved as a local travel event + manual journey. Never a provider route, never a vehicle ETA, never published.
 */
export function ManualJourneyForm({ eventId, prefill, onClose }: { eventId?: string; prefill?: { title?: string; origin?: string; destination?: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const { ws, nowMs, fmt, commit } = useStore();
  const tz = ws.preferences.timezone;
  const mobile = usePhone();
  const buffer = ws.preferences.arrivalBufferMinutes;

  const upcoming = useMemo(
    () => eventsInRange(ws, new Date(nowMs).toISOString(), new Date(nowMs + 30 * 86400000).toISOString()).filter((e) => e.kind === 'event' && e.startAt && e.status === 'planned').slice(0, 40),
    [ws, nowMs],
  );
  const [linkId, setLinkId] = useState<string | null>(eventId ?? null);
  const linked: Event | undefined = upcoming.find((e) => e.id === linkId) ?? (eventId ? ws.events.find((e) => e.id === eventId) : undefined);
  const linkedPlace = linked?.placeId ? ws.places.find((p) => p.id === linked.placeId)?.label : undefined;

  const targetAt = linked?.startAt ? new Date(Date.parse(linked.startAt) - buffer * 60000).toISOString() : null;
  const [title, setTitle] = useState(prefill?.title ?? '');
  const [date, setDate] = useState<string | null>(linked?.startAt ? localDateOf(linked.startAt, tz) : localDateOf(nowMs, tz));
  const [basis, setBasis] = useState<Basis>(linked ? 'arriveDuration' : 'departDuration');
  const [depart, setDepart] = useState(targetAt ? fromMinutes(toMinutes(localTimeOf(targetAt, tz)) - 30) : '08:00');
  const [arrive, setArrive] = useState(targetAt ? localTimeOf(targetAt, tz) : '08:30');
  const [duration, setDuration] = useState<number>(30);
  const [origin, setOrigin] = useState(prefill?.origin ?? '');
  const [destination, setDestination] = useState(prefill?.destination ?? linkedPlace ?? '');
  const [mode, setMode] = useState<string>('shuttle');
  const [note, setNote] = useState('');
  const [repeat, setRepeat] = useState<RepeatSpec>({ kind: 'none' });
  const [more, setMore] = useState(false);
  const [ack, setAck] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // derive departure/arrival instants from the chosen basis
  const timing = useMemo(() => {
    if (!date) return null;
    if (basis === 'departDuration') {
      if (!(duration > 0)) return null;
      const d = zonedToInstant(date, depart, tz);
      return { departureAt: d, arrivalAt: new Date(Date.parse(d) + duration * 60000).toISOString() };
    }
    if (basis === 'departArrive') {
      const d = zonedToInstant(date, depart, tz);
      const nextDay = toMinutes(arrive) <= toMinutes(depart);
      const a = zonedToInstant(nextDay ? addDays(date, 1) : date, arrive, tz);
      return { departureAt: d, arrivalAt: a, nextDay };
    }
    if (!(duration > 0)) return null;
    const a = zonedToInstant(date, arrive, tz);
    return { departureAt: new Date(Date.parse(a) - duration * 60000).toISOString(), arrivalAt: a };
  }, [date, basis, depart, arrive, duration, tz]);

  const misses = !!(timing && targetAt && Date.parse(timing.arrivalAt) > Date.parse(targetAt));
  const overlaps = timing ? findConflicts(ws, timing.departureAt, timing.arrivalAt, linked ? [linked.id] : []) : [];

  function save() {
    const errs: Record<string, string> = {};
    if (!title.trim()) errs.title = t('errors.form.titleRequired');
    if (!date) errs.date = t('errors.form.dateRequired');
    if (!timing) errs.duration = t('errors.form.durationPositive');
    else if (Date.parse(timing.arrivalAt) <= Date.parse(timing.departureAt)) errs.duration = t('errors.form.endAfterStart');
    if (misses && !ack) errs.ack = t('journey.ackRequired');
    setErrors(errs);
    if (Object.keys(errs).length || !timing) return;
    const durationSeconds = Math.round((Date.parse(timing.arrivalAt) - Date.parse(timing.departureAt)) / 1000);
    const jid = newId('jny');
    const oId = origin.trim() ? newId('plc') : undefined;
    const dId = destination.trim() ? newId('plc') : undefined;
    const journey: Journey = {
      id: jid,
      sourceKind: 'manual',
      title: title.trim(),
      departureAt: timing.departureAt,
      arrivalAt: timing.arrivalAt,
      durationSeconds,
      arrivalBufferMinutes: buffer,
      state: 'planned',
      modeLabel: mode as Extract<Journey, { sourceKind: 'manual' }>['modeLabel'],
      ...(linked ? { eventId: linked.id } : {}),
      ...(targetAt ? { targetArrivalAt: targetAt } : {}),
      ...(oId ? { origin: { id: oId, label: origin.trim(), source: 'manual', storagePolicy: 'user', confirmed: false } } : {}),
      ...(dId ? { destination: { id: dId, label: destination.trim(), source: 'manual', storagePolicy: 'user', confirmed: false } } : {}),
      ...(note.trim() ? { note: note.trim().slice(0, 500) } : {}),
    };
    const rrule = repeat.kind === 'weekly' && !repeat.weekdays?.length ? buildRRule({ ...repeat, weekdays: [weekdayCodeOf(isoWeekday(date!))] }) : buildRRule(repeat);
    const event: Event = {
      id: newId(rrule ? 'ser' : 'evt'),
      title: title.trim(),
      kind: 'travel',
      startAt: timing.departureAt,
      endAt: timing.arrivalAt,
      timezone: tz,
      fixed: true,
      status: 'planned',
      journeyId: jid,
      origin: 'manual',
    };
    const action: Action = { type: 'CREATE_EVENT', event, journey, ...(rrule ? { recurrence: { rrule } } : {}) };
    const r = commit([action], { message: t('toast.journeySaved') });
    if (r.ok) onClose();
  }

  return (
    <Modal opened onClose={onClose} title={t('journey.manualTitle')} size="md" fullScreen={mobile} zIndex={2000}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Stack gap="md">
          <p className={classes.hint} style={{ marginTop: 0 }}>
            <SourceBadge kind="manual" /> {t('journey.manualExplain')}
          </p>
          <TextInput label={t('journey.title')} placeholder={t('journey.titlePlaceholder')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} error={errors.title} data-autofocus required maxLength={200} />
          <Select
            label={t('journey.linkTo')}
            placeholder={t('journey.noLink')}
            clearable
            value={linkId}
            onChange={(v) => { setLinkId(v); setAck(false); }}
            data={upcoming.map((e) => ({ value: e.id, label: `${e.title} · ${formatClock(e.startAt!, fmt)} ${localDateOf(e.startAt!, tz)}` }))}
            comboboxProps={{ withinPortal: true }}
          />
          <DateField label={t('event.date')} value={date} onChange={setDate} error={errors.date} required />
          <SegmentedControl
            fullWidth
            value={basis}
            onChange={(v) => setBasis(v as Basis)}
            data={(['departDuration', 'departArrive', 'arriveDuration'] as const).map((b) => ({ value: b, label: t(`journey.basis.${b}`) }))}
          />
          <Group grow align="flex-start">
            {basis !== 'arriveDuration' && <TimeField label={t('journey.departs')} value={depart} onChange={setDepart} />}
            {basis !== 'departDuration' && <TimeField label={basis === 'arriveDuration' ? t('journey.arriveBy') : t('journey.arrives')} value={arrive} onChange={setArrive} />}
            {basis !== 'departArrive' && <NumberInput label={t('journey.duration')} min={1} max={1440} value={duration} onChange={(n) => setDuration(Number(n) || 0)} suffix={` ${t('time.min')}`} error={errors.duration} />}
          </Group>
          {timing && (
            <p className={classes.hint}>
              {t('journey.summary', { depart: formatClock(timing.departureAt, fmt), arrive: formatClock(timing.arrivalAt, fmt) })}
              {'nextDay' in timing && timing.nextDay ? ` · ${t('event.endsNextDay')}` : ''}
            </p>
          )}
          {linked && targetAt && (
            <p className={classes.hint}>{t('journey.target', { time: formatClock(targetAt, fmt), title: linked.title, buffer })}</p>
          )}
          {misses && (
            <div className={classes.warn} role="alert">
              {t('journey.missesTarget', { title: linked!.title })}
              <Checkbox mt={8} label={t('journey.ack')} checked={ack} onChange={(e) => setAck(e.currentTarget.checked)} error={errors.ack} />
            </div>
          )}
          {overlaps.length > 0 && <div className={classes.warn}>{t('event.conflictsWith', { titles: overlaps.slice(0, 3).map((o) => o.title).join(', '), count: overlaps.length })}</div>}
          <UnstyledButton className={classes.more} onClick={() => setMore((m) => !m)} aria-expanded={more}>
            <ChevronDown size={16} style={{ transform: more ? 'rotate(180deg)' : undefined }} aria-hidden />
            {t('common.moreOptions')}
          </UnstyledButton>
          <Collapse expanded={more}>
            <Stack gap="md">
              <Group grow>
                <TextInput label={t('journey.from')} placeholder={t('common.optional')} value={origin} onChange={(e) => setOrigin(e.currentTarget.value)} maxLength={200} />
                <TextInput label={t('journey.to')} placeholder={t('common.optional')} value={destination} onChange={(e) => setDestination(e.currentTarget.value)} maxLength={200} />
              </Group>
              <Select
                label={t('journey.mode')}
                value={mode}
                onChange={(v) => setMode(v ?? 'other')}
                data={['shuttle', 'transit', 'car', 'bike', 'walk', 'other'].map((m) => ({ value: m, label: t(`journey.modes.${m}`) }))}
                allowDeselect={false}
                comboboxProps={{ withinPortal: true }}
              />
              <RepeatFields value={repeat} onChange={setRepeat} startDate={date ?? localDateOf(nowMs, tz)} />
              <Textarea label={t('journey.note')} placeholder={t('journey.notePlaceholder')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={2} maxLength={500} />
            </Stack>
          </Collapse>
          <Group justify="flex-end" gap="sm" mt="sm">
            <Button variant="default" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('journey.save')}</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
