import { useEffect, useState } from 'react';
import { ActionIcon, Button, Group } from '@mantine/core';
import { ArrowLeft, Bike, Bus, Car, CloudRain, Footprints, Repeat, TrainFront, Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Leg, RouteEstimate, TravelPrediction, WeatherResult, Coordinates } from '@shared/contracts';
import { formatClock, formatDuration } from '@shared/domain';
import { useStore } from '@/app/store';
import { api } from '@/data/api';
import { SourceBadge } from '@/components/SourceBadge';
import classes from './Explore.module.css';

export const LEG_ICON: Record<Leg['mode'], typeof Bus> = { walk: Footprints, bus: Bus, rail: TrainFront, car: Car, bike: Bike, wait: Clock, transfer: Repeat };

export function routeSourceKind(r: RouteEstimate) {
  if (r.source === 'fixture') return 'demo' as const;
  if (r.mode === 'car' && r.trafficBasis === 'historical') return 'historical' as const;
  return 'estimated' as const;
}

/** Route detail: ordered legs, honest basis labels, weather + travel-time context, save to plan. */
export function RouteDetail({
  route,
  originLabel,
  destinationLabel,
  origin,
  destination,
  onBack,
  onSave,
  onStop,
}: {
  route: RouteEstimate;
  originLabel: string;
  destinationLabel: string;
  origin: Coordinates;
  destination: Coordinates;
  onBack: () => void;
  onSave: () => void;
  onStop: (feedId: string, stopId: string, name: string) => void;
}) {
  const { t } = useTranslation();
  const { fmt } = useStore();
  const [weather, setWeather] = useState<WeatherResult | null>(null);
  const [prediction, setPrediction] = useState<TravelPrediction | null>(null);
  const [tracking, setTracking] = useState<number | null>(null);
  const dur = (sec: number) => formatDuration(sec, { h: t('time.h'), min: t('time.min') });

  useEffect(() => {
    const ctrl = new AbortController();
    api()
      .weather({ coordinates: destination, at: route.arrivalAt, timezone: route.timezone }, ctrl.signal)
      .then((r) => r.ok && setWeather(r.data));
    if (route.mode === 'car' || route.mode === 'walk' || route.mode === 'bike') {
      const base = Date.parse(route.departureAt);
      const timestamps = [-30, 0, 30, 60].map((m) => new Date(base + m * 60000).toISOString());
      api()
        .predictTravel({ origin, destination, timestamps, profile: route.mode, timezone: route.timezone }, ctrl.signal)
        .then((r) => r.ok && setPrediction(r.data));
    } else setPrediction(null);
    return () => ctrl.abort();
  }, [route, origin, destination]);

  const label = (s: string) => (s === 'origin' ? originLabel : s === 'destination' ? destinationLabel : s);
  const legText = (l: Leg) => {
    switch (l.mode) {
      case 'walk':
        return t('leg.walk', { to: label(l.toLabel), distance: l.distanceMeters ? Math.round(l.distanceMeters) : 0 });
      case 'wait':
        return t('leg.wait', { at: label(l.fromLabel) });
      case 'transfer':
        return t('leg.transfer', { at: label(l.fromLabel) });
      case 'rail':
      case 'bus':
        return t('leg.ride', { route: l.routeLabel ?? '', to: label(l.toLabel), count: l.stopCount ?? 0 });
      default:
        return t(`leg.${l.mode}`, { to: label(l.toLabel) });
    }
  };

  return (
    <div className={classes.panel}>
      <div className={classes.panelHead}>
        <ActionIcon aria-label={t('common.back')} onClick={onBack}>
          <ArrowLeft size={18} />
        </ActionIcon>
        <div className={classes.panelTitle}>
          <strong>
            {formatClock(route.departureAt, fmt)} – {formatClock(route.arrivalAt, fmt)}
          </strong>
          <span>
            {dur(route.durationSeconds)} · {t(`mode.${route.mode}`)}
          </span>
        </div>
        <SourceBadge kind={routeSourceKind(route)} />
      </div>

      {route.warnings.length > 0 && (
        <ul className={classes.notes}>
          {route.warnings.map((w) => (
            <li key={w}>{t(`routeWarning.${w}`, { defaultValue: w })}</li>
          ))}
        </ul>
      )}

      <ol className={classes.legs}>
        {route.legs.map((l, i) => {
          const Icon = LEG_ICON[l.mode];
          const active = tracking === i;
          return (
            <li key={l.id} className={classes.leg} data-active={active || undefined} data-done={(tracking !== null && i < tracking) || undefined}>
              <span className={classes.legIcon} style={l.routeColor ? { background: l.routeColor, color: '#fff' } : undefined}>
                <Icon size={15} aria-hidden />
              </span>
              <span className={classes.legBody}>
                <span className={classes.legText}>{legText(l)}</span>
                <span className={classes.legMeta}>
                  {l.startAt && formatClock(l.startAt, fmt)}
                  {l.durationSeconds ? ` · ${dur(l.durationSeconds)}` : ''}
                  {l.direction ? ` · ${l.direction}` : ''}
                  {(l.mode === 'rail' || l.mode === 'bus' || l.mode === 'wait') && <> · <SourceBadge kind={l.timeBasis === 'unavailable' ? 'unavailable' : l.timeBasis} /></>}
                </span>
                {l.fromStopId && l.feedId && (
                  <button type="button" className={classes.linkBtn} onClick={() => onStop(l.feedId!, l.fromStopId!, l.fromLabel)}>
                    {t('explore.departuresAt', { name: l.fromLabel })}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ol>

      <div className={classes.context}>
        {weather?.status === 'ok' && (
          <p className={classes.contextRow}>
            <CloudRain size={16} aria-hidden />
            {t(`weather.${weather.conditionCode}`)} · {Math.round(weather.temperatureC)}°C
            {weather.precipitationProbability !== undefined && <> · {t('weather.rainChance', { p: weather.precipitationProbability })}</>}
            <SourceBadge kind={weather.source === 'fixture' ? 'demo' : 'estimated'} />
          </p>
        )}
        {weather?.status === 'ok' && weather.source !== 'fixture' && (
          // Open-Meteo data is CC BY 4.0: attribution is required wherever it is shown
          <p className={classes.fine}>
            <a className={classes.attribution} href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
              {t('weather.attribution')}
            </a>
          </p>
        )}
        {weather?.status === 'outsideHorizon' && <p className={classes.fine}>{t('weather.outsideHorizon')}</p>}
        {prediction && prediction.basis === 'historical' && (
          <div>
            <p className={classes.fine}>{t('explore.predictionTitle')}</p>
            <div className={classes.predict}>
              {prediction.samples.map((s) => (
                <span key={s.at} className={classes.predictCell}>
                  <span>{formatClock(s.at, fmt)}</span>
                  <strong>{s.durationSeconds ? dur(s.durationSeconds) : '—'}</strong>
                </span>
              ))}
            </div>
            <p className={classes.fine}>{t('explore.predictionNote')}</p>
          </div>
        )}
      </div>

      <Group gap={8} mt="md" className={classes.stickyActions}>
        <Button onClick={onSave}>{t('explore.saveToPlan')}</Button>
        {tracking === null ? (
          <Button variant="default" onClick={() => setTracking(0)}>
            {t('explore.startJourney')}
          </Button>
        ) : (
          <>
            <Button variant="default" onClick={() => setTracking((n) => (n === null || n + 1 >= route.legs.length ? null : n + 1))}>
              {tracking + 1 >= route.legs.length ? t('explore.finishJourney') : t('explore.nextStep')}
            </Button>
            <Button variant="subtle" color="gray" onClick={() => setTracking(null)}>
              {t('explore.stopJourney')}
            </Button>
          </>
        )}
      </Group>
      {tracking !== null && <p className={classes.fine}>{t('explore.trackerNote')}</p>}
    </div>
  );
}
