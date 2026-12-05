import { useTranslation } from 'react-i18next';
import classes from './SourceBadge.module.css';

/** Provenance label. Every external datum shows its basis; fixtures always say "Demo data". */
export type SourceKind = 'demo' | 'manual' | 'local' | 'live' | 'estimated' | 'scheduled' | 'frequency' | 'unavailable' | 'stale' | 'historical' | 'demoAssistant' | 'demoExtraction';

export function SourceBadge({ kind, title }: { kind: SourceKind; title?: string }) {
  const { t } = useTranslation();
  return (
    <span className={classes.badge} data-kind={kind} title={title}>
      {t(`source.${kind}`)}
    </span>
  );
}
