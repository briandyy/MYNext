import { useTranslation } from 'react-i18next';
import type { StopDeparture } from '@shared/contracts';
import { departureView, formatClock, localDateOf } from '@shared/domain';
import { useStore } from '@/app/store';
import { SourceBadge } from './SourceBadge';
import classes from './DepartureTime.module.css';

/**
 * Large relative minutes + small AM/PM clock from the SAME instant + basis label (PRD §9.2).
 * Frequency → interval only. Stale/unavailable → no countdown.
 */
export function DepartureTime({ departure }: { departure: StopDeparture }) {
  const { t } = useTranslation();
  const { nowMs, fmt } = useStore();
  const v = departureView(departure, nowMs, localDateOf(nowMs, fmt.timezone));
  switch (v.kind) {
    case 'timed':
      return (
        <div className={classes.root} aria-label={t('departure.aria', { minutes: v.minutes, clock: formatClock(v.instant, fmt), basis: t(`source.${v.basis}`) })}>
          {v.relative === 'countdown' ? (
            <>
              <span className={classes.big}>{v.minutes === 0 ? t('departure.now') : t('departure.min', { count: v.minutes })}</span>
              <span className={classes.clock}>{formatClock(v.instant, fmt)}</span>
            </>
          ) : (
            <span className={classes.big}>{formatClock(v.instant, fmt)}</span>
          )}
          <SourceBadge kind={v.basis} />
        </div>
      );
    case 'departed':
      return (
        <div className={classes.root}>
          <span className={classes.muted}>{t('departure.departed')}</span>
          <span className={classes.clock}>{formatClock(v.instant, fmt)}</span>
        </div>
      );
    case 'frequency':
      return (
        <div className={classes.root}>
          <span className={classes.freq}>{v.minMinutes === v.maxMinutes ? t('departure.every', { min: v.minMinutes }) : t('departure.everyRange', { min: v.minMinutes, max: v.maxMinutes })}</span>
          <SourceBadge kind="frequency" />
        </div>
      );
    case 'stale':
      return (
        <div className={classes.root}>
          <span className={classes.muted}>{t('departure.staleShort')}</span>
          <SourceBadge kind="stale" />
        </div>
      );
    case 'unavailable':
      return (
        <div className={classes.root}>
          <span className={classes.muted}>{t('departure.unavailableShort')}</span>
        </div>
      );
  }
}
