/**
 * The settings cookie `yota_prefs`: language, theme, time display, last station tab, last band and modes.
 * Strictly functional (365 days, SameSite=Lax, Secure on https, readable by the page on purpose). It is written only when
 * the visitor changes a setting, every field is validated on read and it is NEVER used for authorization or any server
 * logic. localStorage stays as fallback so choices made before this cookie existed carry over.
 */
export const PREFS_COOKIE = 'yota_prefs';
export const PREFS_MAX_BYTES = 500;
export interface Prefs { lang?: 'sr-Latn' | 'hu' | 'en'; theme?: 'light' | 'dark' | 'system'; tz?: 'utc' | 'local'; station?: string; band?: string; bands?: string[]; modes?: string[] }

const NAME = /^[A-Za-z0-9]{1,12}$/;
const STATION = /^[A-Z0-9]{3,12}$/;

/** Keep only well-formed whitelisted fields; anything else is silently dropped. */
export function sanitizePrefs(raw: unknown): Prefs {
  const out: Prefs = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  if (o.lang === 'sr-Latn' || o.lang === 'hu' || o.lang === 'en') out.lang = o.lang;
  if (o.theme === 'light' || o.theme === 'dark' || o.theme === 'system') out.theme = o.theme;
  if (o.tz === 'utc' || o.tz === 'local') out.tz = o.tz;
  if (typeof o.station === 'string' && STATION.test(o.station)) out.station = o.station;
  if (typeof o.band === 'string' && NAME.test(o.band)) out.band = o.band;
  if (Array.isArray(o.bands) && o.bands.length <= 40 && o.bands.every((b) => typeof b === 'string' && NAME.test(b))) out.bands = o.bands as string[];
  if (Array.isArray(o.modes) && o.modes.length <= 8 && o.modes.every((m) => typeof m === 'string' && NAME.test(m))) out.modes = o.modes as string[];
  return out;
}

/** Parse a document.cookie string. Missing, oversized, malformed or non-object values give {}. */
export function parsePrefs(cookie: string): Prefs {
  const m = /(?:^|;\s*)yota_prefs=([^;]*)/.exec(cookie);
  if (!m || m[1].length > 600) return {};
  try { return sanitizePrefs(JSON.parse(decodeURIComponent(m[1]))); } catch { return {}; }
}

/** The Set-Cookie style string for a document.cookie assignment; null when it would exceed the size cap. */
export function serializePrefs(prefs: Prefs, secure: boolean): string | null {
  const json = JSON.stringify(sanitizePrefs(prefs));
  if (json.length > PREFS_MAX_BYTES) return null;
  return `${PREFS_COOKIE}=${encodeURIComponent(json)}; Max-Age=31536000; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function readPrefs(): Prefs {
  try { return parsePrefs(document.cookie); } catch { return {}; }
}

/** Merge a change into the cookie (call only from a user action). */
export function savePrefs(patch: Prefs): void {
  try {
    const next = { ...readPrefs(), ...patch };
    let s = serializePrefs(next, location.protocol === 'https:');
    if (!s) { delete next.modes; s = serializePrefs(next, location.protocol === 'https:'); }
    if (s) document.cookie = s;
  } catch { /* cookies blocked: localStorage still works */ }
}
