import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Loader, Modal, SegmentedControl, Stack, Tooltip, UnstyledButton, useComputedColorScheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { ArrowUpDown, Crosshair, Footprints, TrainFront, Car, Bike, Sparkles, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ApiError, Coordinates, Event, Journey, Mode, Place, RouteComparison, RouteEstimate, TransitCatalog } from '@shared/contracts';
import { findConflicts, formatClock, formatDuration, localDateOf, localTimeOf, newId, zonedToInstant } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import { useRoute } from '@/app/router';
import { api } from '@/data/api';
import { SourceBadge } from '@/components/SourceBadge';
import { Mascot } from '@/components/Mascot';
import { DateField, PlaceInput, TimeField } from '../plan/formParts';
import { persistablePlace } from '../shared';
import { DemoMap, type MapStop } from './DemoMap';
import { StationPanel } from './StationPanel';
import { LEG_ICON, RouteDetail, routeSourceKind } from './RouteDetail';
import classes from './Explore.module.css';

const MapboxMap = lazy(() => import('./MapboxMap'));
// Only read in http mode: Vite inlines env values, and the fixture build must not ship a token it never uses
// (the constant condition lets the minifier drop the string entirely).
const MAPBOX_TOKEN = import.meta.env.VITE_API_MODE === 'http' ? ((import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN as string | undefined) ?? '') : '';

type ModeFilter = 'best' | Mode;
type TimeMode = 'now' | 'departAt' | 'arriveBy';
interface End {
  label: string;
  place?: Place;
}

function persistable(p: Place | undefined, label: string): Place {
  return p ? persistablePlace(p) : { id: newId('plc'), label, source: 'manual', storagePolicy: 'user', confirmed: true };
}

