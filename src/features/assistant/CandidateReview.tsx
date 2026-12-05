import { useMemo, useState } from 'react';
import { Button, Checkbox, Group, TextInput } from '@mantine/core';
import { CalendarClock, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Action, ExtractedCandidate, ImportIntent } from '@shared/contracts';
import { actionsFromReview, formatLocalDate, formatWallClock, localDateOf, newId, reconcile, summarizeReview } from '@shared/domain';
import { useStore } from '@/app/store';
import { SourceBadge } from '@/components/SourceBadge';
import { DateField, TimeField } from '../plan/formParts';
import classes from './Assistant.module.css';

/**
 * Review extracted rows before anything touches the plan (PRD §7.4). Users can edit, exclude, supply a term range
 * for weekly rows, and see duplicates/unresolved rows. Applying runs the deterministic local reconcile.
 */
/** Reasons that explain what happened rather than ask for a fix. */
const INFO_REASONS = new Set(['DEADLINE_FROM_CALENDAR']);

export function CandidateReview({
  candidates: initial,
  intent,
  sourceKind,
  incomplete,
  onApply,
  onAskTapir,
  onDiscard,
  applied,
}: {
  candidates: ExtractedCandidate[];
  intent: ImportIntent;
  sourceKind: 'demoExtraction' | 'local' | 'live';
  incomplete: boolean;
  onApply: (actions: Action[]) => void;
  onAskTapir: (candidates: ExtractedCandidate[]) => void;
  onDiscard: () => void;
  applied?: boolean;
}) {
  const { t } = useTranslation();
  const { ws, nowMs, fmt } = useStore();
  const [rows, setRows] = useState(initial);
  const [term, setTerm] = useState<{ startDate: string | null; endDate: string | null }>({ startDate: null, endDate: null });
  const needsTerm = rows.some((c) => c.kind === 'event' && !c.localDate && c.weekday && !(c.recurrenceSuggestion?.startDate && c.recurrenceSuggestion.endDate));
  const today = localDateOf(nowMs, fmt.timezone);

  const items = useMemo(
    () =>
      reconcile({
        workspace: ws,
        candidates: rows,
        intent,
        termRanges: term.startDate && term.endDate ? { '*': { startDate: term.startDate, endDate: term.endDate } } : undefined,
        newId,
        today,
      }),
    [ws, rows, intent, term, today],
  );
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const sel = selected ?? new Set(items.filter((i) => i.defaultSelected).map((i) => i.candidate.candidateId));
  const summary = summarizeReview(items, sel);
  const edit = (id: string, patch: Partial<ExtractedCandidate>) => setRows((rs) => rs.map((r) => (r.candidateId === id ? { ...r, ...patch } : r)));
  const toggle = (id: string, on: boolean) => {
    const n = new Set(sel);
    if (on) n.add(id);
    else n.delete(id);
    setSelected(n);
  };

  const weekdayName = (w: number) => formatLocalDate(`2024-01-0${w}`, fmt.locale, { weekday: 'long' }); // 2024-01-01 is a Monday

  return (
    <div className={classes.review}>
      <div className={classes.reviewHead}>
        <span className={classes.reviewTitle}>{t('import.reviewTitle')}</span>
        <SourceBadge kind={sourceKind} />
      </div>
      <p className={classes.reviewSummary}>
        {t('import.found', { count: rows.length })}
        {summary.duplicates > 0 && <> · {t('import.duplicates', { count: summary.duplicates })}</>}
        {summary.unresolved > 0 && <> · {t('import.unresolved', { count: summary.unresolved })}</>}
      </p>
      {incomplete && <p className={classes.reviewWarn}>{t('import.incomplete')}</p>}
      {needsTerm && (
        <div className={classes.term}>
          <p className={classes.termLabel}>{t('import.termNeeded')}</p>
          <Group grow align="flex-start">
            <DateField label={t('import.termStart')} value={term.startDate} onChange={(v) => setTerm((s) => ({ ...s, startDate: v }))} />
            <DateField label={t('import.termEnd')} value={term.endDate} onChange={(v) => setTerm((s) => ({ ...s, endDate: v }))} minDate={term.startDate ?? undefined} />
          </Group>
        </div>
      )}
      <ul className={classes.cands}>
        {items.map((it) => {
          const c = it.candidate;
          const id = c.candidateId;
          const disabled = applied || !it.action;
          return (
            <li key={id} className={classes.cand} data-status={it.status}>
              <Checkbox
                checked={sel.has(id) && !!it.action && (!it.needsConfirmation || confirmed.has(id))}
                disabled={disabled}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  toggle(id, on);
                  if (it.needsConfirmation) setConfirmed((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
                }}
                aria-label={c.title ?? t('import.untitled')}
              />
              <div className={classes.candBody}>
                <TextInput size="xs" value={c.title ?? ''} placeholder={t('import.untitled')} onChange={(e) => edit(id, { title: e.currentTarget.value })} disabled={applied} aria-label={t('event.title')} />
                <div className={classes.candGrid}>
                  {c.kind === 'task' ? (
                    <>
                      <DateField label={t('task.dueDate')} value={c.dueDate} onChange={(v) => edit(id, { dueDate: v })} />
                      <TimeField label={t('task.dueTimeOptional')} value={c.dueLocal ?? ''} onChange={(v) => edit(id, { dueLocal: v || null })} />
                    </>
                  ) : c.localDate || !c.weekday ? (
                    <DateField label={t('event.date')} value={c.localDate} onChange={(v) => edit(id, { localDate: v })} />
                  ) : (
                    <span className={classes.candWeekly}>{t('import.everyWeekday', { day: weekdayName(c.weekday) })}</span>
                  )}
                  {c.kind !== 'task' && (
                    <>
                      <TimeField label={t('event.start')} value={c.startLocal ?? ''} onChange={(v) => edit(id, { startLocal: v })} />
                      <TimeField label={t('event.end')} value={c.endLocal ?? ''} onChange={(v) => edit(id, { endLocal: v })} />
                    </>
                  )}
                </div>
                <span className={classes.candMeta}>
                  <span className={classes.status} data-status={it.status}>{t(`import.status.${it.status}`)}</span>
                  {c.locationLabel && <> · {c.locationLabel}</>}
                  {c.notice?.originalStartLocal && <> · {t('import.was', { time: formatWallClock(c.notice.originalStartLocal, fmt) })}</>}
                </span>
                {[...new Set([...c.ambiguityCodes, ...it.reasons])].map((r) => (
                  <span key={r} className={classes.flag} data-info={INFO_REASONS.has(r) || undefined}>
                    {INFO_REASONS.has(r) ? <CalendarClock size={12} aria-hidden /> : <TriangleAlert size={12} aria-hidden />} {t(`import.reason.${r}`, { defaultValue: r })}
                  </span>
                ))}
                {c.sourceRefs[0]?.evidence && (
                  <span className={classes.evidence}>
                    {t('import.page', { n: c.sourceRefs[0].pageNumber })} · “{c.sourceRefs[0].evidence}”
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!applied && (
        <Group gap={8} mt={10}>
          <Button size="sm" onClick={() => onApply(actionsFromReview(items, sel, confirmed))} disabled={summary.added + summary.updated + summary.moved + summary.cancelled === 0}>
            {t('import.apply', { count: summary.added + summary.updated + summary.moved + summary.cancelled })}
          </Button>
          <Button size="sm" variant="default" onClick={() => onAskTapir(rows)}>
            {t('import.askTapir')}
          </Button>
          <Button size="sm" variant="subtle" color="gray" onClick={onDiscard}>
            {t('review.discard')}
          </Button>
        </Group>
      )}
    </div>
  );
}
