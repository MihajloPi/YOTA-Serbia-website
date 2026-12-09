export type TzMode = 'utc' | 'local';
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

/** Epoch ms of local midnight for the day containing ms in tz, floored to a 30-minute UTC boundary. */
export function dayStart(ms: number, tz: string): number {
  const p = parts(ms, tz);
  const wall = Date.UTC(p.y, p.mo - 1, p.d);
  let guess = wall - offsetMs(ms, tz);
  guess = wall - offsetMs(guess, tz);
  return Math.floor(guess / SLOT_MS) * SLOT_MS;
}

/** Add n days in tz (calendar days, DST-safe). */
export function addDays(ms: number, n: number, tz: string): number {
  return dayStart(dayStart(ms, tz) + n * DAY_MS + 12 * 3600 * 1000, tz);
}

export function fmtTime(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}
export function fmtDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms));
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
  return Math.floor(g / SLOT_MS) * SLOT_MS;
}
export function fmtUtcRange(startMs: number, endMs: number): string {
  return `${fmtDateTime(startMs, 'UTC')} - ${fmtTime(endMs, 'UTC')} UTC`;
}
export function fmtLocalRange(startMs: number, endMs: number, tz: string): string {
  return `${fmtDateTime(startMs, tz)} - ${fmtTime(endMs, tz)} (${tz})`;
}
export function toIsoUtc(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

