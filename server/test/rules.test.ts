import { describe, expect, it } from 'vitest';
import { validateConfig } from '../src/config';
import { expandSlots, findConflict, mergeBlocks, parseUtc, windowBounds, type ExistingBooking } from '../src/bookingRules';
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
const base = { station: 'YT26YOTA', band: '20m', mode: 'SSB', userId: 2, slots: [Date.parse('2026-12-10T10:00:00Z')] };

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
  it('user cannot overlap self on same station other band', () => {
    expect(findConflict([ex({ userId: 2, band: '40m' })], base)?.code).toBe('conflict_self');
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
