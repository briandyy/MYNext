import { useEffect, useRef, useState } from 'react';
import { Autocomplete, Chip, Group, Modal, NumberInput, Select, Stack, Text, UnstyledButton } from '@mantine/core';
import { DatePickerInput, TimePicker } from '@mantine/dates';
import { useTranslation } from 'react-i18next';
import type { Place, PlaceCandidate } from '@shared/contracts';
import { WEEKDAY_CODES, formatLocalDate, type RepeatSpec, type WeekdayCode } from '@shared/domain';
import type { Scope } from '@shared/contracts';
import { useStore } from '@/app/store';
import { api } from '@/data/api';
import classes from './Editor.module.css';

export type { Scope };

/** Date input with Intl labels (no dayjs locale packs). Value: YYYY-MM-DD. */
export function DateField(props: { label: string; value: string | null; onChange: (v: string | null) => void; error?: string; minDate?: string; required?: boolean }) {
  const { fmt, weekStartsOn } = useStore();
  const toDate = (v: string) => `${v.slice(0, 10)}`;
  return (
    <DatePickerInput
      label={props.label}
      value={props.value}
      onChange={(v) => props.onChange(v ? toDate(String(v)) : null)}
      error={props.error}
      required={props.required}
      minDate={props.minDate}
      firstDayOfWeek={weekStartsOn as 0 | 1}
      valueFormatter={({ date }) => (typeof date === 'string' && date ? formatLocalDate(date.slice(0, 10), fmt.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '')}
      monthLabelFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { month: 'long', year: 'numeric' })}
      weekdayFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { weekday: 'narrow' })}
      monthsListFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { month: 'short' })}
      yearsListFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { year: 'numeric' })}
      popoverProps={{ withinPortal: true }}
    />
  );
}

/** 12-hour time input (AM/PM mandatory). Value: HH:mm (24h internal). */
export function TimeField(props: { label: string; value: string; onChange: (v: string) => void; error?: string }) {
  const { t } = useTranslation();
  return (
    <TimePicker
      label={props.label}
      format="12h"
      value={props.value}
      onChange={(v) => v && props.onChange(String(v).slice(0, 5))}
      error={props.error}
      amPmLabels={{ am: t('time.am'), pm: t('time.pm') }}
      withDropdown
      presets={undefined}
    />
  );
}

/** Location field: free text label, optional suggestion with coordinates from the place search adapter. */
export function PlaceInput(props: { label: string; value: string; onChange: (label: string, place?: Place) => void; placeholder?: string }) {
  const { ws } = useStore();
  const [options, setOptions] = useState<PlaceCandidate[]>([]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const q = props.value.trim();
    if (q.length < 2) {
      setOptions([]);
      return;
    }
    const id = setTimeout(async () => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      const res = await api().searchPlaces({ q }, ctrl.signal);
      if (!ctrl.signal.aborted && res.ok) setOptions(res.data);
    }, 250);
    return () => clearTimeout(id);
  }, [props.value]);
  const saved = ws.places.filter((p) => p.storagePolicy === 'user' && p.label.toLowerCase().includes(props.value.toLowerCase())).slice(0, 4);
  const all = [...saved.map((p) => ({ ...p, secondary: undefined as string | undefined })), ...options.filter((o) => !saved.some((s) => s.label === o.label))];
  return (
    <Autocomplete
      label={props.label}
      placeholder={props.placeholder}
      value={props.value}
      onChange={(v) => {
        // Autocomplete fires onChange after onOptionSubmit with the same label: keep the chosen place attached
        const exact = all.find((x) => x.label === v);
        if (exact) {
          const { secondary: _s, ...place } = exact as PlaceCandidate;
          props.onChange(v, { ...place, confirmed: true });
        } else props.onChange(v);
      }}
      data={[...new Set(all.map((p) => p.label))]}
      onOptionSubmit={(v) => {
        const p = all.find((x) => x.label === v);
        if (p) {
          const { secondary: _s, ...place } = p as PlaceCandidate;
          props.onChange(v, { ...place, confirmed: true });
        }
      }}
      comboboxProps={{ withinPortal: true }}
      maxLength={200}
    />
  );
}

