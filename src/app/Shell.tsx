import { lazy, Suspense, useEffect } from 'react';
import { ActionIcon, Button, Loader, Tooltip, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { CalendarDays, Compass, Plus, Settings, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BRAND } from './brand';
import { navigate, useRoute, type Destination } from './router';
import { useUi } from './ui';
import { useStore } from './store';
import { Mascot } from '@/components/Mascot';
import { NextView } from '@/features/next/NextView';
import { EditorHost } from '@/features/plan/EditorHost';
import { AddMenu } from '@/features/plan/AddMenu';
import { SettingsDialog } from '@/features/settings/SettingsDialog';
import classes from './Shell.module.css';

const PlanView = lazy(() => import('@/features/plan/PlanView'));
const ExploreView = lazy(() => import('@/features/explore/ExploreView'));
const AssistantPanel = lazy(() => import('@/features/assistant/AssistantPanel'));

const NAV: { dest: Destination; icon: typeof Sun }[] = [
  { dest: 'next', icon: Sun },
  { dest: 'plan', icon: CalendarDays },
  { dest: 'explore', icon: Compass },
];

export function Shell() {
  const { t } = useTranslation();
  const { dest } = useRoute();
  const ui = useUi();
  const { recovered } = useStore();
  const desktop = useMediaQuery('(min-width: 62em)', true, { getInitialValueInEffect: false });

  useEffect(() => {
    document.title = `${t(`nav.${dest}`)} · ${BRAND.name}`;
  }, [dest, t]);

  return (
    <div className={classes.app}>
      <a href="#main" className={classes.skip}>
        {t('a11y.skipToContent')}
      </a>
      <header className={classes.topbar}>
        <div className={classes.brand}>
          <Mascot state="ready" size={28} />
          <span className={classes.wordmark}>{BRAND.name}</span>
        </div>
        {desktop && (
          <nav className={classes.tabs} aria-label={t('a11y.primaryNav')}>
            {NAV.map(({ dest: d, icon: Icon }) => (
              <UnstyledButton key={d} className={classes.tab} data-active={dest === d || undefined} aria-current={dest === d ? 'page' : undefined} onClick={() => navigate(d)}>
                <Icon size={17} strokeWidth={1.9} aria-hidden />
                <span>{t(`nav.${d}`)}</span>
              </UnstyledButton>
            ))}
          </nav>
        )}
        <div className={classes.actions}>
          {desktop ? (
            <>
              <Button variant="default" leftSection={<Plus size={16} />} onClick={() => ui.setAddMenuOpen(true)}>
                {t('common.add')}
              </Button>
              <Button variant="subtle" color="gray" className={classes.tapirBtn} leftSection={<Mascot state="ready" size={22} />} onClick={() => ui.openAssistant()}>
                {t('assistant.open')}
              </Button>
            </>
          ) : (
            <>
              <ActionIcon size={44} aria-label={t('assistant.open')} onClick={() => ui.openAssistant()}>
                <Mascot state="ready" size={28} />
              </ActionIcon>
              <ActionIcon size={44} aria-label={t('common.add')} onClick={() => ui.setAddMenuOpen(true)}>
                <Plus size={22} />
              </ActionIcon>
            </>
          )}
          <Tooltip label={t('settings.title')}>
            <ActionIcon size={desktop ? 36 : 44} aria-label={t('settings.title')} onClick={() => ui.setSettingsOpen(true)}>
              <Settings size={19} strokeWidth={1.9} />
            </ActionIcon>
          </Tooltip>
        </div>
      </header>

      {recovered && <div className={classes.banner} role="status">{t('errors.storageRecovered')}</div>}

      <main id="main" className={classes.main} tabIndex={-1}>
        <Suspense fallback={<div className={classes.loading}><Loader size="sm" /></div>}>
          {dest === 'next' && <NextView />}
          {dest === 'plan' && <PlanView />}
          {dest === 'explore' && <ExploreView />}
        </Suspense>
      </main>

      {!desktop && (
        <nav className={classes.bottomnav} aria-label={t('a11y.primaryNav')}>
          {NAV.map(({ dest: d, icon: Icon }) => (
            <UnstyledButton key={d} className={classes.bottomItem} data-active={dest === d || undefined} aria-current={dest === d ? 'page' : undefined} onClick={() => navigate(d)}>
              <Icon size={22} strokeWidth={dest === d ? 2.2 : 1.8} aria-hidden />
              <span>{t(`nav.${d}`)}</span>
            </UnstyledButton>
          ))}
        </nav>
      )}

      <AddMenu />
      <EditorHost />
      <SettingsDialog />
      {ui.assistantOpen && (
        <Suspense fallback={null}>
          <AssistantPanel />
        </Suspense>
      )}
    </div>
  );
}
