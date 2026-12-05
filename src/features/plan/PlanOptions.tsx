import { useState } from 'react';
import { Button, Radio, Stack } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import type { Strategy } from '@shared/contracts';
import { useStore } from '@/app/store';
import { Mascot } from '@/components/Mascot';
import classes from './PlanView.module.css';

const STRATEGIES: Strategy[] = ['balanced', 'importance', 'urgency', 'efficiency', 'recovery'];

/** Optional, compact strategy choice (PRD §8.1) — Balanced is pre-selected; never a wizard. */
export function PlanOptions({ onRun, onAsk }: { onRun: (s: Strategy) => void; onAsk: () => void }) {
  const { t } = useTranslation();
  const { ws, setPreferences } = useStore();
  const [s, setS] = useState<Strategy>(ws.preferences.strategy);
  return (
    <Stack gap="sm">
      <p className={classes.p}>{t('plan.optionsIntro')}</p>
      <Radio.Group value={s} onChange={(v) => setS(v as Strategy)} aria-label={t('plan.strategy')}>
        <Stack gap={10}>
          {STRATEGIES.map((k) => (
            <Radio key={k} value={k} label={t(`strategy.${k}.label`)} description={t(`strategy.${k}.hint`)} />
          ))}
        </Stack>
      </Radio.Group>
      <Button
        onClick={() => {
          if (s !== ws.preferences.strategy) setPreferences({ strategy: s });
          onRun(s);
        }}
      >
        {t('plan.preview')}
      </Button>
      <Button variant="subtle" color="gray" leftSection={<Mascot state="ready" size={20} />} onClick={onAsk}>
        {t('plan.askTapir')}
      </Button>
      <p className={classes.small}>{t('plan.localNote')}</p>
    </Stack>
  );
}
