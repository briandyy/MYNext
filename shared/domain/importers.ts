import ICAL from 'ical.js';
import type { ExtractedCandidate } from '../contracts';
import { localDateOf, localTimeOf, isoWeekday } from './time';

/**
 * Deterministic local parsers for ICS and CSV. Output uses the same ExtractedCandidate shape as vision so the
 * review/reconcile/transaction pipeline is shared (PRD §7.3). No network, no AI.
 */

export interface ParseResult {
  candidates: ExtractedCandidate[];
  warnings: { code: string; params?: Record<string, string | number> }[];
}

const MAX_ROWS = 200;
const clip = (s: string | null | undefined, n = 200) => (s ? s.slice(0, n) : null);

function blank(documentId: string, n: number, page = 1): Omit<ExtractedCandidate, 'kind' | 'title'> {
  return {
    candidateId: `${documentId}-r${n}`,
    localDate: null,
    weekday: null,
    startLocal: null,
    endLocal: null,
    endDayOffset: null,
    allDay: null,
    timezone: null,
    locationLabel: null,
    dueDate: null,
    dueLocal: null,
    recurrenceSuggestion: null,
    sourceRefs: [{ documentId, pageNumber: page }],
    ambiguityCodes: [],
  };
}

export function parseIcs(text: string, documentId: string, planningTz: string): ParseResult {
  const warnings: ParseResult['warnings'] = [];
  let comp: ICAL.Component;
  try {
    comp = new ICAL.Component(ICAL.parse(text));
  } catch {
    return { candidates: [], warnings: [{ code: 'INVALID_DOCUMENT' }] };
  }
  const vevents = comp.getAllSubcomponents('vevent').slice(0, MAX_ROWS);
  if (comp.getAllSubcomponents('vevent').length > MAX_ROWS) warnings.push({ code: 'TRUNCATED', params: { max: MAX_ROWS } });
  const candidates: ExtractedCandidate[] = [];
  vevents.forEach((ve, i) => {
    const ev = new ICAL.Event(ve);
    const c: ExtractedCandidate = { ...blank(documentId, i + 1), kind: 'event', title: clip(ev.summary) };
    c.locationLabel = clip(ev.location);
    // evidence the user can recognise: course/category code + title (UIDs mean nothing to people)
    const cats = (ve.getAllProperties('categories').flatMap((p) => p.getValues()) as unknown[]).map(String).filter(Boolean);
    const label = [cats.join(', '), ev.summary].filter(Boolean).join(' · ') || `UID ${ev.uid ?? '—'}`;
    c.sourceRefs = [{ documentId, pageNumber: 1, evidence: clip(label, 160) ?? undefined }];
    const start = ev.startDate;
    const end = ev.endDate;
    if (!start) {
      c.ambiguityCodes.push('MISSING_DATE');
      candidates.push(c);
      return;
    }
    if (start.isDate) {
      c.allDay = true;
      c.localDate = start.toString().slice(0, 10);
      c.ambiguityCodes.push('ALL_DAY_REVIEW');
    } else {
      const sIso = start.toJSDate().toISOString();
      c.localDate = localDateOf(sIso, planningTz);
      c.startLocal = localTimeOf(sIso, planningTz);
      // LMS exports (Moodle "… is due", "… opens/closes") write deadlines as DTEND = DTSTART. A zero-length
      // moment is a deadline, not a block of time: import it as a task due at that time instead of rejecting it.
      if (end && end.compare(start) <= 0 && !ve.getFirstPropertyValue('rrule')) {
        c.kind = 'task';
        c.dueDate = c.localDate;
        c.dueLocal = c.startLocal;
        c.localDate = null;
        c.startLocal = null;
        c.ambiguityCodes.push('DEADLINE_FROM_CALENDAR');
        candidates.push(c);
        return;
      }
      if (end) {
        const eIso = end.toJSDate().toISOString();
        c.endLocal = localTimeOf(eIso, planningTz);
        c.endDayOffset = localDateOf(eIso, planningTz) !== c.localDate ? 1 : 0;
      } else c.ambiguityCodes.push('MISSING_END_TIME');
      c.timezone = planningTz;
    }
    const rrule = ve.getFirstPropertyValue('rrule') as ICAL.Recur | null;
    if (rrule) {
      const rule = rrule.toString();
      const supported = /^FREQ=(DAILY|WEEKLY|MONTHLY)/.test(rule) && !/BYSETPOS|BYHOUR|BYMINUTE/.test(rule);
      if (supported && rrule.freq === 'WEEKLY' && c.localDate) {
        c.weekday = isoWeekday(c.localDate);
        const until = rrule.until ? rrule.until.toString().slice(0, 10) : null;
        c.recurrenceSuggestion = { rule, startDate: c.localDate, endDate: until };
        if (!until) c.ambiguityCodes.push('MISSING_TERM_RANGE');
      } else {
        c.ambiguityCodes.push('UNSUPPORTED_RECURRENCE');
      }
      if (ve.getAllProperties('exdate').length) c.ambiguityCodes.push('HAS_EXCLUSIONS');
    }
    candidates.push(c);
  });
  return { candidates, warnings };
}

