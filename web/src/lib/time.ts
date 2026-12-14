export type TzMode = 'utc' | 'local';
/** Mirrors the server rule (bookingRules.cancelLocked); the server is what enforces it. */
export const cancelLocked = (slotStartMs: number, nowMs: number, lockHours: number) =>
  nowMs >= slotStartMs || slotStartMs - nowMs < lockHours * 3600_000;

export const SLOT_MS = 30 * 60 * 1000;
export const DAY_MS = 24 * 3600 * 1000;

export function browserTz(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** IANA zone for a display mode. */
export function zoneFor(mode: TzMode, local: string = browserTz()): string {
  return mode === 'utc' ? 'UTC' : local;
}

interface Parts { y: number; mo: number; d: number; h: number; mi: number; s: number }
function parts(ms: number, tz: string): Parts {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}

export function offsetMs(ms: number, tz: string): number {
  const p = parts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/**
 * Epoch ms of local midnight for the day containing ms in tz, rounded UP to a 30-minute UTC boundary (so in a
 * :45 zone the first slot still belongs to that local day).
 */
export function dayStart(ms: number, tz: string): number {
  const p = parts(ms, tz);
  const wall = Date.UTC(p.y, p.mo - 1, p.d);
  let guess = wall - offsetMs(ms, tz);
  guess = wall - offsetMs(guess, tz);
  return Math.ceil(guess / SLOT_MS) * SLOT_MS;
}

/** Add n days in tz (calendar days, DST-safe). */
export function addDays(ms: number, n: number, tz: string): number {
  return dayStart(dayStart(ms, tz) + n * DAY_MS + 12 * 3600 * 1000, tz);
}

let currentLocale = 'sr-Latn';
/** Set by the i18n provider; all date/weekday names then follow the UI language. */
export function setLocale(locale: string) { currentLocale = locale; }
export function getLocale() { return currentLocale; }

export function fmtTime(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}
export function fmtDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat(currentLocale, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms));
}
export function fmtDateTime(ms: number, tz: string): string {
  return `${fmtDate(ms, tz)} ${fmtTime(ms, tz)}`;
}
export function isoDay(ms: number, tz: string): string {
  const p = parts(ms, tz);
  return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}
/** ms of local midnight for a YYYY-MM-DD string in tz */
export function fromIsoDay(s: string, tz: string): number {
  const [y, m, d] = s.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let g = wall - offsetMs(wall, tz);
  g = wall - offsetMs(g, tz);
  return Math.ceil(g / SLOT_MS) * SLOT_MS;
}
/**
 * A booking range in tz, always naming the end date when it is not obvious:
 * "Thu 10 Dec 12:00-14:00", "Thu 31 Dec 23:30-00:00 UTC (Fri 1 Jan)", "Thu 10 Dec 22:00 - Fri 11 Dec 02:00".
 */
export function fmtSpan(startMs: number, endMs: number, tz: string, suffix = ''): string {
  const s = suffix ? ` ${suffix}` : '';
  if (isoDay(startMs, tz) !== isoDay(endMs - 1, tz)) return `${fmtDateTime(startMs, tz)} - ${fmtDateTime(endMs, tz)}${s}`;
  const nextDay = isoDay(endMs, tz) !== isoDay(startMs, tz);
  return `${fmtDateTime(startMs, tz)}-${fmtTime(endMs, tz)}${s}${nextDay ? ` (${fmtDate(endMs, tz)})` : ''}`;
}
export const fmtUtcRange = (startMs: number, endMs: number) => fmtSpan(startMs, endMs, 'UTC', 'UTC');
/** "UTC+1" / "UTC-3:30" for a zone at an instant. */
export function utcOffsetLabel(tz: string, atMs: number): string {
  const min = Math.round(offsetMs(atMs, tz) / 60000);
  if (min === 0) return 'UTC';
  const a = Math.abs(min);
  return `UTC${min < 0 ? '-' : '+'}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, '0')}` : ''}`;
}
/** The one zone format used everywhere: "Europe/Belgrade, UTC+1" (shown inside parentheses). */
/** Old IANA ids some browsers still report, shown under their current names (Intl accepts either). */
const LEGACY_ZONES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Katmandu': 'Asia/Kathmandu', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Dacca': 'Asia/Dhaka', 'Asia/Thimbu': 'Asia/Thimphu', 'Asia/Ulan_Bator': 'Asia/Ulaanbaatar', 'Europe/Kiev': 'Europe/Kyiv',
  'Atlantic/Faeroe': 'Atlantic/Faroe', 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
};
export const displayZone = (tz: string): string => LEGACY_ZONES[tz] ?? tz;
export const zoneTag = (tz: string, atMs: number) => `${displayZone(tz)}, ${utcOffsetLabel(tz, atMs)}`;
/** Same local calendar day (what "today" means in a zone whose midnight is not on a half hour, e.g. Kathmandu +5:45). */
export const sameLocalDay = (a: number, b: number, tz: string) => isoDay(a, tz) === isoDay(b, tz);
export const fmtLocalRange = (startMs: number, endMs: number, tz: string) => `${fmtSpan(startMs, endMs, tz)} (${zoneTag(tz, startMs)})`;
export function toIsoUtc(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}


/** "2026-12-10T14:30" (the value of a datetime-local input) for an instant, as the wall clock of tz. */
export function toWall(ms: number, tz: string): string {
  const p = parts(ms, tz);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${z(p.mo)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`;
}
/** The instant for a datetime-local value read as the wall clock of tz; null when it is not a complete date and time. */
export function fromWall(v: string, tz: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let g = wall - offsetMs(wall, tz);
  g = wall - offsetMs(g, tz);
  return Number.isFinite(g) ? g : null;
}
