import { usePhone } from '@/app/useBreakpoint';
import { useMemo, useRef, useState } from 'react';
import { Button, Collapse, Group, Modal, NumberInput, SegmentedControl, Select, Stack, Switch, Text, UnstyledButton, useMantineColorScheme } from '@mantine/core';
import { ChevronDown, Download, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CONTRACT_VERSION, SCHEMA_REVISION } from '@shared/contracts';
import { newId } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import { changeLanguage, getManifest } from '@/app/i18n';
import { BRAND } from '@/app/brand';
import { api } from '@/data/api';
import { clearSampleActions, deleteAllLocalData, exportBackup, hasSampleData, parseBackup, sampleActions } from '@/data/storage';
import { TimeField } from '../plan/formParts';
import classes from './Settings.module.css';

export function SettingsDialog() {
  const { t, i18n } = useTranslation();
  const ui = useUi();
  const { ws, setPreferences, commit, replaceWorkspace } = useStore();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const mobile = usePhone();
  const [advanced, setAdvanced] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const prefs = ws.preferences;
  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
    } catch {
      return [prefs.timezone, 'Asia/Kuala_Lumpur', 'UTC'];
    }
  }, [prefs.timezone]);

  const setAppearance = (v: string) => {
    const scheme = v === 'system' ? 'auto' : (v as 'light' | 'dark');
    setColorScheme(scheme);
    setPreferences({ appearance: v as 'light' | 'dark' | 'system' });
  };

  return (
    <Modal opened={ui.settingsOpen} onClose={() => ui.setSettingsOpen(false)} title={t('settings.title')} size="lg" fullScreen={mobile} zIndex={2200}>
      <Stack gap="xl">
        <section className={classes.section}>
          <h3 className={classes.h}>{t('settings.appearance')}</h3>
          <SegmentedControl
            fullWidth
            value={colorScheme === 'auto' ? 'system' : colorScheme}
            onChange={setAppearance}
            data={[
              { value: 'light', label: t('settings.light') },
              { value: 'dark', label: t('settings.dark') },
              { value: 'system', label: t('settings.system') },
            ]}
            aria-label={t('settings.appearance')}
          />
        </section>

        <section className={classes.section}>
          <h3 className={classes.h}>{t('settings.language')}</h3>
          <Select
            value={i18n.language}
            onChange={async (v) => {
              if (!v) return;
              await changeLanguage(v);
              setPreferences({ locale: v });
            }}
            data={getManifest().locales.map((l) => ({ value: l.id, label: l.label }))}
            allowDeselect={false}
            aria-label={t('settings.language')}
            comboboxProps={{ withinPortal: true }}
          />
        </section>

        <section className={classes.section}>
          <h3 className={classes.h}>{t('settings.planning')}</h3>
          <Group grow align="flex-start">
            <TimeField label={t('settings.dayStart')} value={prefs.availability.dayStart} onChange={(v) => setPreferences({ availability: { ...prefs.availability, dayStart: v } })} />
            <TimeField label={t('settings.dayEnd')} value={prefs.availability.dayEnd} onChange={(v) => setPreferences({ availability: { ...prefs.availability, dayEnd: v } })} />
          </Group>
          <Group grow mt="sm" align="flex-start">
            <NumberInput label={t('settings.restBetween')} min={0} max={120} step={5} value={prefs.availability.restMinutesBetween} onChange={(n) => setPreferences({ availability: { ...prefs.availability, restMinutesBetween: Number(n) || 0 } })} suffix={` ${t('time.min')}`} />
            <NumberInput label={t('settings.arrivalBuffer')} description={t('settings.arrivalBufferHint')} min={0} max={120} step={5} value={prefs.arrivalBufferMinutes} onChange={(n) => setPreferences({ arrivalBufferMinutes: Number(n) || 0 })} suffix={` ${t('time.min')}`} />
          </Group>
        </section>

        <section className={classes.section}>
          <UnstyledButton className={classes.more} onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced}>
            <ChevronDown size={16} style={{ transform: advanced ? 'rotate(180deg)' : undefined }} aria-hidden />
            {t('settings.advanced')}
          </UnstyledButton>
          <Collapse expanded={advanced}>
            <Stack gap="md" mt="sm">
              <Select label={t('settings.timezone')} description={t('settings.timezoneHint')} searchable value={prefs.timezone} onChange={(v) => v && setPreferences({ timezone: v })} data={zones} comboboxProps={{ withinPortal: true }} />
              <NumberInput label={t('settings.maxWalk')} min={100} max={20000} step={100} value={prefs.maxWalkMeters ?? 1200} onChange={(n) => setPreferences({ maxWalkMeters: Number(n) || 1200 })} suffix=" m" />
              <Select
                label={t('plan.strategy')}
                value={prefs.strategy}
                onChange={(v) => v && setPreferences({ strategy: v as typeof prefs.strategy })}
                data={(['balanced', 'importance', 'urgency', 'efficiency', 'recovery'] as const).map((k) => ({ value: k, label: t(`strategy.${k}.label`) }))}
                allowDeselect={false}
                comboboxProps={{ withinPortal: true }}
              />
              <Switch checked={prefs.autoApply} onChange={(e) => setPreferences({ autoApply: e.currentTarget.checked })} label={t('settings.autoApply')} description={t('settings.autoApplyHint')} />
            </Stack>
          </Collapse>
        </section>

        <section className={classes.section}>
          <h3 className={classes.h}>{t('settings.data')}</h3>
          <p className={classes.p}>{t('settings.privacy')}</p>
          <Group gap={8} mt="sm">
            <Button
              variant="default"
              leftSection={<Download size={16} />}
              onClick={() => {
                const url = URL.createObjectURL(exportBackup(ws));
                const a = document.createElement('a');
                a.href = url;
                a.download = `mynext-backup-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              {t('settings.export')}
            </Button>
            <Button variant="default" leftSection={<Upload size={16} />} onClick={() => fileRef.current?.click()}>
              {t('settings.restore')}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (!f) return;
                try {
                  if (f.size > 5 * 1024 * 1024) throw new Error('too large');
                  replaceWorkspace(parseBackup(await f.text()));
                  setRestoreError(null);
                } catch {
                  setRestoreError(t('settings.restoreFailed'));
                }
              }}
            />
          </Group>
          {restoreError && <Text c="red" size="sm" mt={6}>{restoreError}</Text>}
          <Group gap={8} mt="sm">
            {hasSampleData(ws) ? (
              <Button variant="subtle" color="gray" onClick={() => commit([clearSampleActions(ws)], { message: t('toast.sampleCleared') })}>
                {t('settings.clearExample')}
              </Button>
            ) : (
              <Button variant="subtle" color="gray" onClick={() => commit(sampleActions(ws, new Date().toISOString(), newId), { message: t('toast.sampleLoaded') })}>
                {t('next.tryExample')}
              </Button>
            )}
            {!confirmDelete ? (
              <Button variant="subtle" color="red" onClick={() => setConfirmDelete(true)}>
                {t('settings.deleteAll')}
              </Button>
            ) : (
              <Group gap={6}>
                <Text size="sm">{t('settings.deleteConfirm')}</Text>
                <Button size="xs" color="red" onClick={() => { deleteAllLocalData(); window.location.reload(); }}>
                  {t('settings.deleteYes')}
                </Button>
                <Button size="xs" variant="default" onClick={() => setConfirmDelete(false)}>
                  {t('common.cancel')}
                </Button>
              </Group>
            )}
          </Group>
        </section>

        <section className={classes.section}>
          <h3 className={classes.h}>{t('settings.about')}</h3>
          <p className={classes.p}>
            {BRAND.name} — {t('brand.tagline')}
          </p>
          <p className={classes.small}>
            {t('settings.dataMode', { mode: api().mode === 'fixture' ? t('settings.modeFixture') : t('settings.modeLive') })} · API {CONTRACT_VERSION} · {SCHEMA_REVISION}
          </p>
          <p className={classes.small}>{t('settings.workingTitle')}</p>
        </section>
      </Stack>
    </Modal>
  );
}
