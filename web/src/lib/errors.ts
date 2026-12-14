import { ApiError } from './api';
import { useApp } from './state';
import { useI18n } from '../i18n';
import { fmtLocalRange, fmtUtcRange } from './time';
import { eventBounds } from './eventWindow';
import type { Key } from '../i18n/en';
import { useTerm } from './terms';

interface Clash { kind: 'slot' | 'self'; callsign: string; station: string; band: string; bands?: string[]; mode: string; modes?: string[]; rangeStart: string; rangeEnd: string }

/** Turns any thrown error into a localized message using the server's stable error `code`; falls back to the English message. */
/** "40 s" or "5 min": long waits are given in minutes. */
export function waitText(t: (k: never, p?: Record<string, string | number>) => string, secs: number): string {
  return secs >= 90 ? t('wait.min' as never, { n: Math.ceil(secs / 60) }) : t('wait.sec' as never, { n: Math.max(1, Math.ceil(secs)) });
}

export function useErrorText(): (e: unknown) => string {
  const { t, has } = useI18n();
  const { config, tzMode, localTz } = useApp();
  const term = useTerm();
  return (e: unknown) => {
    if (!(e instanceof ApiError)) return t('err.generic');
    const rangeText = (from: string, to: string) => {
      const s = Date.parse(from), end = Date.parse(to);
      // with Local display on, show the local time next to UTC
      return tzMode === 'local' ? `${fmtUtcRange(s, end)} / ${fmtLocalRange(s, end, localTz)}` : fmtUtcRange(s, end);
    };
    const clashes = e.data.conflicts as Clash[] | undefined;
    if (clashes?.length) {
      return clashes
        .map((c) => {
          const key: Key = c.kind === 'slot' ? 'err.conflict_slot' : e.code === 'conflict_self' ? 'err.conflict_self' : 'err.conflict_operator';
          return t(key, { station: c.station, band: (c.bands?.length ? c.bands : [c.band]).map(term).join(', '), mode: (c.modes?.length ? c.modes : [c.mode]).map(term).join(', '), callsign: c.callsign, range: rangeText(c.rangeStart, c.rangeEnd) });
        })
        .concat(e.code === 'conflict_slot' ? [t('err.conflict_hint')] : [])
        .join('\n');
    }
    const key = e.code === 'invalid_callsign' && e.data.reason === 'foreign' ? 'err.foreign_callsign' : `err.${e.code}`;
    if (!has(key)) return e.message || t('err.generic');
    const d = e.data as {
      retryAfter?: number; attemptsLeft?: number; rangeStart?: string; rangeEnd?: string;
      with?: { station: string; band: string; mode: string; callsign: string };
    };
    const params: Record<string, string | number> = {
      s: waitText(t as never, d.retryAfter ?? 0),
      left: d.attemptsLeft ?? 0,
      prefixes: (config?.allowedPrefixes ?? ['YT', 'YU']).join(' / '),
      example: `${config?.allowedPrefixes?.[0] ?? 'YU'}1ABC`,
    };
    if (config) Object.assign(params, eventBounds(config));
    if (d.with) Object.assign(params, { station: d.with.station, band: d.with.band, mode: d.with.mode, callsign: d.with.callsign });
    if (d.rangeStart && d.rangeEnd) params.range = rangeText(d.rangeStart, d.rangeEnd);
    const text = t(key as never, params);
    return e.code === 'invalid_code' && (d.attemptsLeft ?? 0) > 0 ? `${text} ${t('err.attemptsLeft', params)}` : text;
  };
}
