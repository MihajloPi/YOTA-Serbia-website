import { describe, expect, it } from 'vitest';
import { groupPairs, mergeSpans } from './spans';
import type { Booking } from './api';

const row = (id: number, band: string, mode: string, start: string): Booking => ({
  id, station: 'YT26YOTA', callsign: 'YU1AAA', band, mode, start: `2026-12-10T${start}:00Z`, end: `2026-12-10T${start}:00Z`, note: '',
});
const bands = ['20m', '40m'];
const modes = ['SSB', 'CW'];

describe('spans from exact band/mode pairs', () => {
  it('overlapping bookings are not a cross product', () => {
    const rows: Booking[] = [];
    let id = 1;
    for (const s of ['11:00', '11:30', '12:00', '12:30']) rows.push(row(id++, '20m', 'CW', s));
    for (const s of ['11:30', '12:00']) rows.push(row(id++, '40m', 'SSB', s));
    const spans = mergeSpans(rows, modes, bands);
    expect(spans.map((s) => s.pairs.map((p) => `${p.band}/${p.mode}`).join(','))).toEqual(['20m/CW', '20m/CW,40m/SSB', '20m/CW']);
    expect(groupPairs(spans[1].pairs, bands, modes)).toEqual([{ bands: ['20m'], modes: ['CW'] }, { bands: ['40m'], modes: ['SSB'] }]);
  });
  it('identical pair sets merge, a full cross product is one group', () => {
    const rows: Booking[] = [];
    let id = 1;
    for (const s of ['10:00', '10:30']) for (const b of bands) for (const m of modes) rows.push(row(id++, b, m, s));
    const spans = mergeSpans(rows, modes, bands);
    expect(spans).toHaveLength(1);
    expect(spans[0].ids).toHaveLength(8);
    expect(groupPairs(spans[0].pairs, bands, modes)).toEqual([{ bands, modes }]);
  });
});
