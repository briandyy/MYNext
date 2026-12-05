import { usePhone } from '@/app/useBreakpoint';
import { useMemo, useState } from 'react';
import { Button, Checkbox, Drawer, Group, UnstyledButton, Collapse } from '@mantine/core';
import { ChevronDown, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatClock, formatLocalDate, localDateOf, eventsInRange } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import classes from './PlanView.module.css';

/** Task inbox as a contextual drawer (not a navigation destination). Shows remaining, unallocated effort. */
export function TaskDrawer({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { ws, nowMs, fmt, commit } = useStore();
  const ui = useUi();
  const mobile = usePhone();
  const [showDone, setShowDone] = useState(false);
  const planned = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of eventsInRange(ws, new Date(nowMs).toISOString(), new Date(nowMs + 14 * 86400000).toISOString()))
      if (e.kind === 'taskBlock' && e.taskId && e.status === 'planned') m.set(e.taskId, (m.get(e.taskId) ?? 0) + (Date.parse(e.endAt!) - Date.parse(e.startAt!)) / 60000);
    return m;
  }, [ws, nowMs]);
  const open = ws.tasks.filter((x) => x.status === 'open').sort((a, b) => (a.dueAt ?? a.dueDate ?? '9999').localeCompare(b.dueAt ?? b.dueDate ?? '9999'));
  const done = ws.tasks.filter((x) => x.status === 'completed');
  return (
    <Drawer opened={opened} onClose={onClose} position={mobile ? 'bottom' : 'right'} size={mobile ? '85%' : 400} title={t('plan.tasks')} zIndex={1500}>
      <Button variant="light" leftSection={<Plus size={16} />} fullWidth onClick={() => ui.openEditor({ kind: 'task' })} mb="md">
        {t('add.task')}
      </Button>
      {open.length === 0 && <p className={classes.p}>{t('next.noTasks')}</p>}
      <ul className={classes.taskList}>
        {open.map((task) => {
          const remaining = task.estimateMinutes ? Math.max(0, task.estimateMinutes - task.completedMinutes) : null;
          const sched = Math.round(planned.get(task.id) ?? 0);
          const unalloc = remaining !== null ? Math.max(0, remaining - sched) : null;
          return (
            <li key={task.id} className={classes.taskItem}>
              <Checkbox radius="xl" checked={false} aria-label={t('task.markDone', { title: task.title })} onChange={() => commit([{ type: 'MARK_COMPLETE', taskId: task.id }], { message: t('toast.taskDone') })} />
              <UnstyledButton className={classes.taskMain} onClick={() => ui.openEditor({ kind: 'task', task })}>
                <span className={classes.taskTitle}>{task.title}</span>
                <span className={classes.taskMeta}>
                  {task.dueAt
                    ? t('task.dueAt', { when: `${formatLocalDate(localDateOf(task.dueAt, fmt.timezone), fmt.locale, { weekday: 'short', day: 'numeric', month: 'short' })} ${formatClock(task.dueAt, fmt)}` })
                    : task.dueDate
                      ? t('task.due', { date: formatLocalDate(task.dueDate, fmt.locale, { weekday: 'short', day: 'numeric', month: 'short' }) })
                      : t('task.noDue')}
                  {remaining !== null && <> · {t('task.remaining', { count: remaining })}</>}
                  {remaining === null && <> · {t('task.needsEstimate')}</>}
                </span>
                {unalloc !== null && remaining !== null && remaining > 0 && (
                  <span className={classes.bar} aria-label={t('task.scheduledOf', { done: Math.min(sched, remaining), total: remaining })}>
                    <span style={{ width: `${Math.min(100, (Math.min(sched, remaining) / remaining) * 100)}%` }} />
                  </span>
                )}
                {unalloc !== null && unalloc > 0 && <span className={classes.taskMeta}>{t('task.unscheduled', { count: unalloc })}</span>}
              </UnstyledButton>
            </li>
          );
        })}
      </ul>
      {done.length > 0 && (
        <>
          <UnstyledButton className={classes.doneToggle} onClick={() => setShowDone((v) => !v)} aria-expanded={showDone}>
            <ChevronDown size={16} style={{ transform: showDone ? 'rotate(180deg)' : undefined }} aria-hidden /> {t('plan.completed', { count: done.length })}
          </UnstyledButton>
          <Collapse expanded={showDone}>
            <ul className={classes.taskList}>
              {done.map((task) => (
                <li key={task.id} className={classes.taskItem} data-done>
                  <Checkbox radius="xl" checked readOnly aria-label={task.title} />
                  <span className={classes.taskTitle}>{task.title}</span>
                </li>
              ))}
            </ul>
          </Collapse>
        </>
      )}
      <Group mt="lg">
        <Button variant="subtle" size="compact-sm" onClick={() => { onClose(); ui.openAssistant({ prompt: t('assistant.prompts.prioritiseWeek') }); }}>
          {t('assistant.prompts.prioritiseWeek')}
        </Button>
      </Group>
    </Drawer>
  );
}
