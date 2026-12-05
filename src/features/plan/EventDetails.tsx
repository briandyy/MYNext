import { usePhone } from '@/app/useBreakpoint';
import { useMemo, useState } from 'react';
import { Button, Group, Modal, Stack } from '@mantine/core';
import { CalendarClock, Check, Footprints, MapPin, Navigation, Repeat, Pencil, Ban } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { EventTarget, Scope } from '@shared/contracts';
import { formatClock, formatLocalDate, localDateOf, parseRepeat, resolveTarget, eventsInRange, addDays, zonedToInstant } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import { navigate } from '@/app/router';
import { SourceBadge } from '@/components/SourceBadge';
import { journeyOf, KIND_VAR, linkedTravel, placeOf } from '../shared';
import { ScopeChooser } from './formParts';
import classes from './Editor.module.css';

export function EventDetails({ target, onClose }: { target: EventTarget; onClose: () => void }) {
  const { t } = useTranslation();
  const { ws, fmt, commit } = useStore();
  const ui = useUi();
  const mobile = usePhone();
  const res = useMemo(() => resolveTarget(ws, target), [ws, target]);
  const [scopeFor, setScopeFor] = useState<null | 'cancel'>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  if (!res) {
    return (
      <Modal opened onClose={onClose} title={t('event.details')} zIndex={2000}>
        <p>{t('event.gone')}</p>
      </Modal>
    );
  }
  const { event: e, series } = res;
  const place = placeOf(ws, e.placeId);
  const journey = journeyOf(ws, e);
  const tz = fmt.timezone;
  const dayStart = e.startAt ? zonedToInstant(localDateOf(e.startAt, tz), '00:00', tz) : null;
  const travel = dayStart ? linkedTravel(ws, e.id, eventsInRange(ws, dayStart, zonedToInstant(addDays(localDateOf(e.startAt!, tz), 1), '00:00', tz))) : undefined;
  const repeat = series ? parseRepeat(series.rrule) : null;
  const dateStr = e.allDay
    ? formatLocalDate(e.allDay.startDate, fmt.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : formatLocalDate(localDateOf(e.startAt!, tz), fmt.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const cancel = (scope?: Scope) => {
    const r = commit([{ type: 'CANCEL_EVENT', target, ...(series ? { scope: scope ?? 'this' } : {}), confirmed: true }], { message: t('toast.eventCancelled') });
    if (r.ok) onClose();
  };

  return (
    <Modal opened onClose={onClose} title={<span className={classes.detailsTitle}><span className={classes.dot} style={{ background: KIND_VAR[e.kind] }} />{t(`kind.${e.kind}`)}</span>} size="md" fullScreen={mobile} zIndex={2000}>
      <Stack gap="md">
        <div>
          <h2 className={classes.bigTitle}>{e.title}</h2>
          <p className={classes.line}>
            <CalendarClock size={16} aria-hidden /> {dateStr}
            {e.startAt && <> · {formatClock(e.startAt, fmt)} – {formatClock(e.endAt!, fmt)}</>}
          </p>
          {place && (
            <p className={classes.line}>
              <MapPin size={16} aria-hidden /> {place.label}
            </p>
          )}
          {repeat && (
            <p className={classes.line}>
              <Repeat size={16} aria-hidden /> {t(`repeat.${repeat.kind}`)}
              {repeat.end?.type === 'until' && <> · {t('repeat.untilShort', { date: formatLocalDate(repeat.end.date, fmt.locale, { day: 'numeric', month: 'short', year: 'numeric' }) })}</>}
              {repeat.end?.type === 'count' && <> · {t('repeat.countShort', { count: repeat.end.count })}</>}
            </p>
          )}
          <Group gap={6} mt={8}>
            <span className={classes.tag}>{e.fixed ? t('event.keepTime') : t('event.canMove')}</span>
            {e.status !== 'planned' && <span className={classes.tag}>{t(`status.${e.status}`)}</span>}
            {journey?.sourceKind === 'manual' && <SourceBadge kind="manual" />}
            {journey?.sourceKind === 'provider' && <SourceBadge kind={journey.route.source === 'fixture' ? 'demo' : 'estimated'} />}
          </Group>
          {journey?.sourceKind === 'manual' && journey.note && <p className={classes.hint}>{journey.note}</p>}
          {e.notes && <p className={classes.notes}>{e.notes}</p>}
        </div>

        {e.kind === 'event' && e.startAt && (
          <div className={classes.block}>
            {travel ? (
              <p className={classes.line}>
                <Footprints size={16} aria-hidden /> {t('next.leaveBy', { time: formatClock(travel.startAt!, fmt) })} · {travel.title}
              </p>
            ) : (
              <Group gap={8}>
                {place && (
                  <Button variant="light" leftSection={<Navigation size={16} />} onClick={() => { onClose(); navigate('explore', { to: place.id, event: e.id }); }}>
                    {t('event.getDirections')}
                  </Button>
                )}
                <Button variant="subtle" color="gray" leftSection={<Footprints size={16} />} onClick={() => ui.openEditor({ kind: 'journey', eventId: e.id })}>
                  {t('journey.addManual')}
                </Button>
              </Group>
            )}
          </div>
        )}

        {confirmCancel && (
          <div className={classes.warn} role="alert">
            <p style={{ margin: 0 }}>{t('event.confirmCancel', { title: e.title })}</p>
            <Group gap={8} mt={8}>
              <Button size="xs" color="red" onClick={() => (series ? setScopeFor('cancel') : cancel())}>
                {t('event.yesCancel')}
              </Button>
              <Button size="xs" variant="default" onClick={() => setConfirmCancel(false)}>
                {t('common.keep')}
              </Button>
            </Group>
          </div>
        )}

        <Group justify="space-between" wrap="wrap" gap={8}>
          <Group gap={8}>
            {e.status === 'planned' && (
              <Button variant="default" leftSection={<Check size={16} />} onClick={() => { const r = commit([{ type: 'MARK_COMPLETE', target }], { message: t('toast.markedDone') }); if (r.ok) onClose(); }}>
                {t('next.done')}
              </Button>
            )}
            {e.status === 'planned' && (
              <Button variant="subtle" color="gray" leftSection={<Ban size={16} />} onClick={() => setConfirmCancel(true)}>
                {t('event.cancelEvent')}
              </Button>
            )}
          </Group>
          <Button leftSection={<Pencil size={16} />} onClick={() => ui.openEditor({ kind: 'event', target })}>
            {t('common.edit')}
          </Button>
        </Group>
      </Stack>
      <ScopeChooser opened={scopeFor !== null} action="cancel" onClose={() => setScopeFor(null)} onPick={(s) => { setScopeFor(null); cancel(s); }} />
    </Modal>
  );
}
