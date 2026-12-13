import { describe, expect, it } from 'vitest';
import { parsePrefs, sanitizePrefs, serializePrefs, PREFS_MAX_BYTES } from './prefs';

const cookie = (v: unknown) => `a=b; yota_prefs=${encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))}; c=d`;

describe('yota_prefs cookie', () => {
  it('reads valid whitelisted fields', () => {
    expect(parsePrefs(cookie({ lang: 'hu', theme: 'dark', tz: 'local', station: 'YT26YOTA', band: '20m', modes: ['CW', 'FT8'] })))
      .toEqual({ lang: 'hu', theme: 'dark', tz: 'local', station: 'YT26YOTA', band: '20m', modes: ['CW', 'FT8'] });
  });
  it('ignores invalid values, unknown keys, non-objects, bad JSON and oversized cookies', () => {
    expect(parsePrefs(cookie({ lang: 'xx', theme: 'purple', tz: 'mars', station: '<script>', band: 'a b', modes: ['ok', '<x>'], role: 'admin' }))).toEqual({});
    expect(parsePrefs(cookie({ lang: 'en', role: 'admin', admin: true }))).toEqual({ lang: 'en' });
    expect(parsePrefs(cookie('{not json'))).toEqual({});
    expect(parsePrefs(cookie('[1,2]'))).toEqual({});
    expect(parsePrefs(cookie('"str"'))).toEqual({});
    expect(parsePrefs(cookie({ lang: 'en', modes: Array(9).fill('CW') }))).toEqual({ lang: 'en' });
    expect(parsePrefs(cookie({ lang: 'en', pad: 'x'.repeat(800) }))).toEqual({});
    expect(parsePrefs('')).toEqual({});
    expect(parsePrefs('yota_prefs=%E0%A4%A')).toEqual({});
  });
  it('writes a small, attribute-complete cookie and refuses to grow past the cap', () => {
    const s = serializePrefs({ lang: 'sr-Latn', theme: 'system', tz: 'utc', station: 'YU26YOTA', band: '70cm', modes: ['SSB', 'CW'] }, true)!;
    expect(s).toMatch(/^yota_prefs=/);
    expect(s).toContain('Max-Age=31536000');
    expect(s).toContain('SameSite=Lax');
    expect(s).toContain('Secure');
    expect(s).not.toContain('HttpOnly');
    expect(serializePrefs({ lang: 'en' }, false)).not.toContain('Secure');
    expect(decodeURIComponent(s.split(';')[0].slice(11)).length).toBeLessThanOrEqual(PREFS_MAX_BYTES);
    expect(sanitizePrefs({ modes: Array(8).fill('Other') })).toEqual({ modes: Array(8).fill('Other') });
  });
});
