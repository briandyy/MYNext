/**
 * Time utilities. Canonical storage: UTC instants (ISO `Z`). Wall-clock math happens in an explicit IANA zone.
 * UI formatting is always 12-hour (AM/PM); internal APIs use 24h `HH:mm`.
 */

export interface WallParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  weekday: number; // ISO 1=Mon..7=Sun
}

const partsFmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(tz: string) {
  let f = partsFmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsFmtCache.set(tz, f);
  }
  return f;
}
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function wallParts(instant: string | number | Date, tz: string): WallParts {
  const d = instant instanceof Date ? instant : new Date(instant);
  const p: Record<string, string> = {};
  for (const x of partsFmt(tz).formatToParts(d)) p[x.type] = x.value;
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    weekday: WD[p.weekday ?? 'Mon'] ?? 1,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function localDateOf(instant: string | number | Date, tz: string): string {
  const w = wallParts(instant, tz);
  return `${w.year}-${pad(w.month)}-${pad(w.day)}`;
}
export function localTimeOf(instant: string | number | Date, tz: string): string {
  const w = wallParts(instant, tz);
  return `${pad(w.hour)}:${pad(w.minute)}`;
}
/** "YYYY-MM-DDTHH:mm" in zone — used as recurrence occurrence key. */
export function localKeyOf(instant: string | number | Date, tz: string): string {
  return `${localDateOf(instant, tz)}T${localTimeOf(instant, tz)}`;
}

function offsetMs(utcMs: number, tz: string): number {
  const w = wallParts(utcMs, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return asUtc - Math.floor(utcMs / 60000) * 60000;
}

/**
 * Wall time in zone → UTC ISO instant.
 * Nonexistent times (DST gap) resolve forward by the gap; ambiguous times resolve to the earlier instant.
 */
export function zonedToInstant(date: string, time: string, tz: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const o1 = offsetMs(guess, tz);
  let t = guess - o1;
  const o2 = offsetMs(t, tz);
  if (o2 !== o1) {
    const t2 = guess - o2;
    // prefer the candidate that round-trips; otherwise (gap) keep the later instant
    t = localKeyOf(t2, tz) === `${date}T${time}` ? Math.min(t, t2) : Math.max(t, t2);
  }
  return new Date(t).toISOString();
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
export function isoWeekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}
export function startOfWeek(date: string, weekStartsOn = 1): string {
  const wd = isoWeekday(date);
  const diff = (wd - weekStartsOn + 7) % 7;
  return addDays(date, -diff);
}
export function addMinutes(instant: string, minutes: number): string {
  return new Date(Date.parse(instant) + minutes * 60000).toISOString();
}
export function minutesBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 60000);
}
export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
}
export function fromMinutes(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kuala_Lumpur';
  } catch {
    return 'Asia/Kuala_Lumpur';
  }
}

/* ---------- Formatting (12-hour mandatory) ---------- */

export interface FormatCtx {
  /** BCP 47 locale for dates/words */
  locale: string;
  /** locale used for clock strings (from language manifest `timeLocale`) */
  timeLocale: string;
  timezone: string;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(locale: string, tz: string, opts: Intl.DateTimeFormatOptions) {
  const key = `${locale}|${tz}|${JSON.stringify(opts)}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone: tz, ...opts });
    fmtCache.set(key, f);
  }
  return f;
}

/** "3:12 PM" (or "下午3:12"). Always hour12. Handles 12:00 AM midnight / 12:00 PM noon via Intl. */
export function formatClock(instant: string | number | Date, ctx: FormatCtx): string {
  return fmt(ctx.timeLocale, ctx.timezone, { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(instant));
}
/** Format a wall time "HH:mm" as 12-hour without zone conversion. */
export function formatWallClock(time: string, ctx: Pick<FormatCtx, 'timeLocale'>): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return fmt(ctx.timeLocale, 'UTC', { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
}
export function formatRange(start: string, end: string, ctx: FormatCtx): string {
  return `${formatClock(start, ctx)} – ${formatClock(end, ctx)}`;
}
/** Local date (YYYY-MM-DD) formatted without timezone drift. */
export function formatLocalDate(date: string, locale: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return fmt(locale, 'UTC', opts).format(new Date(Date.UTC(y, m - 1, d, 12)));
}
export function formatDuration(seconds: number, labels: { h: string; min: string }): string {
  const total = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} ${labels.min}`;
  return m === 0 ? `${h} ${labels.h}` : `${h} ${labels.h} ${m} ${labels.min}`;
}