export function RepeatFields({ value, onChange, startDate }: { value: RepeatSpec; onChange: (v: RepeatSpec) => void; startDate: string }) {
  const { t } = useTranslation();
  const { fmt } = useStore();
  const end = value.end ?? { type: 'never' as const };
  return (
    <Stack gap="sm">
      <Select
        label={t('repeat.label')}
        value={value.kind}
        onChange={(k) => onChange({ ...value, kind: (k ?? 'none') as RepeatSpec['kind'], ...(k === 'custom' ? { interval: value.interval ?? 2, unit: value.unit ?? 'week' } : {}) })}
        data={(['none', 'daily', 'weekly', 'monthly', 'custom'] as const).map((k) => ({ value: k, label: t(`repeat.${k}`) }))}
        allowDeselect={false}
        comboboxProps={{ withinPortal: true }}
      />
      {value.kind === 'custom' && (
        <Group grow>
          <NumberInput label={t('repeat.every')} min={1} max={99} value={value.interval ?? 2} onChange={(n) => onChange({ ...value, interval: Number(n) || 1 })} />
          <Select
            label={t('repeat.unit')}
            value={value.unit ?? 'week'}
            onChange={(u) => onChange({ ...value, unit: (u ?? 'week') as 'day' | 'week' | 'month' })}
            data={(['day', 'week', 'month'] as const).map((u) => ({ value: u, label: t(`repeat.units.${u}`) }))}
            allowDeselect={false}
            comboboxProps={{ withinPortal: true }}
          />
        </Group>
      )}
      {(value.kind === 'weekly' || (value.kind === 'custom' && value.unit === 'week')) && (
        <div>
          <Text size="sm" fw={500} mb={6}>
            {t('repeat.onDays')}
          </Text>
          <Chip.Group multiple value={value.weekdays ?? []} onChange={(v) => onChange({ ...value, weekdays: v as WeekdayCode[] })}>
            <Group gap={6}>
              {WEEKDAY_CODES.map((c, i) => (
                <Chip key={c} value={c} size="sm" radius="sm" variant="outline">
                  {formatLocalDate(`2026-12-${String(7 + i).padStart(2, '0')}`, fmt.locale, { weekday: 'short' })}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </div>
      )}
      {value.kind !== 'none' && (
        <Group grow align="flex-start">
          <Select
            label={t('repeat.ends')}
            value={end.type}
            onChange={(v) =>
              onChange({ ...value, end: v === 'count' ? { type: 'count', count: 10 } : v === 'until' ? { type: 'until', date: startDate } : { type: 'never' } })
            }
            data={(['never', 'count', 'until'] as const).map((k) => ({ value: k, label: t(`repeat.end.${k}`) }))}
            allowDeselect={false}
            comboboxProps={{ withinPortal: true }}
          />
          {end.type === 'count' && <NumberInput label={t('repeat.times')} min={1} max={500} value={end.count} onChange={(n) => onChange({ ...value, end: { type: 'count', count: Number(n) || 1 } })} />}
          {end.type === 'until' && <DateField label={t('repeat.untilDate')} value={end.date} minDate={startDate} onChange={(d) => d && onChange({ ...value, end: { type: 'until', date: d } })} />}
        </Group>
      )}
    </Stack>
  );
}

/** Explicit recurrence scope before any mutation of a series (PRD §6). */
export function ScopeChooser({ opened, onClose, onPick, action }: { opened: boolean; onClose: () => void; onPick: (s: Scope) => void; action: 'edit' | 'delete' | 'cancel' | 'move' }) {
  const { t } = useTranslation();
  return (
    <Modal opened={opened} onClose={onClose} title={t(`scope.title.${action}`)} size="sm" zIndex={3000}>
      <Stack gap={4}>
        {(['this', 'following', 'all'] as const).map((s) => (
          <UnstyledButton key={s} className={classes.scopeOption} onClick={() => onPick(s)} data-autofocus={s === 'this' || undefined}>
            <span className={classes.scopeTitle}>{t(`scope.${s}`)}</span>
            <span className={classes.scopeHint}>{t(`scope.${s}Hint`)}</span>
          </UnstyledButton>
        ))}
      </Stack>
    </Modal>
  );
}