export default function ExploreView() {
  const { t } = useTranslation();
  const { ws, nowMs, fmt, commit } = useStore();
  const ui = useUi();
  const { params } = useRoute();
  const tz = ws.preferences.timezone;
  const mobile = useMediaQuery('(max-width: 62em)', false, { getInitialValueInEffect: false });
  const scheme = useComputedColorScheme('light');

  const linkedEvent: Event | undefined = useMemo(() => (params.get('event') ? ws.events.find((e) => e.id === params.get('event')) : undefined), [params, ws.events]);
  const initialTo = useMemo<End>(() => {
    const p = params.get('to') ? ws.places.find((x) => x.id === params.get('to')) : undefined;
    return p ? { label: p.label, place: p } : { label: '' };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [from, setFrom] = useState<End>({ label: '' });
  const [to, setTo] = useState<End>(initialTo);
  const [timeMode, setTimeMode] = useState<TimeMode>(linkedEvent?.startAt ? 'arriveBy' : 'now');
  const target = linkedEvent?.startAt ? new Date(Date.parse(linkedEvent.startAt) - ws.preferences.arrivalBufferMinutes * 60000).toISOString() : null;
  const [date, setDate] = useState<string | null>(target ? localDateOf(target, tz) : localDateOf(nowMs, tz));
  const [time, setTime] = useState(target ? localTimeOf(target, tz) : localTimeOf(nowMs, tz));
  const [filter, setFilter] = useState<ModeFilter>('best');
  const [result, setResult] = useState<RouteComparison | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<RouteEstimate | null>(null);
  const [stop, setStop] = useState<MapStop | null>(null);
  const [catalog, setCatalog] = useState<TransitCatalog | null>(null);
  const [locAsk, setLocAsk] = useState(false);
  const [locMsg, setLocMsg] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Event[] | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    api()
      .transitCatalog({ serviceDate: localDateOf(Date.now(), tz), view: 'street' }, ctrl.signal)
      .then((r) => r.ok && setCatalog(r.data));
    return () => ctrl.abort();
  }, [tz]);

  const originC = from.place?.coordinates;
  const destC = to.place?.coordinates;
  const ready = !!(originC && destC);

  useEffect(() => {
    if (!ready) {
      setResult(null);
      setSelected(null);
      return;
    }
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLoading(true);
    setError(null);
    const at = timeMode === 'now' || !date ? new Date().toISOString() : zonedToInstant(date, time, tz);
    const modes: Mode[] = filter === 'best' ? ['transit', 'walk', 'car', 'bike'] : [filter];
    api()
      .compareRoutes({ origin: originC!, destination: destC!, timeMode, at, timezone: tz, modes, maxWalkMeters: ws.preferences.maxWalkMeters ?? 1200 }, ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setLoading(false);
        if (r.ok) {
          setResult({ ...r.data, routes: [...r.data.routes].sort((a, b) => (timeMode === 'arriveBy' ? Date.parse(b.departureAt) - Date.parse(a.departureAt) : Date.parse(a.arrivalAt) - Date.parse(b.arrivalAt))) });
          setSelected(null);
        } else {
          setResult(null);
          setError(r.error);
        }
      });
    return () => ctrl.abort();
  }, [ready, originC?.lat, originC?.lon, destC?.lat, destC?.lon, timeMode, date, time, filter, tz, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  const useMyLocation = () => {
    setLocAsk(false);
    if (!('geolocation' in navigator)) return setLocMsg(t('explore.locUnsupported'));
    setLocMsg(t('explore.locFinding'));
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const c: Coordinates = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        const r = await api().reversePlace({ coordinates: c, locale: fmt.locale });
        const label = r.ok && r.data[0] ? r.data[0].label : t('explore.myLocation');
        setFrom({ label, place: { id: newId('loc'), label, coordinates: c, source: r.ok && r.data[0] ? r.data[0].source : 'local', storagePolicy: 'temporary', confirmed: true } });
        setLocMsg(null);
      },
      (err) => setLocMsg(err.code === err.PERMISSION_DENIED ? t('explore.locDenied') : t('explore.locFailed')),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  };

  const save = (force = false) => {
    if (!selected) return;
    const overlap = findConflicts(ws, selected.departureAt, selected.arrivalAt, linkedEvent ? [linkedEvent.id] : []);
    if (overlap.length && !force) return setConflicts(overlap);
    setConflicts(null);
    const jid = newId('jny');
    const route = selected.source === 'fixture' || selected.source === 'otp' ? selected : { ...selected, geometry: undefined, legs: selected.legs.map(({ geometry: _g, ...l }) => l) };
    const journey: Journey = {
      id: jid,
      sourceKind: 'provider',
      origin: persistable(from.place, from.label),
      destination: persistable(to.place, to.label),
      route: route as RouteEstimate,
      arrivalBufferMinutes: ws.preferences.arrivalBufferMinutes,
      state: 'planned',
      ...(linkedEvent ? { eventId: linkedEvent.id } : {}),
      ...(target ? { targetArrivalAt: target } : {}),
    };
    const r = commit(
      [
        {
          type: 'CREATE_EVENT',
          event: { id: newId('evt'), title: t('explore.travelTitle', { to: to.label }), kind: 'travel', startAt: selected.departureAt, endAt: selected.arrivalAt, timezone: tz, fixed: true, status: 'planned', journeyId: jid, origin: 'user' },
          journey,
        },
      ],
      { message: t('toast.journeySaved') },
    );
    if (r.ok) setSelected(null);
  };

  const dur = (sec: number) => formatDuration(sec, { h: t('time.h'), min: t('time.min') });
  const lateBy = (r: RouteEstimate) => (target ? Math.round((Date.parse(r.arrivalAt) - Date.parse(target)) / 60000) : 0);

  const map =
    MAPBOX_TOKEN && api().mode === 'http' ? (
      <Suspense fallback={<div className={classes.mapWrap} />}>
        <MapboxMap token={MAPBOX_TOKEN} route={selected ?? result?.routes[0] ?? null} origin={originC} destination={destC} catalog={catalog} dark={scheme === 'dark'} onStop={(s) => setStop(s)} />
      </Suspense>
    ) : (
      <DemoMap catalog={catalog} route={selected ?? null} origin={originC} destination={destC} selectedStopId={stop?.stopId} onStop={(s) => setStop(s)} />
    );

  let panel: React.ReactNode;
  if (stop) panel = <StationPanel key={stop.stopId} stop={stop} onClose={() => setStop(null)} />;
  else if (selected && originC && destC)
    panel = (
      <RouteDetail
        route={selected}
        originLabel={from.label}
        destinationLabel={to.label}
        origin={originC}
        destination={destC}
        onBack={() => setSelected(null)}
        onSave={() => save()}
        onStop={(feedId, stopId, name) => setStop({ feedId, stopId, name })}
      />
    );
  else
    panel = (
      <div className={classes.panel}>
        <div className={classes.search}>
          <div className={classes.ends}>
            <PlaceInput label={t('explore.from')} placeholder={t('explore.fromPlaceholder')} value={from.label} onChange={(label, place) => setFrom({ label, place })} />
            <PlaceInput label={t('explore.to')} placeholder={t('explore.toPlaceholder')} value={to.label} onChange={(label, place) => setTo({ label, place })} />
          </div>
          <div className={classes.endActions}>
            <Tooltip label={t('explore.useLocation')}>
              <ActionIcon size={36} aria-label={t('explore.useLocation')} onClick={() => setLocAsk(true)}>
                <Crosshair size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('explore.swap')}>
              <ActionIcon size={36} aria-label={t('explore.swap')} onClick={() => { setFrom(to); setTo(from); }}>
                <ArrowUpDown size={18} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
        {locMsg && <p className={classes.fine} role="status">{locMsg}</p>}
        {linkedEvent && target && <p className={classes.fine}>{t('explore.forEvent', { title: linkedEvent.title, time: formatClock(target, fmt) })}</p>}
        <SegmentedControl
          fullWidth
          size="xs"
          value={timeMode}
          onChange={(v) => setTimeMode(v as TimeMode)}
          data={(['now', 'departAt', 'arriveBy'] as const).map((k) => ({ value: k, label: t(`explore.time.${k}`) }))}
          aria-label={t('explore.when')}
        />
        {timeMode !== 'now' && (
          <Group grow mt={8} align="flex-start">
            <DateField label={t('event.date')} value={date} onChange={setDate} />
            <TimeField label={timeMode === 'arriveBy' ? t('journey.arriveBy') : t('journey.departs')} value={time} onChange={setTime} />
          </Group>
        )}
        <div className={classes.modes} role="radiogroup" aria-label={t('explore.modes')}>
          {(['best', 'transit', 'walk', 'car', 'bike'] as const).map((m) => {
            const Icon = m === 'best' ? Sparkles : m === 'transit' ? TrainFront : m === 'walk' ? Footprints : m === 'car' ? Car : Bike;
            return (
              <UnstyledButton key={m} role="radio" aria-checked={filter === m} className={classes.modeBtn} data-active={filter === m || undefined} onClick={() => setFilter(m)}>
                <Icon size={16} aria-hidden />
                <span>{t(`mode.${m}`)}</span>
              </UnstyledButton>
            );
          })}
        </div>

        {!ready && (
          <div className={classes.intro}>
            <Mascot state="rest" size={72} />
            <p>{t('explore.intro')}</p>
            <p className={classes.fine}>{t('explore.introHint')}</p>
          </div>
        )}
        {ready && loading && (
          <div className={classes.center}>
            <Loader size="sm" />
          </div>
        )}
        {ready && error && (
          <div className={classes.empty}>
            <p>{t(`errors.api.${error.code}`)}</p>
            {error.retryable && <Button size="xs" variant="default" onClick={() => setRetry((n) => n + 1)}>{t('common.retry')}</Button>}
          </div>
        )}
        {ready && !loading && result && (
          <>
            {result.routes.length === 0 ? (
              <div className={classes.empty}>
                <Mascot state="concern" size={64} />
                <p>{t('explore.noRoute')}</p>
                <Button variant="default" leftSection={<Footprints size={16} />} onClick={() => ui.openEditor({ kind: 'journey', ...(linkedEvent ? { eventId: linkedEvent.id } : {}), prefill: { origin: from.label, destination: to.label } })}>
                  {t('journey.addManual')}
                </Button>
              </div>
            ) : (
              <ul className={classes.routes}>
                {result.routes.map((r) => {
                  const late = lateBy(r);
                  return (
                    <li key={r.id}>
                      <UnstyledButton className={classes.routeCard} onClick={() => setSelected(r)}>
                        <span className={classes.routeTop}>
                          <strong>{dur(r.durationSeconds)}</strong>
                          <span className={classes.routeTimes}>
                            {formatClock(r.departureAt, fmt)} – {formatClock(r.arrivalAt, fmt)}
                          </span>
                          <ChevronRight size={16} className={classes.chev} aria-hidden />
                        </span>
                        <span className={classes.legChips}>
                          {r.legs
                            .filter((l) => l.mode !== 'wait')
                            .map((l) => {
                              const Icon = LEG_ICON[l.mode];
                              return (
                                <span key={l.id} className={classes.legChip} style={l.routeColor ? { background: l.routeColor, color: '#fff' } : undefined}>
                                  <Icon size={13} aria-hidden />
                                  {l.routeId ?? (l.durationSeconds && l.mode === 'walk' ? Math.max(1, Math.round(l.durationSeconds / 60)) : '')}
                                </span>
                              );
                            })}
                        </span>
                        <span className={classes.routeMeta}>
                          {t(`mode.${r.mode}`)}
                          {r.transfers ? ` · ${t('explore.transfers', { count: r.transfers })}` : ''}
                          {r.walkingMeters && r.mode !== 'walk' ? ` · ${t('explore.walkM', { m: r.walkingMeters })}` : ''}
                          <SourceBadge kind={routeSourceKind(r)} />
                        </span>
                        {target && late > 0 && <span className={classes.late}>{t('explore.lateBy', { count: late })}</span>}
                      </UnstyledButton>
                    </li>
                  );
                })}
              </ul>
            )}
            {result.errors.length > 0 && (
              <ul className={classes.notes}>
                {result.errors.map((e) => (
                  <li key={e.mode}>{t('explore.modeError', { mode: t(`mode.${e.mode}`), reason: t(`errors.api.${e.code}`, { defaultValue: e.code }) })}</li>
                ))}
              </ul>
            )}
            {result.routes.length > 0 && (
              <Button variant="subtle" color="gray" size="compact-sm" leftSection={<Footprints size={14} />} onClick={() => ui.openEditor({ kind: 'journey', ...(linkedEvent ? { eventId: linkedEvent.id } : {}), prefill: { origin: from.label, destination: to.label } })}>
                {t('explore.ownTravel')}
              </Button>
            )}
          </>
        )}
      </div>
    );

  return (
    <div className={classes.wrap} data-mobile={mobile || undefined}>
      <section className={classes.side} aria-label={t('nav.explore')}>
        {panel}
      </section>
      <section className={classes.mapArea} aria-hidden={false}>
        {map}
      </section>

      <Modal opened={locAsk} onClose={() => setLocAsk(false)} title={t('explore.useLocation')} size="sm" zIndex={2000}>
        <Stack gap="md">
          <p className={classes.p}>{t('explore.locExplain')}</p>
          <Group justify="flex-end" gap={8}>
            <Button variant="default" onClick={() => setLocAsk(false)}>
              {t('common.notNow')}
            </Button>
            <Button onClick={useMyLocation}>{t('explore.locAllow')}</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={!!conflicts} onClose={() => setConflicts(null)} title={t('explore.conflictTitle')} size="sm" zIndex={2000}>
        <Stack gap="md">
          <p className={classes.p}>{t('event.conflictsWith', { titles: (conflicts ?? []).slice(0, 3).map((c) => c.title).join(', '), count: conflicts?.length ?? 0 })}</p>
          <Group justify="flex-end" gap={8}>
            <Button variant="default" onClick={() => setConflicts(null)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => save(true)}>{t('explore.saveAnyway')}</Button>
          </Group>
        </Stack>
      </Modal>
    </div>
  );
}