/** RFC 4180-ish CSV: quoted fields, escaped quotes, CRLF. */
export function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export type CsvField = 'title' | 'date' | 'start' | 'end' | 'location' | 'weekday' | 'due' | 'ignore';
const HEADER_HINTS: Record<Exclude<CsvField, 'ignore'>, RegExp> = {
  title: /^(title|subject|event|name|summary|tajuk|acara|judul|标题|名称|事件)$/i,
  date: /^(date|day date|tarikh|tanggal|日期)$/i,
  start: /^(start|start time|from|begin|mula|masa mula|mulai|开始|开始时间)$/i,
  end: /^(end|end time|to|until|tamat|masa tamat|selesai|结束|结束时间)$/i,
  location: /^(location|place|venue|room|lokasi|tempat|bilik|ruang|地点)$/i,
  weekday: /^(weekday|day|hari|星期)$/i,
  due: /^(due|deadline|due date|tarikh akhir|tenggat|截止)$/i,
};

export function detectCsvColumns(header: string[]): CsvField[] {
  return header.map((h) => {
    const k = h.trim();
    for (const [field, re] of Object.entries(HEADER_HINTS)) if (re.test(k)) return field as CsvField;
    return 'ignore';
  });
}

function normTime(s: string): string | null {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*([AaPp][Mm])?\s*$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
function normDate(s: string): string | null {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`; // D/M/YYYY (Malaysia convention) — flagged for review
  return null;
}
const WEEKDAYS: Record<string, number> = {
  mon: 1, monday: 1, isnin: 1, senin: 1, 星期一: 1, 周一: 1,
  tue: 2, tuesday: 2, selasa: 2, 星期二: 2, 周二: 2,
  wed: 3, wednesday: 3, rabu: 3, 星期三: 3, 周三: 3,
  thu: 4, thursday: 4, khamis: 4, kamis: 4, 星期四: 4, 周四: 4,
  fri: 5, friday: 5, jumaat: 5, jumat: 5, 星期五: 5, 周五: 5,
  sat: 6, saturday: 6, sabtu: 6, 星期六: 6, 周六: 6,
  sun: 7, sunday: 7, ahad: 7, minggu: 7, 星期日: 7, 周日: 7,
};

export function parseCsv(text: string, documentId: string, mapping?: CsvField[]): ParseResult & { header: string[]; mapping: CsvField[] } {
  const rows = splitCsv(text.replace(/^﻿/, ''));
  if (rows.length < 2) return { candidates: [], warnings: [{ code: 'INVALID_DOCUMENT' }], header: rows[0] ?? [], mapping: [] };
  const header = rows[0]!;
  const map = mapping ?? detectCsvColumns(header);
  const warnings: ParseResult['warnings'] = [];
  if (!map.includes('title')) warnings.push({ code: 'CSV_NO_TITLE_COLUMN' });
  const body = rows.slice(1, MAX_ROWS + 1);
  if (rows.length - 1 > MAX_ROWS) warnings.push({ code: 'TRUNCATED', params: { max: MAX_ROWS } });
  const candidates = body.map((r, i) => {
    const get = (f: CsvField) => {
      const idx = map.indexOf(f);
      return idx >= 0 ? (r[idx] ?? '').trim() : '';
    };
    const isTask = !get('start') && !!get('due');
    const c: ExtractedCandidate = { ...blank(documentId, i + 1), kind: isTask ? 'task' : 'event', title: clip(get('title')) || null };
    c.sourceRefs = [{ documentId, pageNumber: 1, evidence: clip(`row ${i + 2}`, 160) ?? undefined }];
    c.locationLabel = clip(get('location')) || null;
    if (isTask) {
      const due = normDate(get('due'));
      c.dueDate = due;
      if (!due) c.ambiguityCodes.push('MISSING_DATE');
      return c;
    }
    const rawDate = get('date');
    c.localDate = rawDate ? normDate(rawDate) : null;
    if (rawDate && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(rawDate)) c.ambiguityCodes.push('DATE_FORMAT_ASSUMED_DMY');
    c.startLocal = get('start') ? normTime(get('start')) : null;
    c.endLocal = get('end') ? normTime(get('end')) : null;
    if (c.startLocal && c.endLocal && c.endLocal <= c.startLocal) c.endDayOffset = 1;
    else if (c.startLocal && c.endLocal) c.endDayOffset = 0;
    const wd = WEEKDAYS[get('weekday').toLowerCase()];
    if (!c.localDate && wd) {
      c.weekday = wd;
      c.recurrenceSuggestion = { rule: 'FREQ=WEEKLY', startDate: null, endDate: null };
      c.ambiguityCodes.push('MISSING_TERM_RANGE');
    }
    if (!c.localDate && !wd) c.ambiguityCodes.push('MISSING_DATE');
    if (!c.startLocal) c.ambiguityCodes.push('MISSING_TIME');
    return c;
  });
  return { candidates, warnings, header, mapping: map };
}
