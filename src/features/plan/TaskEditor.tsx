import { usePhone } from '@/app/useBreakpoint';
import { useState } from 'react';
import { ActionIcon, Button, Collapse, Group, Modal, NumberInput, SegmentedControl, Stack, Textarea, TextInput, UnstyledButton } from '@mantine/core';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Task } from '@shared/contracts';
import { localDateOf, localTimeOf, newId, zonedToInstant } from '@shared/domain';
import { useStore } from '@/app/store';
import { DateField, TimeField } from './formParts';
import classes from './Editor.module.css';

const DURATIONS = [15, 30, 60, 90, 120, 180];

export function TaskEditor({ task, prefill, onClose }: { task?: Task; prefill?: { title?: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const { ws, commit } = useStore();
  const tz = ws.preferences.timezone;
  const mobile = usePhone();
  const [title, setTitle] = useState(task?.title ?? prefill?.title ?? '');
  const [dueDate, setDueDate] = useState<string | null>(task?.dueDate ?? (task?.dueAt ? localDateOf(task.dueAt, tz) : null));
  const [dueTime, setDueTime] = useState<string>(task?.dueAt ? localTimeOf(task.dueAt, tz) : '');
  const [estimate, setEstimate] = useState<number | null>(task?.estimateMinutes ?? null);
  const [done, setDone] = useState<number>(task?.completedMinutes ?? 0);
  const [importance, setImportance] = useState<Task['importance']>(task?.importance ?? 'normal');
  const [minChunk, setMinChunk] = useState<number | null>(task?.minChunkMinutes ?? null);
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [rubric, setRubric] = useState(task?.rubric ?? []);
  const [more, setMore] = useState(!!(task?.rubric?.length || task?.minChunkMinutes || task?.notes || task?.completedMinutes));
  const [error, setError] = useState<string | null>(null);
  const [estError, setEstError] = useState<string | null>(null);

  const totalWeight = rubric.reduce((s, r) => s + r.weight, 0);

  function save() {
    if (!title.trim()) return setError(t('errors.form.titleRequired'));
    if (estimate !== null && done > estimate) return setEstError(t('errors.form.doneExceedsEstimate'));
    const next: Task = {
      id: task?.id ?? newId('tsk'),
      title: title.trim(),
      completedMinutes: done,
      importance,
      status: task?.status ?? 'open',
      origin: task?.origin ?? 'user',
      ...(dueDate ? (dueTime ? { dueAt: zonedToInstant(dueDate, dueTime, tz) } : { dueDate }) : {}),
      ...(estimate ? { estimateMinutes: estimate } : {}),
      ...(minChunk ? { minChunkMinutes: minChunk } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      ...(rubric.length ? { rubric: rubric.filter((r) => r.criterion.trim()).map((r) => ({ ...r, criterion: r.criterion.trim() })) } : {}),
      ...(task?.dependencies ? { dependencies: task.dependencies } : {}),
    };
    const r = task
      ? commit([{ type: 'UPDATE_TASK', taskId: task.id, patch: { ...next, dueAt: next.dueAt, dueDate: next.dueDate, estimateMinutes: next.estimateMinutes } }], { message: t('toast.taskUpdated') })
      : commit([{ type: 'CREATE_TASK', task: next }], { message: t('toast.taskAdded') });
    if (r.ok) onClose();
  }

  return (
    <Modal opened onClose={onClose} title={task ? t('task.editTitle') : t('task.newTitle')} size="md" fullScreen={mobile} zIndex={2000}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Stack gap="md">
          <TextInput label={t('task.title')} value={title} onChange={(e) => { setTitle(e.currentTarget.value); setError(null); }} error={error} data-autofocus required maxLength={200} />
          <Group grow align="flex-start">
            <DateField label={t('task.dueDate')} value={dueDate} onChange={setDueDate} />
            {dueDate && <TimeField label={t('task.dueTimeOptional')} value={dueTime || '17:00'} onChange={setDueTime} />}
          </Group>
          <div>
            <p className={classes.label}>{t('task.howLong')}</p>
            <Group gap={6}>
              {DURATIONS.map((d) => (
                <UnstyledButton key={d} className={classes.pill} data-active={estimate === d || undefined} onClick={() => setEstimate(estimate === d ? null : d)} aria-pressed={estimate === d}>
                  {d < 60 ? t('time.minShort', { count: d }) : t('time.hShort', { count: d / 60 })}
                </UnstyledButton>
              ))}
              <NumberInput aria-label={t('task.customMinutes')} placeholder={t('task.customMinutes')} min={5} max={6000} step={15} value={estimate ?? ''} onChange={(n) => { setEstimate(n === '' ? null : Number(n)); setEstError(null); }} w={130} error={estError} />
            </Group>
          </div>
          <div>
            <p className={classes.label}>{t('task.importance.label')}</p>
            <SegmentedControl
              fullWidth
              value={importance}
              onChange={(v) => setImportance(v as Task['importance'])}
              data={(['low', 'normal', 'high'] as const).map((k) => ({ value: k, label: t(`task.importance.${k}`) }))}
            />
          </div>
          <UnstyledButton className={classes.more} onClick={() => setMore((m) => !m)} aria-expanded={more}>
            <ChevronDown size={16} style={{ transform: more ? 'rotate(180deg)' : undefined, transition: 'transform 160ms' }} aria-hidden />
            {t('common.moreOptions')}
          </UnstyledButton>
          <Collapse expanded={more}>
            <Stack gap="md">
              <Group grow>
                <NumberInput label={t('task.doneSoFar')} min={0} max={estimate ?? 100000} step={15} value={done} onChange={(n) => setDone(Number(n) || 0)} suffix={` ${t('time.min')}`} />
                <NumberInput label={t('task.minChunk')} min={15} max={240} step={15} value={minChunk ?? ''} onChange={(n) => setMinChunk(n === '' ? null : Number(n))} suffix={` ${t('time.min')}`} />
              </Group>
              <div>
                <p className={classes.label}>{t('task.rubric.title')}</p>
                <p className={classes.hint}>{t('task.rubric.hint')}</p>
                <Stack gap={6} mt={6}>
                  {rubric.map((r, i) => (
                    <Group key={i} gap={6} wrap="nowrap">
                      <TextInput aria-label={t('task.rubric.criterion')} placeholder={t('task.rubric.criterion')} value={r.criterion} onChange={(e) => setRubric(rubric.map((x, j) => (j === i ? { ...x, criterion: e.currentTarget.value } : x)))} style={{ flex: 1 }} maxLength={120} />
                      <NumberInput aria-label={t('task.rubric.weight')} value={r.weight} min={0} max={100} suffix="%" w={90} onChange={(n) => setRubric(rubric.map((x, j) => (j === i ? { ...x, weight: Number(n) || 0 } : x)))} />
                      <span className={classes.alloc}>{estimate && totalWeight > 0 ? t('time.minShort', { count: Math.round((estimate * r.weight) / totalWeight) }) : ''}</span>
                      <ActionIcon aria-label={t('common.remove')} onClick={() => setRubric(rubric.filter((_, j) => j !== i))}>
                        <X size={16} />
                      </ActionIcon>
                    </Group>
                  ))}
                  <Button variant="subtle" size="compact-sm" leftSection={<Plus size={14} />} onClick={() => setRubric([...rubric, { criterion: '', weight: 25 }])} style={{ alignSelf: 'flex-start' }}>
                    {t('task.rubric.add')}
                  </Button>
                </Stack>
              </div>
              <Textarea label={t('event.notes')} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} autosize minRows={2} maxLength={500} />
            </Stack>
          </Collapse>
          <Group justify="space-between" mt="sm">
            {task && task.status === 'open' ? (
              <Button variant="subtle" color="red" onClick={() => { const r = commit([{ type: 'CANCEL_TASK', taskId: task.id, confirmed: true }], { message: t('toast.taskRemoved') }); if (r.ok) onClose(); }}>
                {t('task.remove')}
              </Button>
            ) : (
              <span />
            )}
            <Group gap="sm">
              <Button variant="default" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button type="submit">{t('common.save')}</Button>
            </Group>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
