import { useMemo, useState } from 'react';
import { ActionIcon, Button, Checkbox, Group, TextInput, UnstyledButton } from '@mantine/core';
import { ArrowRight, ChevronLeft, ChevronRight, Footprints, MapPin, Navigation, Plus, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Event, Task } from '@shared/contracts';
import { addDays, formatClock, formatLocalDate, localDateOf, minutesUntil, newId, targetOf } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import { navigate } from '@/app/router';
import { Mascot } from '@/components/Mascot';
import { SourceBadge } from '@/components/SourceBadge';
import { sampleActions } from '@/data/storage';
import { dayEvents, isManualTravel, KIND_VAR, linkedTravel, placeLabel, placeOf } from '../shared';
import classes from './NextView.module.css';

export function NextView() {
  const { t } = useTranslation();
  const { ws, nowMs, fmt, commit } = useStore();
  const ui = useUi();
  const reduce = useReducedMotion();
  const today = localDateOf(nowMs, fmt.timezone);
  const [date, setDate] = useState(today);
  const isToday = date === today;
  const events = useMemo(() => dayEvents(ws, date).filter((e) => e.status !== 'cancelled'), [ws, date]);
  const openTasks = useMemo(
    () =>
      ws.tasks
        .filter((x) => x.status === 'open')
        .sort((a, b) => (a.dueAt ?? a.dueDate ?? '9999').localeCompare(b.dueAt ?? b.dueDate ?? '9999') || a.title.localeCompare(b.title)),
    [ws.tasks],
  );
  const empty = ws.events.length === 0 && ws.series.length === 0 && ws.tasks.length === 0;

  const timed = events.filter((e) => e.startAt);
  const allDay = events.filter((e) => e.allDay);
  // next actionable: in progress or upcoming fixed/flexible event (travel shown as leave-by on its appointment)
  const nextUp = isToday
    ? timed.find((e) => e.kind !== 'travel' && e.kind !== 'unavailable' && e.status === 'planned' && Date.parse(e.endAt!) > nowMs)
    : undefined;
  const missed = isToday ? timed.filter((e) => e.status === 'planned' && Date.parse(e.endAt!) <= nowMs && e.kind !== 'unavailable') : [];

  const dateTitle = formatLocalDate(date, fmt.locale, { weekday: 'long', day: 'numeric', month: 'long' });

  if (empty) return <EmptyNext dateTitle={dateTitle} />;

  return (
    <div className={classes.scroll}>
      <div className={classes.page}>
        <header className={classes.head}>
          <div>
            <p className={classes.kicker}>{isToday ? t('common.today') : formatLocalDate(date, fmt.locale, { year: 'numeric' })}</p>
            <h1 className={classes.date}>{dateTitle}</h1>
          </div>
          <Group gap={2}>
            <ActionIcon size={36} aria-label={t('common.previousDay')} onClick={() => setDate(addDays(date, -1))}>
              <ChevronLeft size={18} />
            </ActionIcon>
            {!isToday && (
              <Button size="compact-sm" variant="subtle" onClick={() => setDate(today)}>
                {t('common.today')}
              </Button>
            )}
            <ActionIcon size={36} aria-label={t('common.nextDay')} onClick={() => setDate(addDays(date, 1))}>
              <ChevronRight size={18} />
            </ActionIcon>
          </Group>
        </header>

        <div className={classes.grid}>
          <div className={classes.colMain}>
            {isToday && <NextUp event={nextUp} rangeEvents={timed} />}

            {missed.length > 0 && (
              <section className={classes.section} aria-labelledby="missed-h">
                <h2 id="missed-h" className={classes.h2}>{t('next.didThisHappen')}</h2>
                <ul className={classes.list}>
                  {missed.map((e) => (
                    <li key={e.id} className={classes.missedRow}>
                      <span className={classes.missedTitle}>
                        {e.title} <span className={classes.muted}>· {formatClock(e.startAt!, fmt)}</span>
                      </span>
                      <Group gap={6} wrap="nowrap">
                        <Button size="compact-sm" variant="default" onClick={() => commit([{ type: 'MARK_COMPLETE', target: targetOf(e) }], { message: t('toast.markedDone') })}>
                          {t('next.done')}
                        </Button>
                        <Button
                          size="compact-sm"
                          variant="subtle"
                          onClick={() => {
                            const r = commit([{ type: 'MARK_MISSED', target: targetOf(e) }], { message: t('toast.markedMissed') });
                            if (r.ok && !e.fixed) ui.openAssistant({ prompt: t('assistant.prompts.missedThing', { title: e.title }) });
                          }}
                        >
                          {t('next.missed')}
                        </Button>
                      </Group>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className={classes.section} aria-labelledby="timeline-h">
              <h2 id="timeline-h" className={classes.h2}>{isToday ? t('next.today') : t('next.schedule')}</h2>
              {allDay.length > 0 && (
                <ul className={classes.list}>
                  {allDay.map((e) => (
                    <li key={e.id}>
                      <UnstyledButton className={classes.row} onClick={() => ui.openEditor({ kind: 'details', target: targetOf(e) })}>
                        <span className={classes.time}>{t('common.allDay')}</span>
                        <span className={classes.rule} style={{ background: KIND_VAR[e.kind] }} />
                        <span className={classes.rowBody}>
                          <span className={classes.rowTitle}>{e.title}</span>
                        </span>
                      </UnstyledButton>
                    </li>
                  ))}
                </ul>
              )}
              {timed.length === 0 && allDay.length === 0 ? (
                <p className={classes.emptyLine}>{t('next.nothingThisDay')}</p>
              ) : (
                <ol className={classes.list}>
                  <AnimatePresence initial={false}>
                    {timed.map((e, i) => {
                      const past = Date.parse(e.endAt!) <= nowMs;
                      const showNow = isToday && !past && (i === 0 || Date.parse(timed[i - 1]!.endAt!) <= nowMs) && Date.parse(e.startAt!) > nowMs;
                      return (
                        <motion.li key={e.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
                          {showNow && (
                            <div className={classes.nowLine} aria-label={t('next.nowMarker', { time: formatClock(nowMs, fmt) })}>
                              <span>{formatClock(nowMs, fmt)}</span>
                            </div>
                          )}
                          <TimelineRow event={e} past={past} />
                        </motion.li>
                      );
                    })}
                  </AnimatePresence>
                </ol>
              )}
            </section>
          </div>

          <aside className={classes.colSide}>
            <AssistantEntry missedCount={missed.length} tasks={openTasks} />
            <TodoSection tasks={openTasks} />
          </aside>
        </div>
      </div>
    </div>
  );
}

function TimelineRow({ event: e, past }: { event: Event; past: boolean }) {
  const { t } = useTranslation();
  const { ws, fmt } = useStore();
  const ui = useUi();
  const place = placeLabel(ws, e.placeId);
  const manual = isManualTravel(ws, e);
  return (
    <UnstyledButton className={classes.row} data-past={past || undefined} data-status={e.status} onClick={() => ui.openEditor({ kind: 'details', target: targetOf(e) })}>
      <span className={classes.time}>{formatClock(e.startAt!, fmt)}</span>
      <span className={classes.rule} style={{ background: KIND_VAR[e.kind] }} />
      <span className={classes.rowBody}>
        <span className={classes.rowTitle}>{e.title}</span>
        <span className={classes.rowMeta}>
          {t('common.until', { time: formatClock(e.endAt!, fmt) })}
          {place && <> · {place}</>}
          {e.kind === 'taskBlock' && <> · {t('kind.taskBlock')}</>}
          {e.kind === 'unavailable' && <> · {t('kind.unavailable')}</>}
          {!e.fixed && e.kind === 'event' && <> · {t('event.canMove')}</>}
          {e.status === 'completed' && <> · {t('status.completed')}</>}
          {e.status === 'missed' && <> · {t('status.missed')}</>}
        </span>
      </span>
      {manual && <SourceBadge kind="manual" />}
    </UnstyledButton>
  );
}

function NextUp({ event, rangeEvents }: { event?: Event; rangeEvents: Event[] }) {
  const { t } = useTranslation();
  const { ws, nowMs, fmt } = useStore();
  const ui = useUi();
  if (!event) {
    return (
      <section className={classes.nextUp} aria-label={t('next.nextUp')}>
        <p className={classes.kicker}>{t('next.nextUp')}</p>
        <p className={classes.nextTitle}>{t('next.nothingLeft')}</p>
      </section>
    );
  }
  const started = Date.parse(event.startAt!) <= nowMs;
  const travel = linkedTravel(ws, event.id, rangeEvents);
  const place = placeOf(ws, event.placeId);
  const leaveIn = travel ? minutesUntil(travel.startAt!, nowMs) : null;
  const manual = travel ? isManualTravel(ws, travel) : false;
  return (
    <section className={classes.nextUp} aria-label={t('next.nextUp')}>
      <p className={classes.kicker}>{started ? t('next.happeningNow') : t('next.nextUp')}</p>
      <UnstyledButton className={classes.nextTitleBtn} onClick={() => ui.openEditor({ kind: 'details', target: targetOf(event) })}>
        <span className={classes.nextTitle}>{event.title}</span>
      </UnstyledButton>
      <p className={classes.nextMeta}>
        {started ? t('common.until', { time: formatClock(event.endAt!, fmt) }) : `${formatClock(event.startAt!, fmt)} – ${formatClock(event.endAt!, fmt)}`}
        {place && (
          <>
            {' · '}
            <MapPin size={13} className={classes.inlineIcon} aria-hidden /> {place.label}
          </>
        )}
      </p>
      {!started && travel && (
        <div className={classes.leave}>
          <div>
            <p className={classes.leaveBy}>{t('next.leaveBy', { time: formatClock(travel.startAt!, fmt) })}</p>
            <p className={classes.muted}>
              {leaveIn! > 0 ? t('next.leaveIn', { count: leaveIn! }) : t('next.leaveNow')} · {travel.title}
            </p>
          </div>
          {manual ? <SourceBadge kind="manual" /> : <SourceBadge kind="demo" />}
        </div>
      )}
      {!started && !travel && place && (
        <Group gap={8} mt={12}>
          <Button
            variant="light"
            leftSection={<Navigation size={16} />}
            onClick={() => navigate('explore', { to: place.id, event: event.id })}
          >
            {t('next.findRoute')}
          </Button>
          <Button variant="subtle" color="gray" leftSection={<Footprints size={16} />} onClick={() => ui.openEditor({ kind: 'journey', eventId: event.id })}>
            {t('journey.addManual')}
          </Button>
        </Group>
      )}
    </section>
  );
}

function AssistantEntry({ missedCount, tasks }: { missedCount: number; tasks: Task[] }) {
  const { t } = useTranslation();
  const ui = useUi();
  const dueSoon = tasks.find((x) => x.dueDate || x.dueAt);
  const suggestions = [
    missedCount > 0 ? t('assistant.prompts.rearrangeMissed') : null,
    dueSoon ? t('assistant.prompts.prioritiseWeek') : null,
    t('assistant.prompts.blockAfternoon'),
  ].filter((s): s is string => !!s).slice(0, 3);
  return (
    <section className={classes.assistant} aria-label={t('assistant.changePlans')}>
      <UnstyledButton className={classes.assistantHead} onClick={() => ui.openAssistant()}>
        <Mascot state={missedCount > 0 ? 'concern' : 'ready'} size={36} />
        <span className={classes.assistantText}>
          <span className={classes.assistantTitle}>{t('assistant.changePlans')}</span>
          <span className={classes.muted}>{t('assistant.changePlansHint')}</span>
        </span>
        <ArrowRight size={16} className={classes.chev} aria-hidden />
      </UnstyledButton>
      <div className={classes.chips}>
        {suggestions.map((s) => (
          <button key={s} type="button" className={classes.chip} onClick={() => ui.openAssistant({ prompt: s })}>
            {s}
          </button>
        ))}
      </div>
    </section>
  );
}

function TodoSection({ tasks }: { tasks: Task[] }) {
  const { t } = useTranslation();
  const { commit, fmt } = useStore();
  const ui = useUi();
  const [title, setTitle] = useState('');
  const add = () => {
    const v = title.trim();
    if (!v) return;
    const r = commit([{ type: 'CREATE_TASK', task: { id: newId('tsk'), title: v, completedMinutes: 0, importance: 'normal', status: 'open', origin: 'user' } }], { message: t('toast.taskAdded') });
    if (r.ok) setTitle('');
  };
  return (
    <section className={classes.section} aria-labelledby="todo-h">
      <h2 id="todo-h" className={classes.h2}>{t('next.todo')}</h2>
      <form
        className={classes.quickAdd}
        onSubmit={(ev) => {
          ev.preventDefault();
          add();
        }}
      >
        <TextInput
          value={title}
          onChange={(ev) => setTitle(ev.currentTarget.value)}
          placeholder={t('task.quickAddPlaceholder')}
          aria-label={t('task.quickAddPlaceholder')}
          leftSection={<Plus size={16} />}
          maxLength={200}
        />
      </form>
      {tasks.length === 0 ? (
        <p className={classes.emptyLine}>{t('next.noTasks')}</p>
      ) : (
        <ul className={classes.list}>
          {tasks.slice(0, 8).map((task) => (
            <li key={task.id} className={classes.taskRow}>
              <Checkbox
                aria-label={t('task.markDone', { title: task.title })}
                checked={false}
                onChange={() => commit([{ type: 'MARK_COMPLETE', taskId: task.id }], { message: t('toast.taskDone') })}
                radius="xl"
              />
              <UnstyledButton className={classes.taskBody} onClick={() => ui.openEditor({ kind: 'task', task })}>
                <span className={classes.rowTitle}>{task.title}</span>
                <span className={classes.rowMeta}>
                  {task.dueAt
                    ? t('task.dueAt', { when: `${formatLocalDate(localDateOf(task.dueAt, fmt.timezone), fmt.locale, { weekday: 'short', day: 'numeric', month: 'short' })} ${formatClock(task.dueAt, fmt)}` })
                    : task.dueDate
                      ? t('task.due', { date: formatLocalDate(task.dueDate, fmt.locale, { weekday: 'short', day: 'numeric', month: 'short' }) })
                      : t('task.noDue')}
                  {task.importance === 'high' && <> · {t('task.importance.high')}</>}
                  {task.estimateMinutes && task.completedMinutes > 0 && <> · {t('task.progress', { done: task.completedMinutes, total: task.estimateMinutes })}</>}
                </span>
              </UnstyledButton>
            </li>
          ))}
          {tasks.length > 8 && (
            <li>
              <Button variant="subtle" size="compact-sm" onClick={() => navigate('plan', { tasks: '1' })}>
                {t('next.allTasks', { count: tasks.length })}
              </Button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function EmptyNext({ dateTitle }: { dateTitle: string }) {
  const { t } = useTranslation();
  const { ws, commit } = useStore();
  const ui = useUi();
  return (
    <div className={classes.scroll}>
      <div className={classes.emptyWrap}>
        <p className={classes.kicker}>{t('common.today')}</p>
        <h1 className={classes.date}>{dateTitle}</h1>
        <div className={classes.emptyArt}>
          <Mascot state="rest" size={200} alt={t('mascot.restAlt')} />
        </div>
        <h2 className={classes.emptyTitle}>{t('next.emptyTitle')}</h2>
        <p className={classes.emptyText}>{t('next.emptyText')}</p>
        <Group gap={10} justify="center" mt={20}>
          <Button leftSection={<Plus size={16} />} onClick={() => ui.openEditor({ kind: 'event' })}>
            {t('next.addEvent')}
          </Button>
          <Button variant="default" leftSection={<Upload size={16} />} onClick={() => ui.openAssistant({ mode: 'import' })}>
            {t('next.importSchedule')}
          </Button>
        </Group>
        <Button
          variant="subtle"
          color="gray"
          mt={12}
          onClick={() => commit(sampleActions(ws, new Date().toISOString(), newId), { message: t('toast.sampleLoaded') })}
        >
          {t('next.tryExample')}
        </Button>
      </div>
    </div>
  );
}
