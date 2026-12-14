import { describe, expect, it } from 'vitest';
import { addDays, dayStart, fmtTime, fmtUtcRange, fromIsoDay, isoDay, setLocale, zoneFor } from './time';

setLocale('en-GB');

const t = Date.parse('2026-12-10T10:00:00Z');

describe('time helpers', () => {
  it('same UTC instant renders per zone', () => {
    expect(fmtTime(t, 'UTC')).toBe('10:00');
    expect(fmtTime(t, 'Europe/Belgrade')).toBe('11:00');
    expect(fmtTime(t, 'America/New_York')).toBe('05:00');
    expect(fmtTime(t, 'Asia/Tokyo')).toBe('19:00');
  });
  it('zoneFor', () => {
    expect(zoneFor('utc', 'Asia/Tokyo')).toBe('UTC');
    expect(zoneFor('local', 'Asia/Tokyo')).toBe('Asia/Tokyo');
  });
  it('dayStart in UTC and local', () => {
    expect(new Date(dayStart(t, 'UTC')).toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(new Date(dayStart(t, 'Asia/Tokyo')).toISOString()).toBe('2026-12-09T15:00:00.000Z');
    expect(new Date(dayStart(t, 'America/New_York')).toISOString()).toBe('2026-12-10T05:00:00.000Z');
  });
  it('addDays and isoDay round trip', () => {
    const d = dayStart(t, 'Europe/Belgrade');
    expect(isoDay(addDays(d, 1, 'Europe/Belgrade'), 'Europe/Belgrade')).toBe('2026-12-11');
    expect(isoDay(addDays(d, -10, 'Europe/Belgrade'), 'Europe/Belgrade')).toBe('2026-11-30');
    expect(fromIsoDay('2026-12-10', 'Europe/Belgrade')).toBe(d);
  });
  it('range string is explicit UTC', () => {
    expect(fmtUtcRange(t, t + 3600000)).toBe('Thu 10 Dec 10:00-11:00 UTC');
  });
  it('last block of the month names the next day', () => {
    const s = Date.parse('2026-12-31T23:30:00Z');
    expect(fmtUtcRange(s, s + 1800000)).toBe('Thu 31 Dec 23:30-00:00 UTC (Fri 1 Jan)');
  });
  it('multi-day range names both days', () => {
    expect(fmtUtcRange(Date.parse('2026-12-10T22:00:00Z'), Date.parse('2026-12-11T02:00:00Z'))).toBe('Thu 10 Dec 22:00 - Fri 11 Dec 02:00 UTC');
  });
  it('weekday names follow the UI locale', () => {
    setLocale('sr-Latn');
    expect(fmtUtcRange(t, t + 3600000)).toMatch(/^čet 10\. dec 10:00-11:00 UTC$/);
    setLocale('en-GB');
  });
});
import { fromWall, toWall } from './time';
describe('typed date-time fields', () => {
  it('round-trips wall clock text in UTC and Europe/Belgrade', () => {
    const ms = Date.parse('2026-12-10T14:30:00Z');
    expect(toWall(ms, 'UTC')).toBe('2026-12-10T14:30');
    expect(toWall(ms, 'Europe/Belgrade')).toBe('2026-12-10T15:30');
    expect(fromWall('2026-12-10T15:30', 'Europe/Belgrade')).toBe(ms);
    expect(fromWall('2026-12-10T14:30', 'UTC')).toBe(ms);
    expect(fromWall('2026-12-10T05:45', 'Asia/Kathmandu')).toBe(Date.parse('2026-12-10T00:00:00Z'));
    expect(fromWall('', 'UTC')).toBeNull();
    expect(fromWall('2026-12-10', 'UTC')).toBeNull();
  });
});
