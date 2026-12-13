import type { Booking } from './api';
import { SLOT_MS } from './time';

export interface Span {
  key: string; station: string; callsign: string; band: string; /** every mode held in these slots, sorted */ modes: string[];
  startMs: number; endMs: number; /** ids of ALL rows (one per slot and mode) */ ids: number[]; note: string;
}

/**
 * Merge bookings into spans: first the rows of one slot (one per mode) into a mode set, then adjacent slots of the same
 * station/operator/band with the SAME set of modes and the same note.
 */
export function mergeSpans(rows: Booking[], order: string[] = []): Span[] {
  const rank = (m: string) => { const i = order.indexOf(m); return i < 0 ? 999 : i; };
  const bySlot = new Map<string, { station: string; callsign: string; band: string; s: number; note: string; modes: string[]; ids: number[] }>();
  for (const r of rows) {
    const s = Date.parse(r.start);
    const k = [r.station, r.callsign, r.band, s].join('|');
    const g = bySlot.get(k);
    if (g) { if (!g.modes.includes(r.mode)) g.modes.push(r.mode); g.ids.push(r.id); if (!g.note && r.note) g.note = r.note; }
    else bySlot.set(k, { station: r.station, callsign: r.callsign, band: r.band, s, note: r.note ?? '', modes: [r.mode], ids: [r.id] });
  }
  const slots = [...bySlot.values()].map((g) => ({ ...g, modes: g.modes.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)) }));
  slots.sort((a, b) =>
    a.station.localeCompare(b.station) || a.callsign.localeCompare(b.callsign) || a.band.localeCompare(b.band) ||
    a.modes.join('+').localeCompare(b.modes.join('+')) || a.note.localeCompare(b.note) || a.s - b.s);
  const out: Span[] = [];
  for (const r of slots) {
    const last = out[out.length - 1];
    if (last && last.station === r.station && last.callsign === r.callsign && last.band === r.band &&
        last.modes.join('+') === r.modes.join('+') && last.note === r.note && last.endMs === r.s) {
      last.endMs = r.s + SLOT_MS;
      last.ids.push(...r.ids);
    } else {
      out.push({ key: `${r.station}-${r.callsign}-${r.band}-${r.modes.join('+')}-${r.s}`, station: r.station, callsign: r.callsign,
        band: r.band, modes: r.modes, startMs: r.s, endMs: r.s + SLOT_MS, ids: [...r.ids], note: r.note });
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
