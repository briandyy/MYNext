import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import type { EventDropArg, EventInput, DatesSetArg, EventContentArg, DateSelectArg, DayHeaderContentArg } from '@fullcalendar/core';
import type { EventResizeDoneArg, DateClickArg } from '@fullcalendar/interaction';
import { ActionIcon, Button, Group, Modal, Popover, SegmentedControl, Tooltip, UnstyledButton } from '@mantine/core';
import { DatePicker } from '@mantine/dates';
import { useMediaQuery } from '@mantine/hooks';
import { ChevronLeft, ChevronRight, ListTodo, Undo2, Upload, Wand2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Event, EventTarget, PlanProposal, Scope, Strategy } from '@shared/contracts';
import { addDays, eventsInRange, formatLocalDate, localDateOf, localKeyOf, startOfWeek, targetOf, zonedToInstant, formatWallClock, schedule, newId } from '@shared/domain';
import { useStore } from '@/app/store';
import { useUi } from '@/app/ui';
import { useRoute, navigate } from '@/app/router';
import { ScopeChooser } from './formParts';
import { TaskDrawer } from './TaskDrawer';
import { PlanOptions } from './PlanOptions';
import { ProposalReview } from '../assistant/ProposalReview';
import { isManualTravel, placeLabel } from '../shared';
import classes from './PlanView.module.css';

type ViewKey = 'timeGridDay' | 'timeGridWeek' | 'dayGridMonth';

/** FullCalendar runs in "UTC-coercion": we pass wall-clock strings in the planning zone and read UTC fields back. */
const toWall = (instant: string, tz: string) => `${localKeyOf(instant, tz)}:00`;
const fromWall = (d: Date, tz: string) => {
  const iso = d.toISOString();
  return zonedToInstant(iso.slice(0, 10), iso.slice(11, 16), tz);
};

