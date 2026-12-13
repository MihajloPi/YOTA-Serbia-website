import { describe, expect, it } from 'vitest';
import { validateConfig } from '../src/config';
import { expandSlots, findConflict, mergeBlocks, parseUtc, readModes, readBands, readChoice, windowBounds, type ExistingBooking } from '../src/bookingRules';
import { buildIcs } from '../src/ics';
import { fmtRangeUtc } from '../src/format';

const cfg = validateConfig({
  year: 2026,
  callsigns: ['YT26YOTA', 'YU26YOTA'],
  allowedPrefixes: ['YT', 'YU'],
  bands: ['20m', '40m'],
  modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z',
  endUtc: '2026-12-31T23:59:59Z',
});
const admin = (s: string, e: string) => expandSlots(cfg, s, e, Date.parse('2026-12-09T00:00:00Z'), true);
const user = (s: string, e: string, now = '2026-12-09T12:10:00Z') => expandSlots(cfg, s, e, Date.parse(now), false);

describe('window', () => {
  it('window end is exclusive Jan 1 00:00Z', () => {
    expect(new Date(windowBounds(cfg).endMs).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
  it('accepts Dec 1 00:00Z start (admin, past)', () => {
    expect(admin('2026-12-01T00:00:00Z', '2026-12-01T00:30:00Z').ok).toBe(true);
  });
  it('accepts last block Dec 31 23:30-24:00', () => {
    expect(user('2026-12-31T23:30:00Z', '2027-01-01T00:00:00Z').ok).toBe(true);
  });
  it('rejects Jan 1 00:00Z block', () => {
    const r = user('2027-01-01T00:00:00Z', '2027-01-01T00:30:00Z');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('out_of_window');
  });
  it('rejects Nov 30 23:30Z block', () => {
    const r = admin('2026-11-30T23:30:00Z', '2026-12-01T00:00:00Z');
    expect(!r.ok && r.error.code).toBe('out_of_window');
  });
});

describe('alignment and format', () => {
  it('rejects non 30-min aligned', () => {
    const r = user('2026-12-10T10:15:00Z', '2026-12-10T10:45:00Z');
    expect(!r.ok && r.error.code).toBe('misaligned');
  });
  it('rejects offsets / missing Z', () => {
    expect(parseUtc('2026-12-10T10:00:00+01:00')).toBeNull();
    expect(parseUtc('2026-12-10T10:00:00')).toBeNull();
    expect(parseUtc(5)).toBeNull();
  });
  it('rejects end <= start', () => {
    const r = user('2026-12-10T10:30:00Z', '2026-12-10T10:00:00Z');
    expect(!r.ok && r.error.code).toBe('invalid_time');
  });
  it('expands to 30-minute slots', () => {
    const r = user('2026-12-10T10:00:00Z', '2026-12-10T12:00:00Z');
    expect(r.ok && r.slots.length).toBe(4);
  });
  it('limits length', () => {
    const r = user('2026-12-10T00:00:00Z', '2026-12-13T00:00:00Z');
    expect(!r.ok && r.error.code).toBe('too_long');
  });
});

describe('past slots', () => {
  it('rejects fully elapsed slot for non-admin', () => {
    const r = user('2026-12-09T11:00:00Z', '2026-12-09T11:30:00Z');
    expect(!r.ok && r.error.code).toBe('in_past');
  });
  it('allows the slot in progress', () => {
    expect(user('2026-12-09T12:00:00Z', '2026-12-09T12:30:00Z').ok).toBe(true);
  });
  it('admin may backfill', () => {
    expect(admin('2026-12-02T10:00:00Z', '2026-12-02T10:30:00Z').ok).toBe(true);
  });
});

const ex = (o: Partial<ExistingBooking>): ExistingBooking => ({
  id: 1, station: 'YT26YOTA', userId: 1, userCallsign: 'YU1AAA', band: '20m', mode: 'SSB',
  slotStartMs: Date.parse('2026-12-10T10:00:00Z'), ...o,
});
const base = { station: 'YT26YOTA', bands: ['20m'], modes: ['SSB'], userId: 2, slots: [Date.parse('2026-12-10T10:00:00Z')] };

describe('conflicts', () => {
  it('same station+band+mode+slot conflicts', () => {
    expect(findConflict([ex({})], base)?.code).toBe('conflict_slot');
  });
  it('different mode allowed', () => expect(findConflict([ex({ mode: 'CW' })], base)).toBeNull());
  it('different band allowed', () => expect(findConflict([ex({ band: '40m' })], base)).toBeNull());
  it('different callsign allowed', () => expect(findConflict([ex({ station: 'YU26YOTA' })], base)).toBeNull());
  it('non-overlapping slot allowed', () =>
    expect(findConflict([ex({ slotStartMs: Date.parse('2026-12-10T10:30:00Z') })], base)).toBeNull());
  it('user cannot double-book across stations', () => {
    const r = findConflict([ex({ userId: 2, station: 'YU26YOTA', band: '40m' })], base);
    expect(r?.code).toBe('conflict_self');
  });
  it('user MAY overlap self on the same station on another band (several bands at once)', () => {
    expect(findConflict([ex({ userId: 2, band: '40m' })], base)).toBeNull();
  });
});

describe('several modes per booking', () => {
  const t = (h: string) => Date.parse(`2026-12-10T${h}:00Z`);
  const me = { ...base, userId: 1 };
  it('the same user may hold more modes on the same station and band', () => {
    expect(findConflict([ex({ mode: 'CW' })], { ...me, modes: ['SSB', 'FT8'] })).toBeNull();
  });
  it('but not the same band+mode again, nor the other station at the same time', () => {
    expect(findConflict([ex({ mode: 'CW' })], { ...me, modes: ['CW', 'FT8'] })?.code).toBe('conflict_slot');
    expect(findConflict([ex({ mode: 'CW' })], { ...me, bands: ['40m'], modes: ['FT8'] })).toBeNull();
    expect(findConflict([ex({ mode: 'CW' })], { ...me, station: 'YU26YOTA', modes: ['FT8'] })?.code).toBe('conflict_self');
  });
  it('lists every clashing mode and is all-or-nothing across modes', () => {
    const r = findConflict([ex({ id: 1, mode: 'SSB' }), ex({ id: 2, mode: 'CW' }), ex({ id: 3, mode: 'FT8' })], { ...base, modes: ['CW', 'SSB', 'RTTY'] });
    expect(r?.code).toBe('conflict_slot');
    expect(r?.conflicts?.[0].modes.sort()).toEqual(['CW', 'SSB']);
    expect(r?.message).toMatch(/on 20m (CW\+SSB|SSB\+CW) is already booked by YU1AAA/);
  });
  it('merges by user + station + SET of bands + SET of modes (hours counted once)', () => {
    const rows = [
      ex({ id: 1, band: '20m', mode: 'SSB', slotStartMs: t('10:00') }), ex({ id: 2, band: '40m', mode: 'SSB', slotStartMs: t('10:00') }),
      ex({ id: 3, band: '20m', mode: 'SSB', slotStartMs: t('10:30') }), ex({ id: 4, band: '40m', mode: 'SSB', slotStartMs: t('10:30') }),
      ex({ id: 5, band: '20m', mode: 'SSB', slotStartMs: t('11:00') }),
    ];
    const m = mergeBlocks(rows, [], ['20m', '40m']);
    expect(m.map((b) => [b.bands.join('+'), b.startMs, b.endMs, b.ids.length])).toEqual([['20m+40m', t('10:00'), t('11:00'), 4], ['20m', t('11:00'), t('11:30'), 1]]);
    const ics = buildIcs('YT26YOTA', 2026, m, t('09:00'));
    expect(ics).toContain('SUMMARY:YT26YOTA: YU1AAA 20m+40m SSB');
  });
  it('a request of several bands x modes conflicts per combination and lists every clashing band', () => {
    const rows = [ex({ id: 1, band: '20m', mode: 'SSB' }), ex({ id: 2, band: '40m', mode: 'SSB' }), ex({ id: 3, band: '40m', mode: 'CW' })];
    const r = findConflict(rows, { ...base, bands: ['20m', '40m'], modes: ['SSB', 'FT8'], bandOrder: ['20m', '40m'] });
    expect(r?.code).toBe('conflict_slot');
    expect(r?.conflicts?.[0].bands).toEqual(['20m', '40m']);
    expect(r?.conflicts?.[0].modes).toEqual(['SSB']);
    expect(findConflict(rows, { ...base, bands: ['20m'], modes: ['FT8'] })).toBeNull();
  });
  it('reads bands[] or a single band; caps bands x modes at 12', () => {
    expect(readBands(cfg, { band: '20m' })).toEqual({ ok: true, bands: ['20m'] });
    expect(readBands(cfg, { bands: ['40m', '20m', '40m'] })).toEqual({ ok: true, bands: ['20m', '40m'] });
    expect(readBands(cfg, { bands: [] })).toMatchObject({ ok: false });
    expect(readBands(cfg, { bands: ['99m'] })).toMatchObject({ ok: false, error: { code: 'invalid_band' } });
    const wide = validateConfig({ ...cfg, bands: ['1m', '2m', '3m', '4m'], modes: ['a', 'b', 'c', 'd', 'e', 'f'] });
    expect(readChoice(wide, { bands: wide.bands, modes: wide.modes })).toMatchObject({ ok: false, error: { code: 'too_many_combinations' } });
    expect(readChoice(wide, { bands: wide.bands.slice(0, 2), modes: wide.modes })).toMatchObject({ ok: true });
  });
  it('config bands may be names or {name, mhz}', () => {
    const c = validateConfig({ ...cfg, bands: ['10m', { name: '20m', mhz: '14' }, { name: 'Satellite' }] });
    expect(c.bands).toEqual(['10m', '20m', 'Satellite']);
    expect(c.bandMhz).toEqual({ '20m': '14' });
    expect(validateConfig(cfg).bandMhz).toEqual({});
    expect(() => validateConfig({ ...cfg, bands: [{ name: '20m', mhz: 'fast' }] })).toThrow(/mhz/);
    expect(() => validateConfig({ ...cfg, bands: ['20m', '20m'] })).toThrow(/twice/);
  });
  it('merges by user + station + band + SET of modes', () => {
    const rows = [
      ex({ id: 1, mode: 'SSB', slotStartMs: t('10:00') }), ex({ id: 2, mode: 'CW', slotStartMs: t('10:00') }),
      ex({ id: 3, mode: 'CW', slotStartMs: t('10:30') }), ex({ id: 4, mode: 'SSB', slotStartMs: t('10:30') }),
      ex({ id: 5, mode: 'SSB', slotStartMs: t('11:00') }),
    ];
    const m = mergeBlocks(rows);
    expect(m.map((b) => [b.modes.join('+'), b.startMs, b.endMs, b.ids.length])).toEqual([['CW+SSB', t('10:00'), t('11:00'), 4], ['SSB', t('11:00'), t('11:30'), 1]]);
  });
  it('the feed has one event per merged span', () => {
    const ics = buildIcs('YT26YOTA', 2026, mergeBlocks([ex({ id: 1, mode: 'CW', slotStartMs: t('10:00') }), ex({ id: 2, mode: 'FT8', slotStartMs: t('10:00') })]), t('09:00'));
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('SUMMARY:YT26YOTA: YU1AAA 20m CW+FT8');
  });
  it('reads modes[] or a single mode, de-duplicates in config order, validates and caps', () => {
    expect(readModes(cfg, { mode: 'CW' })).toEqual({ ok: true, modes: ['CW'] });
    expect(readModes(cfg, { modes: ['CW', 'SSB', 'CW'] })).toEqual({ ok: true, modes: ['SSB', 'CW'] });
    expect(readModes(cfg, { modes: [] })).toMatchObject({ ok: false });
    expect(readModes(cfg, { modes: ['SSB', 'XXX'] })).toMatchObject({ ok: false });
    expect(readModes(cfg, { modes: 'SSB' })).toMatchObject({ ok: false });
    expect(readModes(cfg, {})).toMatchObject({ ok: false });
    const many = validateConfig({ ...cfg, modes: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] });
    expect(readModes(many, { modes: many.modes })).toMatchObject({ ok: false, error: { code: 'too_many_modes' } });
  });
});

describe('mergeBlocks / ics / callsign', () => {
  const t = (h: string) => Date.parse(`2026-12-10T${h}:00Z`);
  it('merges adjacent same op/band/mode', () => {
    const m = mergeBlocks([ex({ id: 1, slotStartMs: t('10:00') }), ex({ id: 2, slotStartMs: t('10:30') }), ex({ id: 3, slotStartMs: t('11:30') })]);
    expect(m.length).toBe(2);
    expect(m[0].endMs).toBe(t('11:00'));
  });
  it('ics has UTC events and CRLF', () => {
    const ics = buildIcs('YT26YOTA', 2026, mergeBlocks([ex({ slotStartMs: t('10:00') })]), t('09:00'));
    expect(ics).toContain('DTSTART:20261210T100000Z');
    expect(ics).toContain('DTEND:20261210T103000Z');
    expect(ics).toContain('\r\nEND:VCALENDAR\r\n');
  });
  it('conflict names the whole clashing range', () => {
    const slots = [t('10:00'), t('10:30'), t('11:00'), t('11:30')];
    const r = findConflict([ex({ id: 1, slotStartMs: t('10:30') }), ex({ id: 2, slotStartMs: t('11:00') })], { ...base, slots });
    expect(r?.rangeStart).toBe('2026-12-10T10:30:00Z');
    expect(r?.rangeEnd).toBe('2026-12-10T11:30:00Z');
    expect(r?.message).toContain('Thu 10 Dec 10:30-11:30 UTC');
    expect(r?.message).not.toMatch(/T\d\d:\d\d:\d\dZ/);
  });
});

describe('config', () => {
  it('rejects bad config', () => {
    expect(() => validateConfig({ year: 2026 })).toThrow();
  });
});

describe('fmtRangeUtc', () => {
  const t = (s: string) => Date.parse(s);
  it('same day', () => expect(fmtRangeUtc(t('2026-12-10T12:00:00Z'), t('2026-12-10T14:00:00Z'))).toBe('Thu 10 Dec 12:00-14:00 UTC'));
  it('last block of the month ends at 00:00 next day', () =>
    expect(fmtRangeUtc(t('2026-12-31T23:30:00Z'), t('2027-01-01T00:00:00Z'))).toBe('Thu 31 Dec 23:30-00:00 UTC (Fri 1 Jan)'));
  it('multi-day', () =>
    expect(fmtRangeUtc(t('2026-12-10T22:00:00Z'), t('2026-12-11T02:00:00Z'))).toBe('Thu 10 Dec 22:00 - Fri 11 Dec 02:00 UTC'));
});
