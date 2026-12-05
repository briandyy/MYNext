import { useEffect, useState } from 'react';
import { ActionIcon, Button, Loader, Select, SegmentedControl, UnstyledButton } from '@mantine/core';
import { ArrowLeft, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ApiError, DepartureBoard, TripDetail } from '@shared/contracts';
import { addDays, formatClock, formatLocalDate, localDateOf } from '@shared/domain';
import { useStore } from '@/app/store';
import { api } from '@/data/api';
import { DepartureTime } from '@/components/DepartureTime';
import { SourceBadge } from '@/components/SourceBadge';
import type { MapStop } from './DemoMap';
import classes from './Explore.module.css';

/** Station / stop panel: direction + date, departure board with honest basis labels, optional trip detail. */
export function StationPanel({ stop, onClose }: { stop: MapStop; onClose: () => void }) {
  const { t } = useTranslation();
  const { nowMs, fmt } = useStore();
  const today = localDateOf(nowMs, fmt.timezone);
  const [date, setDate] = useState(today);
  const [direction, setDirection] = useState<string | undefined>();
  const [board, setBoard] = useState<DepartureBoard | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [trip, setTrip] = useState<TripDetail | null>(null);
  const [tripError, setTripError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    api()
      .departures({ feedId: stop.feedId, stopId: stop.stopId, serviceDate: date, after: new Date().toISOString(), ...(direction ? { direction } : {}) }, ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        if (r.ok) {
          setBoard(r.data);
          setError(null);
        } else {
          setBoard(null);
          setError(r.error);
        }
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [stop.feedId, stop.stopId, date, direction, tick]);

  // refresh while open (live/estimated rows age quickly)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, []);

  const openTrip = async (tripId: string) => {
    setTripError(null);
    const r = await api().trip({ feedId: stop.feedId, tripId, serviceDate: date });
    if (r.ok) setTrip(r.data);
    else setTripError(t(`errors.api.${r.error.code}`));
  };

  if (trip) {
    return (
      <div className={classes.panel}>
        <div className={classes.panelHead}>
          <ActionIcon aria-label={t('common.back')} onClick={() => setTrip(null)}>
            <ArrowLeft size={18} />
          </ActionIcon>
          <div className={classes.panelTitle}>
            <strong>{trip.routeLabel}</strong>
            {trip.direction && <span>{trip.direction}</span>}
          </div>
          <SourceBadge kind={trip.basis === 'unavailable' ? 'unavailable' : trip.basis} />
        </div>
        <ol className={classes.tripList}>
          {trip.stops.map((s) => {
            const at = s.departureAt ?? s.arrivalAt;
            return (
              <li key={s.sequence} className={classes.tripStop}>
                <span className={classes.tripDot} aria-hidden />
                <span className={classes.tripName}>{s.name}</span>
                <span className={classes.tripTime}>{at ? formatClock(at, fmt) : '—'}</span>
              </li>
            );
          })}
        </ol>
        <p className={classes.fine}>{t('explore.tripNote')}</p>
      </div>
    );
  }

  return (
    <div className={classes.panel}>
      <div className={classes.panelHead}>
        <div className={classes.panelTitle}>
          <strong>{board?.stop.name ?? stop.name}</strong>
          <span>{t('explore.departures')}</span>
        </div>
        <ActionIcon aria-label={t('common.refresh')} onClick={() => setTick((n) => n + 1)}>
          <RefreshCw size={16} />
        </ActionIcon>
        <ActionIcon aria-label={t('common.close')} onClick={onClose}>
          <X size={18} />
        </ActionIcon>
      </div>
      <div className={classes.panelControls}>
        {board && board.stop.directions.length > 0 && (
          <Select
            aria-label={t('explore.direction')}
            value={direction ?? board.stop.directions[0]}
            onChange={(v) => v && setDirection(v)}
            data={board.stop.directions}
            allowDeselect={false}
            size="sm"
            comboboxProps={{ withinPortal: true }}
          />
        )}
        <SegmentedControl
          size="xs"
          value={date}
          onChange={setDate}
          data={[
            { value: today, label: t('common.today') },
            { value: addDays(today, 1), label: t('common.tomorrow') },
          ]}
          aria-label={t('event.date')}
        />
      </div>
      {loading && !board && (
        <div className={classes.center}>
          <Loader size="sm" />
        </div>
      )}
      {error && (
        <div className={classes.empty}>
          <p>{t(`errors.api.${error.code}`)}</p>
          {error.retryable && (
            <Button size="xs" variant="default" onClick={() => setTick((n) => n + 1)}>
              {t('common.retry')}
            </Button>
          )}
        </div>
      )}
      {board && board.departures.length === 0 && <div className={classes.empty}><p>{t('explore.noDepartures')}</p></div>}
      {board && board.departures.length > 0 && (
        <ul className={classes.board}>
          {board.departures.map((d) => {
            const canTrip = d.basis !== 'frequency' && d.basis !== 'unavailable' && !!d.tripId;
            const row = (
              <>
                <span className={classes.routeChip} style={{ background: d.routeColor ?? 'var(--mn-travel)' }}>
                  {d.routeId}
                </span>
                <span className={classes.boardMain}>
                  <span className={classes.boardRoute}>{d.routeLabel}</span>
                  {d.direction && <span className={classes.boardDir}>{d.direction}</span>}
                </span>
                <DepartureTime departure={d} />
              </>
            );
            return (
              <li key={d.id}>
                {canTrip ? (
                  <UnstyledButton className={classes.boardRow} onClick={() => openTrip((d as { tripId: string }).tripId)} aria-label={t('explore.openTrip', { route: d.routeLabel })}>
                    {row}
                  </UnstyledButton>
                ) : (
                  <div className={classes.boardRow}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {tripError && <p className={classes.fine}>{tripError}</p>}
      {board && (
        <p className={classes.fine}>
          {date !== today && <>{formatLocalDate(date, fmt.locale, { weekday: 'long', day: 'numeric', month: 'short' })} · </>}
          {board.attribution ?? ''}
          {board.validThrough && <> · {t('explore.validThrough', { date: formatLocalDate(board.validThrough, fmt.locale, { day: 'numeric', month: 'short', year: 'numeric' }) })}</>}
        </p>
      )}
    </div>
  );
}
