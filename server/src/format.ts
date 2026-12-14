export type Lang = 'sr-Latn' | 'hu' | 'en';
export const LANGS: Lang[] = ['sr-Latn', 'hu', 'en'];
export const DEFAULT_LANG: Lang = 'sr-Latn';
export function asLang(v: unknown): Lang {
  return LANGS.includes(v as Lang) ? (v as Lang) : DEFAULT_LANG;
}

const LOCALE: Record<Lang, string> = { 'sr-Latn': 'sr-Latn-RS', hu: 'hu-HU', en: 'en-GB' };
const DAY = 24 * 3600 * 1000;

function dayLabel(ms: number, lang: Lang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ms));
}
const hm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** A deadline for emails: UTC and Serbian local time. */
export function fmtDeadline(ms: number, lang: Lang): string {
  const part = (timeZone: string) =>
    new Intl.DateTimeFormat(LOCALE[lang], { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  return `${part('UTC')} UTC / ${part('Europe/Belgrade')} (${belgradeTag(ms)})`;
}

/** "Europe/Belgrade, UTC+1": the zone is printed once, with its offset at that instant. */
export function belgradeTag(ms: number): string {
  const name = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Belgrade', timeZoneName: 'shortOffset' }).formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+1';
  return `Europe/Belgrade, ${name.replace('GMT', 'UTC')}`;
}

/** "20m (14 MHz)": a band with its frequency when the config has one. */
export function fmtBand(band: string, mhz?: Record<string, string>): string {
  return mhz?.[band] ? `${band} (${mhz[band]} MHz)` : band;
}

const SERBIAN_TIME: Record<Lang, string> = { 'sr-Latn': 'po vremenu u Srbiji', hu: 'szerbiai idő szerint', en: 'Serbian time' };
/** "19:00-20:30 Serbian time": the clock part only when the Serbian date is the same as the UTC date, else with the dates. */
export function fmtSerbianClock(startMs: number, endMs: number, lang: Lang): string {
  const clock = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date(ms));
  const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  if (day(startMs) === utcDay(startMs) && day(endMs - 1) === utcDay(startMs) && day(endMs) === day(startMs)) return `${clock(startMs)}-${clock(endMs)} ${SERBIAN_TIME[lang]}`;
  const part = (ms: number) => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'Europe/Belgrade', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  return `${part(startMs)} - ${part(endMs)} ${SERBIAN_TIME[lang]}`;
}

/** The same range in Serbian local time (Europe/Belgrade). */
export function fmtRangeSerbia(startMs: number, endMs: number, lang: Lang): string {
  const part = (ms: number) =>
    new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'Europe/Belgrade', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
  return `${part(startMs)} - ${part(endMs)} (${belgradeTag(startMs)})`;
}

/**
 * Human UTC range, e.g. "Thu 10 Dec 12:00-14:00 UTC". A range that ends exactly at midnight is shown as
 * "Thu 31 Dec 23:30-00:00 UTC (Fri 1 Jan)". Ranges over several days name both days.
 */
export function fmtRangeUtc(startMs: number, endMs: number, lang: Lang = 'en'): string {
  const sameDay = Math.floor(startMs / DAY) === Math.floor((endMs - 1) / DAY);
  if (!sameDay) return `${dayLabel(startMs, lang)} ${hm(startMs)} - ${dayLabel(endMs, lang)} ${hm(endMs)} UTC`;
  const midnight = endMs % DAY === 0;
  return `${dayLabel(startMs, lang)} ${hm(startMs)}-${hm(endMs)} UTC${midnight ? ` (${dayLabel(endMs, lang)})` : ''}`;
}

/** "14 bands", "8 modova": a count with its noun in the right plural form (Serbian has three forms, Hungarian keeps the singular after a number). */
export function countLabel(lang: Lang, kind: 'band' | 'mode', n: number): string {
  if (lang === 'hu') return `${n} ${kind === 'band' ? 'sáv' : 'üzemmód'}`;
  if (lang === 'en') return `${n} ${kind}${n === 1 ? '' : 's'}`;
  const one = n % 10 === 1 && n % 100 !== 11;
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  if (kind === 'band') return `${n} ${one ? 'opseg' : 'opsega'}`;
  return `${n} ${one ? 'mod' : few ? 'moda' : 'modova'}`;
}

export interface PairGroup { bands: string[]; modes: string[] }
const COMBO_WORD: Record<Lang, string> = { 'sr-Latn': 'kombinacija opsega i moda', hu: 'sáv-üzemmód kombináció', en: 'band/mode combinations' };

/**
 * One short phrase for what is held, never more than is really booked. A single band x mode group up to 3 x 3 is spelled
 * out ("20m+40m CW+SSB"); a bigger one becomes "14 bands, 8 modes"; several different groups are spelled out when small
 * ("20m CW, 40m SSB") else counted as combinations ("12 band/mode combinations").
 */
export function comboShort(lang: Lang, groups: PairGroup[], name: (v: string) => string = (v) => v): string {
  const nameAll = (xs: string[]) => xs.map(name).join('+');
  if (groups.length === 1) {
    const g = groups[0];
    return g.bands.length <= 3 && g.modes.length <= 3 ? `${nameAll(g.bands)} ${nameAll(g.modes)}` : `${countLabel(lang, 'band', g.bands.length)}, ${countLabel(lang, 'mode', g.modes.length)}`;
  }
  const small = groups.length <= 3 && groups.every((g) => g.bands.length <= 2 && g.modes.length <= 2);
  if (small) return groups.map((g) => `${nameAll(g.bands)} ${nameAll(g.modes)}`).join(', ');
  const total = groups.reduce((n, g) => n + g.bands.length * g.modes.length, 0);
  return `${total} ${COMBO_WORD[lang]}`;
}

/** One instant in UTC, e.g. "Thu 10 Dec 12:00 UTC". */
export function fmtInstantUtc(ms: number, lang: Lang = 'en'): string {
  return `${dayLabel(ms, lang)} ${hm(ms)} UTC`;
}
