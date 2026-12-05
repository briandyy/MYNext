import type { Action, AiCommandRequest, Event, PlanProposal, Workspace, ExtractedCandidate } from '@shared/contracts';
import {
  addDays,
  defaultPreferences,
  emptyWorkspace,
  eventsInRange,
  findConflicts,
  isoWeekday,
  localDateOf,
  localTimeOf,
  normalizeLabel,
  reconcile,
  targetOf,
  zonedToInstant,
  formatClock,
} from '@shared/domain';
import i18n from '@/app/i18n';
import { FIXTURE_PLACES } from './places';

/**
 * DEMO ASSISTANT (fixture). Deterministic keyword rules in en/ms/id/zh-Hans that emit the SAME typed proposals the
 * real /api/v1/ai/command will return. It is not a language model and is always labelled "Demo assistant".
 * Supported: move <event> to <day>; block time / can't do X; prioritise deadlines; missed something → recover;
 * plan a trip to <place>; documents (add / update / replace / plan around).
 */

let seq = 0;
const nid = (p: string) => `${p}_fx${Date.now().toString(36)}${(++seq).toString(36)}`;
const t = (k: string, o?: Record<string, unknown>) => String(i18n.t(k, (o ?? {}) as never));

const DAY_WORDS: [RegExp, number | 'today' | 'tomorrow'][] = [
  [/\b(today|hari ini|今天)\b|今天/, 'today'],
  [/\b(tomorrow|tomorrow's|esok|besok)\b|明天/, 'tomorrow'],
  [/\b(monday|isnin|senin)\b|周一|星期一/, 1],
  [/\b(tuesday|selasa)\b|周二|星期二/, 2],
  [/\b(wednesday|rabu)\b|周三|星期三/, 3],
  [/\b(thursday|khamis|kamis)\b|周四|星期四/, 4],
  [/\b(friday|jumaat|jumat)\b|周五|星期五/, 5],
  [/\b(saturday|sabtu)\b|周六|星期六/, 6],
  [/\b(sunday|ahad|minggu)\b|周日|星期日/, 7],
];

function resolveDay(word: number | 'today' | 'tomorrow', today: string): string {
  if (word === 'today') return today;
  if (word === 'tomorrow') return addDays(today, 1);
  let d = today;
  for (let i = 0; i < 7; i++) {
    if (isoWeekday(d) === word && d !== today) return d;
    d = addDays(d, 1);
  }
  return d;
}

function daysMentioned(text: string): { index: number; word: number | 'today' | 'tomorrow' }[] {
  const out: { index: number; word: number | 'today' | 'tomorrow' }[] = [];
  for (const [re, word] of DAY_WORDS) {
    const m = new RegExp(re.source, 'gi');
    let r: RegExpExecArray | null;
    while ((r = m.exec(text))) out.push({ index: r.index, word });
  }
  return out.sort((a, b) => a.index - b.index);
}

function to24(h: number, min: number, ap?: string): string {
  let hh = h;
  const a = ap?.toLowerCase();
  if (a?.startsWith('p') && hh < 12) hh += 12;
  if (a?.startsWith('a') && hh === 12) hh = 0;
  return `${String(hh).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "from 2 to 4 PM", "2-4pm", "14:00–16:00", "this afternoon" */
function timeRange(text: string): { start: string; end: string } | null {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to|hingga|sampai|ke|until|至|到)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (m) {
    const apEnd = m[6] ?? undefined;
    const apStart = m[3] ?? (apEnd && Number(m[1]) <= Number(m[4]) ? apEnd : undefined);
    return { start: to24(Number(m[1]), Number(m[2] ?? 0), apStart), end: to24(Number(m[4]), Number(m[5] ?? 0), apEnd) };
  }
  if (/afternoon|petang|tengah hari|siang|sore|下午/i.test(text)) return { start: '12:00', end: '18:00' };
  if (/morning|pagi|上午|早上/i.test(text)) return { start: '08:00', end: '12:00' };
  if (/tonight|evening|malam|晚上/i.test(text)) return { start: '18:00', end: '22:00' };
  return null;
}
function singleTime(text: string): string | null {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text) ?? /\b(\d{1,2}):(\d{2})\b/.exec(text);
  return m ? to24(Number(m[1]), Number(m[2] ?? 0), m[3]) : null;
}

function wsFrom(req: AiCommandRequest): Workspace {
  const base = emptyWorkspace(defaultPreferences(req.timezone, req.locale));
  return { ...base, revision: req.revision, events: req.context.events, series: req.context.series, tasks: req.context.tasks };
}

function proposal(req: AiCommandRequest, p: Partial<PlanProposal>): PlanProposal {
  return { proposalId: nid('prp'), baseRevision: req.revision, source: 'fixture', actions: [], warnings: [], unallocated: [], requiresConfirmation: true, ...p };
}

const STOP = new Set(['move', 'my', 'the', 'to', 'a', 'an', 'on', 'at', 'tomorrow', "tomorrow's", 'today', 'pindah', 'pindahkan', 'ke', 'esok', 'besok', 'saya', 'and']);
function keywords(text: string): string[] {
  return normalizeLabel(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));
}

function matchEvents(ws: Workspace, text: string, from: string, to: string): Event[] {
  const kws = keywords(text);
  const pool = eventsInRange(ws, from, to).filter((e) => e.startAt && e.status === 'planned' && e.kind !== 'unavailable');
  const full = pool.filter((e) => normalizeLabel(text).includes(normalizeLabel(e.title)));
  if (full.length) return full;
  return pool.filter((e) => keywords(e.title).some((w) => kws.includes(w)));
}

function fmtCtx(req: AiCommandRequest) {
  const timeLocale = req.locale === 'zh-Hans' ? 'zh-Hans' : 'en-US';
  return { locale: req.locale, timeLocale, timezone: req.timezone };
}

export function fixtureCommand(req: AiCommandRequest): PlanProposal {
  const text = req.command.trim();
  const lower = text.toLowerCase();
  const ws = wsFrom(req);
  const tz = req.timezone;
  const today = localDateOf(req.now, tz);
  const fc = fmtCtx(req);

  // ---------- documents ----------
  if (req.documentContext) return documentProposal(req, ws, today);

  // ---------- move X to <day> ----------
  if (/\b(move|reschedule|push|pindah|pindahkan|alihkan|jadualkan semula|jadwalkan ulang|geser)\b|改到|移到|挪到|改期/i.test(lower)) {
    const days = daysMentioned(lower);
    const destWord = days.at(-1);
    if (!destWord) return proposal(req, { clarification: { question: t('assistant.fx.whichDay') , options: [t('common.tomorrow'), t('weekday.5')] } });
    const srcWord = days.length > 1 ? days[0] : undefined;
    const srcDate = srcWord ? resolveDay(srcWord.word, today) : null;
    const from = srcDate ? zonedToInstant(srcDate, '00:00', tz) : req.now;
    const to = srcDate ? zonedToInstant(addDays(srcDate, 1), '00:00', tz) : zonedToInstant(addDays(today, 14), '00:00', tz);
    let matches = matchEvents(ws, text, from, to);
    const hint = singleTime(text.split('—')[1] ?? '');
    if (hint && matches.length > 1) matches = matches.filter((e) => localTimeOf(e.startAt!, tz) === hint);
    if (matches.length === 0) return proposal(req, { clarification: { question: t('assistant.fx.noMatch') } });
    if (matches.length > 1)
      return proposal(req, {
        clarification: { question: t('assistant.fx.whichEvent'), options: matches.slice(0, 4).map((e) => `${e.title} ${formatClock(e.startAt!, fc)}`) },
      });
    const e = matches[0]!;
    const dest = resolveDay(destWord.word, today);
    const startAt = zonedToInstant(dest, localTimeOf(e.startAt!, tz), tz);
    const endAt = new Date(Date.parse(startAt) + (Date.parse(e.endAt!) - Date.parse(e.startAt!))).toISOString();
    const conflicts = findConflicts(ws, startAt, endAt, [e.id]);
    return proposal(req, {
      actions: [{ type: 'MOVE_EVENT', target: targetOf(e), ...(e.seriesId ? { scope: 'this' as const } : {}), to: { startAt, endAt }, before: { startAt: e.startAt!, endAt: e.endAt! } }],
      warnings: conflicts.map((c) => ({ code: 'CONFLICT', params: { title: c.title } })),
      explanation: t('assistant.fx.moved', { title: e.title }),
    });
  }

  // ---------- can't / block time ----------
  if (/can't|cannot|can not|unavailable|not available|busy|tak boleh|tidak boleh|tidak bisa|tidak dapat|tak dapat|sibuk|不能|没空|没时间/i.test(lower)) {
    const range = timeRange(lower);
    const day = /tomorrow|esok|besok|明天/i.test(lower) ? addDays(today, 1) : today;
    if (!range) return proposal(req, { clarification: { question: t('assistant.fx.whenBlocked'), options: [t('assistant.fx.thisMorning'), t('assistant.fx.thisAfternoon'), t('assistant.fx.tonight')] } });
    const startAt = zonedToInstant(day, range.start, tz);
    const endAt = zonedToInstant(day, range.end, tz);
    if (Date.parse(endAt) <= Date.parse(startAt)) return proposal(req, { clarification: { question: t('assistant.fx.whenBlocked') } });
    const actions: Action[] = [{ type: 'BLOCK_TIME', id: nid('blk'), title: /study|belajar|学习/i.test(lower) ? t('assistant.fx.noStudy') : t('assistant.fx.unavailable'), range: { startAt, endAt }, timezone: tz }];
    const warnings: PlanProposal['warnings'] = [];
    const overlapping = findConflicts(ws, startAt, endAt);
    for (const e of overlapping) {
      if (e.fixed) warnings.push({ code: 'FIXED_IN_BLOCK', params: { title: e.title } });
      else if (e.kind !== 'taskBlock') {
        // move flexible non-task events to right after the block, same duration
        const dur = Date.parse(e.endAt!) - Date.parse(e.startAt!);
        const ns = endAt;
        const ne = new Date(Date.parse(ns) + dur).toISOString();
        actions.push({ type: 'MOVE_EVENT', target: targetOf(e), ...(e.seriesId ? { scope: 'this' as const } : {}), to: { startAt: ns, endAt: ne }, before: { startAt: e.startAt!, endAt: e.endAt! } });
      }
    }
    actions.push({ type: 'REPLAN', strategy: req.strategy ?? 'balanced', fromDate: today, horizonDays: 7 });
    return proposal(req, { actions, warnings, explanation: t('assistant.fx.blocked') });
  }

  // ---------- missed → recovery ----------
  if (/missed|miss my|terlepas|tertinggal|ketinggalan|terlewat|错过|没赶上/i.test(lower)) {
    const nowMs = Date.parse(req.now);
    const past = eventsInRange(ws, zonedToInstant(today, '00:00', tz), req.now).filter((e) => e.status === 'planned' && e.endAt && Date.parse(e.startAt!) < nowMs);
    const bus = /bus|bas|train|tren|kereta|mrt|lrt|公交|巴士|地铁/i.test(lower);
    const actions: Action[] = [];
    const warnings: PlanProposal['warnings'] = [];
    const travel = past.filter((e) => e.kind === 'travel').at(-1);
    if (bus && travel) actions.push({ type: 'MARK_MISSED', target: targetOf(travel) });
    const missedBlocks = past.filter((e) => e.kind === 'taskBlock' && !e.fixed);
    for (const b of missedBlocks) actions.push({ type: 'MARK_MISSED', target: targetOf(b) });
    if (bus) {
      const nextFixed = eventsInRange(ws, req.now, zonedToInstant(addDays(today, 1), '00:00', tz)).find((e) => e.fixed && e.kind === 'event' && e.status === 'planned');
      if (nextFixed) warnings.push({ code: 'FIND_ANOTHER_ROUTE', params: { title: nextFixed.title } });
    }
    actions.push({ type: 'REPLAN', strategy: 'recovery', fromDate: today, horizonDays: 3 });
    return proposal(req, { actions, warnings, explanation: t('assistant.fx.recover') });
  }

  // ---------- prioritise ----------
  if (/priorit|utamakan|dahulukan|prioritaskan|优先|deadline|tarikh akhir|tenggat/i.test(lower)) {
    return proposal(req, { actions: [{ type: 'REPLAN', strategy: 'urgency', fromDate: today, horizonDays: 7 }], explanation: t('assistant.fx.prioritised') });
  }

  // ---------- plan trip to <place> ----------
  const place = FIXTURE_PLACES.find((p) => lower.includes(p.label.toLowerCase()) || lower.includes(p.id.replace('fx_', '')));
  if (place && /trip|go to|visit|get to|travel|perjalanan|pergi|ke |lawat|kunjung|去|行程/i.test(lower)) {
    const day = daysMentioned(lower)[0];
    const date = day ? resolveDay(day.word, today) : addDays(today, 1);
    const time = singleTime(lower);
    if (!time)
      return proposal(req, {
        clarification: { question: t('assistant.fx.arriveWhen', { place: place.label }), options: ['9:00 AM', '10:00 AM', '2:00 PM'] },
      });
    const startAt = zonedToInstant(date, time, tz);
    const endAt = new Date(Date.parse(startAt) + 2 * 3600000).toISOString();
    const placeId = nid('plc');
    return proposal(req, {
      actions: [
        {
          type: 'CREATE_EVENT',
          event: { id: nid('evt'), title: t('assistant.fx.visit', { place: place.label }), kind: 'event', startAt, endAt, timezone: tz, fixed: true, status: 'planned', placeId, origin: 'assistant' },
          place: { id: placeId, label: place.label, coordinates: place.coordinates!, source: 'fixture', storagePolicy: 'user', confirmed: true },
        },
      ],
      warnings: [{ code: 'ROUTE_NEXT_STEP', params: { place: place.label } }],
      explanation: t('assistant.fx.tripAdded', { place: place.label }),
    });
  }

  // ---------- plan my week / day ----------
  if (/plan|organi[sz]e|arrange|rancang|susun|atur|安排|计划/i.test(lower)) {
    const open = ws.tasks.filter((x) => x.status === 'open');
    if (!open.length) return proposal(req, { clarification: { question: t('assistant.fx.whatGoals') } });
    return proposal(req, { actions: [{ type: 'REPLAN', strategy: req.strategy ?? 'balanced', fromDate: today, horizonDays: 7 }], explanation: t('assistant.fx.planned') });
  }

  return proposal(req, { explanation: t('assistant.fx.fallback'), requiresConfirmation: false });
}

function intentOf(text: string): 'add' | 'reconcile' | 'replace' | 'planAround' | 'cancel' {
  const l = text.toLowerCase();
  if (/replace|ganti|gantikan|替换|换成/.test(l)) return 'replace';
  if (/cancel|batal|取消/.test(l)) return 'cancel';
  if (/update|revise|change to|kemas kini|perbarui|ubah|postpone|更新|修改|推迟/.test(l)) return 'reconcile';
  return 'add';
}

function documentProposal(req: AiCommandRequest, ws: Workspace, today: string): PlanProposal {
  const dc = req.documentContext!;
  const intent = dc.intent !== 'unspecified' ? dc.intent : intentOf(req.command);
  const planWanted = /free|slot|plan|arrange|work|study|kosong|rancang|atur|空闲|安排/i.test(req.command);
  const incomplete = dc.documents.some((d) => !d.complete);
  const candidates: ExtractedCandidate[] = dc.candidates;
  const actions: Action[] = [];
  const evidence: NonNullable<PlanProposal['documentEvidence']> = [];
  const warnings: PlanProposal['warnings'] = [];
  const summary = { added: 0, updated: 0, moved: 0, cancelled: 0, unresolved: 0 };

  const effectiveIntent = intent === 'replace' || intent === 'cancel' ? 'reconcile' : intent === 'planAround' ? 'add' : intent;
  const items = reconcile({ workspace: ws, candidates, intent: effectiveIntent === 'compare' ? 'reconcile' : effectiveIntent, newId: nid, today });

  if (intent === 'replace') {
    if (incomplete) {
      warnings.push({ code: 'IMPORT_INCOMPLETE' });
      return proposal(req, { warnings, clarification: { question: t('assistant.fx.incompleteNoReplace') } });
    }
    // explicit replacement scope: series on the weekday(s) the document covers
    const weekdays = [...new Set(candidates.map((c) => c.weekday).filter((w): w is number => w !== null))];
    const codes = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
    const targets = ws.series.filter((s) => {
      const by = /BYDAY=([A-Z,]+)/.exec(s.rrule)?.[1]?.split(',') ?? [];
      return weekdays.some((w) => by.includes(codes[w - 1]!));
    });
    for (const s of targets) {
      const next = eventsInRange(ws, zonedToInstant(today, '00:00', req.timezone), zonedToInstant(addDays(today, 400), '00:00', req.timezone)).find((e) => e.seriesId === s.id);
      if (!next) continue;
      actions.push({ type: 'REMOVE_EVENT', target: { seriesId: s.id, occurrenceKey: next.occurrenceKey! }, scope: 'following', confirmed: false });
      summary.cancelled++;
    }
    for (const it of items) {
      const isNew = it.action?.type === 'CREATE_EVENT';
      if (isNew || it.status === 'update') {
        // in replace mode existing matches are removed above, so re-create rather than update
        const created = isNew ? it.action! : undefined;
        if (created) {
          evidence.push({ actionIndex: actions.length, candidateIds: [it.candidate.candidateId], rationaleCode: 'REPLACEMENT_ROW' });
          actions.push(created);
          summary.added++;
        }
      } else if (it.status === 'unresolved') summary.unresolved++;
    }
    warnings.push({ code: 'REPLACEMENT_SCOPE', params: { count: targets.length } });
  } else {
    for (const it of items) {
      if (!it.action) {
        if (it.status === 'unresolved') summary.unresolved++;
        continue;
      }
      evidence.push({ actionIndex: actions.length, candidateIds: [it.candidate.candidateId], rationaleCode: `ROW_${it.status.toUpperCase()}` });
      actions.push(it.action);
      if (it.status === 'new') summary.added++;
      if (it.status === 'update') summary.updated++;
      if (it.status === 'move') summary.moved++;
      if (it.status === 'cancel') summary.cancelled++;
    }
  }
  if (incomplete) warnings.push({ code: 'IMPORT_INCOMPLETE' });
  if (planWanted && actions.length) actions.push({ type: 'REPLAN', strategy: req.strategy ?? 'balanced', fromDate: today, horizonDays: 7 });
  if (!actions.length) return proposal(req, { warnings, documentSummary: summary, explanation: t('assistant.fx.nothingToChange') });
  return proposal(req, { actions, warnings, documentEvidence: evidence, documentSummary: summary, explanation: t('assistant.fx.docReady') });
}
