import type { Booking } from './api';
import { SLOT_MS } from './time';

export interface Span {
  key: string; station: string; callsign: string; band: string; mode: string;
  startMs: number; endMs: number; ids: number[]; note: string;
}

/** Merge adjacent 30-minute rows of the same station/operator/band/mode into spans. */
export function mergeSpans(rows: Booking[]): Span[] {
  const sorted = rows
    .map((b) => ({ ...b, s: Date.parse(b.start) }))
    .sort((a, b) =>
      a.station.localeCompare(b.station) || a.callsign.localeCompare(b.callsign) ||
      a.band.localeCompare(b.band) || a.mode.localeCompare(b.mode) || (a.note ?? '').localeCompare(b.note ?? '') || a.s - b.s);
  const out: Span[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && last.station === r.station && last.callsign === r.callsign && last.band === r.band &&
        last.mode === r.mode && last.note === (r.note ?? '') && last.endMs === r.s) {
      last.endMs = r.s + SLOT_MS;
      last.ids.push(r.id);
    } else {
      out.push({ key: `${r.station}-${r.callsign}-${r.band}-${r.mode}-${r.s}`, station: r.station, callsign: r.callsign,
        band: r.band, mode: r.mode, startMs: r.s, endMs: r.s + SLOT_MS, ids: [r.id], note: r.note ?? '' });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** Assign side-by-side lanes to overlapping spans (greedy). */
export function layoutLanes<T extends { startMs: number; endMs: number }>(spans: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...spans].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const res: (T & { lane: number; lanes: number })[] = [];
  let group: (T & { lane: number; lanes: number })[] = [];
  let groupEnd = -Infinity;
  const laneEnds: number[] = [];
  const flush = () => { for (const g of group) g.lanes = laneEnds.length; group = []; laneEnds.length = 0; };
  for (const s of sorted) {
    if (s.startMs >= groupEnd) { flush(); groupEnd = -Infinity; }
    let lane = laneEnds.findIndex((e) => e <= s.startMs);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(s.endMs); } else laneEnds[lane] = s.endMs;
    const item = { ...s, lane, lanes: 1 };
    group.push(item); res.push(item);
    groupEnd = Math.max(groupEnd, s.endMs);
  }
  flush();
  return res;
}