export default function PlanView() {
  const { t } = useTranslation();
  const { ws, nowMs, fmt, commit, undo, applyProposal, weekStartsOn } = useStore();
  const ui = useUi();
  const { params } = useRoute();
  const tz = ws.preferences.timezone;
  const mobile = useMediaQuery('(max-width: 48em)', false, { getInitialValueInEffect: false });
  const calRef = useRef<FullCalendar>(null);
  const today = localDateOf(nowMs, tz);
  const [view, setView] = useState<ViewKey>(mobile ? 'timeGridDay' : 'timeGridWeek');
  const [range, setRange] = useState<{ start: string; end: string; title: string; anchor: string }>({ start: today, end: addDays(today, 7), title: '', anchor: ui.planDate ?? today });
  const [tasksOpen, setTasksOpen] = useState(params.get('tasks') === '1');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pending, setPending] = useState<{ target: EventTarget; to: { startAt: string; endAt: string }; revert: () => void; fixed: boolean; title: string } | null>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [localProposal, setLocalProposal] = useState<PlanProposal | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);

  useEffect(() => {
    const api = calRef.current?.getApi();
    if (api && api.view.type !== view) api.changeView(view);
  }, [view]);
  useEffect(() => {
    if (mobile && view === 'timeGridWeek') setView('timeGridDay');
  }, [mobile]); // eslint-disable-line react-hooks/exhaustive-deps

  const events = useMemo<EventInput[]>(() => {
    const from = zonedToInstant(addDays(range.start, -1), '00:00', tz);
    const to = zonedToInstant(addDays(range.end, 1), '00:00', tz);
    return eventsInRange(ws, from, to).map((e: Event) => ({
      id: e.id,
      title: e.title,
      start: e.startAt ? toWall(e.startAt, tz) : e.allDay!.startDate,
      end: e.endAt ? toWall(e.endAt, tz) : e.allDay!.endDateExclusive,
      allDay: !!e.allDay,
      classNames: [`k-${e.kind}`, `s-${e.status}`, e.fixed ? 'is-fixed' : 'is-flex'],
      editable: e.status === 'planned' && e.kind !== 'travel',
      extendedProps: { target: targetOf(e), fixed: e.fixed, kind: e.kind, place: placeLabel(ws, e.placeId), manual: isManualTravel(ws, e), series: !!e.seriesId, status: e.status },
    }));
  }, [ws, range.start, range.end, tz]);

  const onDatesSet = useCallback(
    (arg: DatesSetArg) => {
      const start = arg.start.toISOString().slice(0, 10);
      const end = arg.end.toISOString().slice(0, 10);
      const anchor = arg.view.currentStart.toISOString().slice(0, 10);
      const title =
        arg.view.type === 'dayGridMonth'
          ? formatLocalDate(addDays(anchor, 7), fmt.locale, { month: 'long', year: 'numeric' })
          : arg.view.type === 'timeGridDay'
            ? formatLocalDate(start, fmt.locale, mobile ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
            : `${formatLocalDate(start, fmt.locale, { day: 'numeric', month: 'short' })} – ${formatLocalDate(addDays(end, -1), fmt.locale, { day: 'numeric', month: 'short', year: 'numeric' })}`;
      setRange({ start, end, title, anchor });
      ui.setPlanDate(anchor);
    },
    [fmt.locale, ui, mobile],
  );

  const go = (fn: 'prev' | 'next' | 'today') => calRef.current?.getApi()[fn]();
  const gotoDate = (d: string) => calRef.current?.getApi().gotoDate(d);

  const commitMove = (p: NonNullable<typeof pending>, scope?: Scope) => {
    const r = commit([{ type: 'MOVE_EVENT', target: p.target, ...(scope ? { scope } : {}), to: p.to }], { message: t('toast.eventMoved', { title: p.title }) });
    if (!r.ok) p.revert();
    setPending(null);
  };
  const startMove = (info: EventDropArg | EventResizeDoneArg) => {
    const e = info.event;
    const p = { target: e.extendedProps.target as EventTarget, to: { startAt: fromWall(e.start!, tz), endAt: fromWall(e.end ?? new Date(e.start!.getTime() + 3600000), tz) }, revert: info.revert, fixed: !!e.extendedProps.fixed, title: e.title };
    if (e.allDay) {
      info.revert();
      return;
    }
    if (p.fixed || 'seriesId' in p.target) {
      setPending(p);
      if (!p.fixed) setScopeOpen(true);
      return;
    }
    commitMove(p);
  };

  const dayHeader = (arg: DayHeaderContentArg) => {
    const d = arg.date.toISOString().slice(0, 10);
    if (arg.view.type === 'dayGridMonth') return <span className={classes.dh}>{formatLocalDate(d, fmt.locale, { weekday: 'short' })}</span>;
    return (
      <span className={classes.dh} data-today={d === today || undefined}>
        <span className={classes.dhDay}>{formatLocalDate(d, fmt.locale, { weekday: 'short' })}</span>
        <span className={classes.dhNum}>{formatLocalDate(d, fmt.locale, { day: 'numeric' })}</span>
      </span>
    );
  };

  const eventContent = (arg: EventContentArg) => {
    const p = arg.event.extendedProps as { kind: Event['kind']; place: string | null; manual: boolean; status: string };
    const start = arg.event.start ? formatWallClock(arg.event.start.toISOString().slice(11, 16), fmt) : '';
    return (
      <div className={classes.ev}>
        <span className={classes.evTitle}>{arg.event.title}</span>
        {!arg.event.allDay && <span className={classes.evTime}>{start}{p.place && arg.view.type !== 'dayGridMonth' ? ` · ${p.place}` : ''}</span>}
        {p.manual && arg.view.type !== 'dayGridMonth' && <span className={classes.evTag}>{t('source.manual')}</span>}
      </div>
    );
  };

  const nowWall = toWall(new Date(nowMs).toISOString(), tz);
  const canUndo = ws.history.some((h) => !h.undone && !h.summaryCodes.includes('UNDO'));
  const openTasks = ws.tasks.filter((x) => x.status === 'open').length;

  const weekStrip = useMemo(() => {
    const s = startOfWeek(range.anchor, weekStartsOn === 0 ? 7 : weekStartsOn);
    return Array.from({ length: 7 }, (_, i) => addDays(s, i));
  }, [range.anchor, weekStartsOn]);

  const runLocalPlan = (strategy: Strategy) => {
    const res = schedule({ workspace: ws, now: new Date().toISOString(), strategy, fromDate: today, horizonDays: 7, newId });
    setLocalProposal({ proposalId: newId('prp'), baseRevision: ws.revision, source: 'local', actions: res.actions, warnings: res.warnings, unallocated: res.unallocated, requiresConfirmation: true });
    setOptionsOpen(false);
  };

  return (
    <div className={classes.wrap}>
      <div className={classes.toolbar}>
        <Group gap={4} wrap="nowrap">
          <Button variant="default" size="sm" onClick={() => go('today')}>
            {t('common.today')}
          </Button>
          <ActionIcon size={36} aria-label={t('plan.previous')} onClick={() => go('prev')}>
            <ChevronLeft size={18} />
          </ActionIcon>
          <ActionIcon size={36} aria-label={t('plan.next')} onClick={() => go('next')}>
            <ChevronRight size={18} />
          </ActionIcon>
          <Popover opened={pickerOpen} onChange={setPickerOpen} position="bottom-start" withinPortal>
            <Popover.Target>
              <UnstyledButton className={classes.title} onClick={() => setPickerOpen((o) => !o)} aria-label={t('plan.pickDate')}>
                {range.title}
              </UnstyledButton>
            </Popover.Target>
            <Popover.Dropdown>
              <DatePicker
                value={range.anchor}
                onChange={(d) => {
                  if (d) gotoDate(String(d).slice(0, 10));
                  setPickerOpen(false);
                }}
                firstDayOfWeek={weekStartsOn as 0 | 1}
                monthLabelFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { month: 'long', year: 'numeric' })}
                weekdayFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { weekday: 'narrow' })}
                monthsListFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { month: 'short' })}
                yearsListFormat={(d) => formatLocalDate(String(d).slice(0, 10), fmt.locale, { year: 'numeric' })}
              />
            </Popover.Dropdown>
          </Popover>
        </Group>
        <Group gap={6} wrap="nowrap" className={classes.tools}>
          <SegmentedControl
            size="sm"
            value={view}
            onChange={(v) => setView(v as ViewKey)}
            data={[
              { value: 'timeGridDay', label: t('plan.day') },
              ...(mobile ? [] : [{ value: 'timeGridWeek', label: t('plan.week') }]),
              { value: 'dayGridMonth', label: t('plan.month') },
            ]}
            aria-label={t('plan.view')}
          />
          <Tooltip label={t('plan.tasks')}>
            <Button variant="default" size="sm" leftSection={<ListTodo size={16} />} onClick={() => setTasksOpen(true)} aria-label={t('plan.tasks')} px={mobile ? 8 : undefined}>
              {mobile ? openTasks : `${t('plan.tasks')} · ${openTasks}`}
            </Button>
          </Tooltip>
          <Popover opened={optionsOpen} onChange={setOptionsOpen} position="bottom-end" width={320} withinPortal>
            <Popover.Target>
              <Button variant="default" size="sm" leftSection={<Wand2 size={16} />} onClick={() => setOptionsOpen((o) => !o)} px={mobile ? 8 : undefined} aria-label={t('plan.planTime')}>
                {mobile ? null : t('plan.planTime')}
              </Button>
            </Popover.Target>
            <Popover.Dropdown>
              <PlanOptions onRun={runLocalPlan} onAsk={() => { setOptionsOpen(false); ui.openAssistant({ prompt: t('assistant.prompts.planWeek') }); }} />
            </Popover.Dropdown>
          </Popover>
          {!mobile && (
            <Tooltip label={t('add.import')}>
              <ActionIcon size={36} aria-label={t('add.import')} onClick={() => ui.openAssistant({ mode: 'import' })}>
                <Upload size={18} />
              </ActionIcon>
            </Tooltip>
          )}
          <Tooltip label={t('common.undo')}>
            <ActionIcon size={36} aria-label={t('common.undo')} onClick={() => undo()} disabled={!canUndo}>
              <Undo2 size={18} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </div>

      {mobile && view === 'timeGridDay' && (
        <div className={classes.strip} role="tablist" aria-label={t('plan.week')}>
          {weekStrip.map((d) => (
            <UnstyledButton key={d} role="tab" aria-selected={d === range.start} className={classes.stripDay} data-active={d === range.start || undefined} data-today={d === today || undefined} onClick={() => gotoDate(d)}>
              <span>{formatLocalDate(d, fmt.locale, { weekday: 'narrow' })}</span>
              <strong>{formatLocalDate(d, fmt.locale, { day: 'numeric' })}</strong>
            </UnstyledButton>
          ))}
        </div>
      )}

      <div className={classes.cal}>
        <FullCalendar
          ref={calRef}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView={view}
          initialDate={range.anchor}
          timeZone="UTC"
          now={nowWall}
          headerToolbar={false}
          height="100%"
          firstDay={weekStartsOn}
          events={events}
          editable
          eventDurationEditable
          selectable
          selectMirror
          nowIndicator
          dayMaxEvents={3}
          scrollTime={`${String(Math.max(0, Number(localKeyOf(nowMs, tz).slice(11, 13)) - 1)).padStart(2, '0')}:00:00`}
          slotDuration="00:30:00"
          slotLabelFormat={{ hour: 'numeric', minute: '2-digit', hour12: true, meridiem: 'short' }}
          eventTimeFormat={{ hour: 'numeric', minute: '2-digit', hour12: true, meridiem: 'short' }}
          slotLabelContent={(arg) => formatWallClock(arg.date.toISOString().slice(11, 16), fmt)}
          allDayContent={() => t('common.allDay')}
          moreLinkContent={(arg) => t('plan.more', { count: arg.num })}
          dayHeaderContent={dayHeader}
          dayHeaders={!(mobile && view === 'timeGridDay')}
          // month cells only: FullCalendar also calls this for the all-day row of week/day views, where the header already shows the date
          dayCellContent={(arg) => (arg.view.type === 'dayGridMonth' ? formatLocalDate(arg.date.toISOString().slice(0, 10), fmt.locale, { day: 'numeric' }) : null)}
          eventContent={eventContent}
          datesSet={onDatesSet}
          select={(arg: DateSelectArg) => {
            const s = arg.start.toISOString();
            const e = arg.end.toISOString();
            ui.openEditor({ kind: 'event', prefill: arg.allDay ? { date: s.slice(0, 10), allDay: true } : { date: s.slice(0, 10), start: s.slice(11, 16), end: e.slice(11, 16) } });
            calRef.current?.getApi().unselect();
          }}
          dateClick={(arg: DateClickArg) => {
            if (arg.view.type === 'dayGridMonth') ui.openEditor({ kind: 'event', prefill: { date: arg.date.toISOString().slice(0, 10) } });
          }}
          eventClick={(arg) => ui.openEditor({ kind: 'details', target: arg.event.extendedProps.target as EventTarget })}
          eventDrop={startMove}
          eventResize={startMove}
          navLinks
          navLinkDayClick={(d) => {
            setView('timeGridDay');
            setTimeout(() => gotoDate(d.toISOString().slice(0, 10)));
          }}
        />
      </div>

      {/* fixed event move confirmation */}
      <Modal opened={!!pending && pending.fixed && !scopeOpen} onClose={() => { pending?.revert(); setPending(null); }} title={t('plan.moveFixedTitle')} size="sm" zIndex={2100}>
        <p className={classes.p}>{t('plan.moveFixedBody', { title: pending?.title ?? '' })}</p>
        <Group justify="flex-end" gap={8} mt="md">
          <Button variant="default" onClick={() => { pending?.revert(); setPending(null); }}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => { if (pending && 'seriesId' in pending.target) setScopeOpen(true); else if (pending) commitMove(pending); }}>{t('plan.moveAnyway')}</Button>
        </Group>
      </Modal>
      <ScopeChooser
        opened={scopeOpen}
        action="move"
        onClose={() => { setScopeOpen(false); pending?.revert(); setPending(null); }}
        onPick={(s) => { setScopeOpen(false); if (pending) commitMove(pending, s); }}
      />

      <TaskDrawer opened={tasksOpen} onClose={() => { setTasksOpen(false); if (params.get('tasks')) navigate('plan', {}, true); }} />

      <Modal opened={!!localProposal} onClose={() => setLocalProposal(null)} title={t('plan.planTime')} size="lg" zIndex={2000} fullScreen={mobile}>
        {localProposal && (
          <ProposalReview
            proposal={localProposal}
            onDiscard={() => setLocalProposal(null)}
            onApply={(p) => {
              const r = applyProposal(p, { message: t('toast.planApplied') });
              if (r.ok) setLocalProposal(null);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
