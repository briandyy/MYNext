import { useMemo, useState } from 'react';
import { Button, Checkbox, Group } from '@mantine/core';
import { ArrowRight, Ban, CalendarPlus, Check, Clock, ListTodo, Lock, MoveRight, Trash2, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Action, PlanProposal, Workspace } from '@shared/contracts';
import { formatClock, formatLocalDate, localDateOf, resolveTarget, type FormatCtx } from '@shared/domain';
import { useStore } from '@/app/store';
import { SourceBadge } from '@/components/SourceBadge';
import classes from './Assistant.module.css';

type Row = { key: string; icon: typeof Clock; title: string; before?: string; after?: string; label: string; destructive: boolean; index: number };

function when(instant: string, fmt: FormatCtx) {
  return `${formatLocalDate(localDateOf(instant, fmt.timezone), fmt.locale, { weekday: 'short', day: 'numeric', month: 'short' })} ${formatClock(instant, fmt)}`;
}

export function describe(ws: Workspace, a: Action, i: number, fmt: FormatCtx, t: (k: string, o?: Record<string, unknown>) => string): Row | null {
  const tgt = 'target' in a && a.target ? resolveTarget(ws, a.target) : null;
  const name = tgt?.event.title ?? '';
  switch (a.type) {
    case 'CREATE_EVENT': {
      const e = a.event;
      const at = e.startAt ? `${when(e.startAt, fmt)} – ${formatClock(e.endAt!, fmt)}` : e.allDay ? formatLocalDate(e.allDay.startDate, fmt.locale, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
      return { key: `${i}`, index: i, icon: e.kind === 'taskBlock' ? ListTodo : CalendarPlus, title: e.title, after: at + (a.recurrence ? ` · ${t('review.repeats')}` : ''), label: e.kind === 'taskBlock' ? t('review.addBlock') : t('review.add'), destructive: false };
    }
    case 'MOVE_EVENT':
      return { key: `${i}`, index: i, icon: MoveRight, title: name, before: tgt?.event.startAt ? when(tgt.event.startAt, fmt) : undefined, after: when(a.to.startAt, fmt), label: a.scope && a.scope !== 'this' ? t(`review.move_${a.scope}`) : t('review.move'), destructive: false };
    case 'RESIZE_EVENT':
      return { key: `${i}`, index: i, icon: Clock, title: name, after: t('common.until', { time: formatClock(a.endAt, fmt) }), label: t('review.resize'), destructive: false };
    case 'UPDATE_EVENT':
      return { key: `${i}`, index: i, icon: Clock, title: name, label: t('review.update'), destructive: false };
    case 'CANCEL_EVENT':
      return { key: `${i}`, index: i, icon: Ban, title: name, before: tgt?.event.startAt ? when(tgt.event.startAt, fmt) : undefined, label: a.scope && a.scope !== 'this' ? t(`review.cancel_${a.scope}`) : t('review.cancel'), destructive: !a.confirmed };
    case 'REMOVE_EVENT':
      return { key: `${i}`, index: i, icon: Trash2, title: name, before: tgt?.event.startAt ? when(tgt.event.startAt, fmt) : undefined, label: a.scope && a.scope !== 'this' ? t(`review.remove_${a.scope}`) : tgt?.event.kind === 'taskBlock' ? t('review.releaseBlock') : t('review.remove'), destructive: !a.confirmed };
    case 'CREATE_TASK':
      return { key: `${i}`, index: i, icon: ListTodo, title: a.task.title, after: a.task.dueDate ? t('task.due', { date: formatLocalDate(a.task.dueDate, fmt.locale, { day: 'numeric', month: 'short' }) }) : undefined, label: t('review.addTask'), destructive: false };
    case 'BLOCK_TIME':
      return { key: `${i}`, index: i, icon: Lock, title: a.title ?? t('kind.unavailable'), after: `${when(a.range.startAt, fmt)} – ${formatClock(a.range.endAt, fmt)}`, label: t('review.block'), destructive: false };
    case 'MARK_MISSED':
      return { key: `${i}`, index: i, icon: TriangleAlert, title: name, label: t('review.markMissed'), destructive: false };
    case 'MARK_COMPLETE':
      return { key: `${i}`, index: i, icon: Check, title: name || ws.tasks.find((x) => x.id === a.taskId)?.title || '', label: t('review.markDone'), destructive: false };
    case 'UPDATE_TASK':
    case 'CANCEL_TASK':
      return { key: `${i}`, index: i, icon: ListTodo, title: ws.tasks.find((x) => x.id === a.taskId)?.title ?? '', label: t(a.type === 'CANCEL_TASK' ? 'review.cancelTask' : 'review.updateTask'), destructive: a.type === 'CANCEL_TASK' && !a.confirmed };
    default:
      return null;
  }
}

/**
 * Consolidated before/after review (PRD §7.3). Destructive rows need an explicit tick; nothing applies until Apply.
 * Source label: Demo assistant (fixture) / Local planner / AI — never presented as a real model when it is not.
 */
export function ProposalReview({ proposal, onApply, onDiscard, applied }: { proposal: PlanProposal; onApply: (p: PlanProposal) => void; onDiscard: () => void; applied?: boolean }) {
  const { t } = useTranslation();
  const { ws, fmt } = useStore();
  const rows = useMemo(() => proposal.actions.map((a, i) => describe(ws, a, i, fmt, t as never)).filter((r): r is Row => !!r), [proposal, ws, fmt, t]);
  const [confirmed, setConfirmed] = useState<Set<number>>(new Set());
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const destructive = rows.filter((r) => r.destructive);
  const stale = proposal.baseRevision !== ws.revision && !applied;
  const counts = useMemo(() => {
    const c = { add: 0, move: 0, remove: 0, other: 0 };
    proposal.actions.forEach((a, i) => {
      if (excluded.has(i)) return;
      if (a.type === 'CREATE_EVENT' || a.type === 'CREATE_TASK' || a.type === 'BLOCK_TIME') c.add++;
      else if (a.type === 'MOVE_EVENT' || a.type === 'RESIZE_EVENT') c.move++;
      else if (a.type === 'REMOVE_EVENT' || a.type === 'CANCEL_EVENT' || a.type === 'CANCEL_TASK') c.remove++;
      else c.other++;
    });
    return c;
  }, [proposal, excluded]);

  const apply = () => {
    const actions = proposal.actions
      .map((a, i) => {
        if (excluded.has(i)) return null;
        if ((a.type === 'REMOVE_EVENT' || a.type === 'CANCEL_EVENT' || a.type === 'CANCEL_TASK') && !a.confirmed) return confirmed.has(i) ? { ...a, confirmed: true } : null;
        return a;
      })
      .filter((a): a is Action => !!a);
    onApply({ ...proposal, actions });
  };

  const sourceKind = proposal.source === 'fixture' ? 'demoAssistant' : proposal.source === 'local' ? 'local' : 'live';
  return (
    <div className={classes.review} aria-label={t('review.title')}>
      <div className={classes.reviewHead}>
        <span className={classes.reviewTitle}>{t('review.title')}</span>
        <SourceBadge kind={sourceKind} />
      </div>
      <p className={classes.reviewSummary}>
        {[counts.add && t('review.countAdd', { count: counts.add }), counts.move && t('review.countMove', { count: counts.move }), counts.remove && t('review.countRemove', { count: counts.remove })].filter(Boolean).join(' · ') || t('review.noChanges')}
      </p>
      {proposal.documentSummary && (
        <p className={classes.reviewSummary}>
          {t('review.docSummary', proposal.documentSummary)}
        </p>
      )}
      <ul className={classes.reviewList}>
        {rows.map((r) => (
          <li key={r.key} className={classes.reviewRow} data-excluded={excluded.has(r.index) || undefined}>
            <Checkbox
              size="sm"
              checked={!excluded.has(r.index) && (!r.destructive || confirmed.has(r.index))}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                if (r.destructive) setConfirmed((s) => { const n = new Set(s); if (on) n.add(r.index); else n.delete(r.index); return n; });
                else setExcluded((s) => { const n = new Set(s); if (on) n.delete(r.index); else n.add(r.index); return n; });
              }}
              disabled={applied}
              aria-label={`${r.label}: ${r.title}`}
            />
            <r.icon size={16} className={classes.reviewIcon} aria-hidden />
            <span className={classes.reviewBody}>
              <span className={classes.reviewLabel}>{r.label}</span>
              <span className={classes.reviewItemTitle}>{r.title}</span>
              {(r.before || r.after) && (
                <span className={classes.reviewTimes}>
                  {r.before && <s>{r.before}</s>}
                  {r.before && r.after && <ArrowRight size={12} aria-hidden />}
                  {r.after}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {destructive.length > 0 && !applied && <p className={classes.reviewWarn}>{t('review.confirmDestructive')}</p>}
      {proposal.warnings.length > 0 && (
        <ul className={classes.reviewWarnings}>
          {proposal.warnings.map((w, i) => (
            <li key={i}>{t(`warnings.${w.code}`, { ...(w.params ?? {}), defaultValue: w.code })}</li>
          ))}
        </ul>
      )}
      {proposal.unallocated.length > 0 && (
        <ul className={classes.reviewWarnings}>
          {proposal.unallocated.map((u) => (
            <li key={u.taskId}>{t(`unallocated.${u.reasonCode}`, { title: ws.tasks.find((x) => x.id === u.taskId)?.title ?? '', minutes: u.minutes, defaultValue: u.reasonCode })}</li>
          ))}
        </ul>
      )}
      {stale && <p className={classes.reviewWarn}>{t('errors.tx.REVISION_CONFLICT')}</p>}
      {!applied && (
        <Group gap={8} mt={10}>
          <Button size="sm" onClick={apply} disabled={stale || rows.length === 0 || rows.every((r) => excluded.has(r.index) || (r.destructive && !confirmed.has(r.index)))}>
            {t('review.apply')}
          </Button>
          <Button size="sm" variant="subtle" color="gray" onClick={onDiscard}>
            {t('review.discard')}
          </Button>
        </Group>
      )}
    </div>
  );
}
