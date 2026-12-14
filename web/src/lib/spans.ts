import type { Booking } from './api';
import { SLOT_MS } from './time';

export interface Pair { band: string; mode: string }
export interface Span {
  key: string; station: string; callsign: string;
  /** every band appearing in these slots (config order) and the first of them (for colours) */
  bands: string[]; band: string;
  /** every mode appearing in these slots (config order) */ modes: string[];
  /** the exact (band, mode) pairs held in EVERY slot of this span: the truth (bands x modes may be more than this) */
  pairs: Pair[];
  startMs: number; endMs: number; /** ids of ALL rows (one per slot, band and mode) */ ids: number[]; note: string;
}

/**
 * Group pairs for display without overstating them: bands holding the identical set of modes are listed together.
 * 20m CW + 40m SSB -> [{20m: CW}, {40m: SSB}]; 20m+40m both CW+SSB -> one group {20m,40m x CW,SSB}.
 */
export function groupPairs(pairs: Pair[], bandOrder: string[] = [], modeOrder: string[] = []): { bands: string[]; modes: string[] }[] {
  const rank = (order: string[], m: string) => { const i = order.indexOf(m); return i < 0 ? 999 : i; };
  const cmp = (order: string[], x: string, y: string) => rank(order, x) - rank(order, y) || x.localeCompare(y);
  const byBand = new Map<string, Set<string>>();
  for (const p of pairs) { if (!byBand.has(p.band)) byBand.set(p.band, new Set()); byBand.get(p.band)!.add(p.mode); }
  const groups = new Map<string, { bands: string[]; modes: string[] }>();
  for (const [band, modes] of byBand) {
    const ms = [...modes].sort((a, b) => cmp(modeOrder, a, b));
    const k = ms.join('|');
    const g = groups.get(k);
    if (g) g.bands.push(band); else groups.set(k, { bands: [band], modes: ms });
  }
  const out = [...groups.values()];
  for (const g of out) g.bands.sort((a, b) => cmp(bandOrder, a, b));
  return out.sort((a, b) => cmp(bandOrder, a.bands[0], b.bands[0]));
}

/**
 * Merge bookings into spans: first the rows of one slot (one per band and mode) into the exact set of (band, mode)
 * pairs, then adjacent slots of the same station/operator with an IDENTICAL pair set and the same note. Overlapping
 * bookings with different pairs therefore never turn into a cross product.
 */
export function mergeSpans(rows: Booking[], modeOrder: string[] = [], bandOrder: string[] = []): Span[] {
  const rank = (order: string[], m: string) => { const i = order.indexOf(m); return i < 0 ? 999 : i; };
  const bySlot = new Map<string, { station: string; callsign: string; s: number; note: string; pairs: Pair[]; ids: number[] }>();
  for (const r of rows) {
    const s = Date.parse(r.start);
    const k = [r.station, r.callsign, s].join('|');
    const g = bySlot.get(k);
    if (g) {
      if (!g.pairs.some((p) => p.band === r.band && p.mode === r.mode)) g.pairs.push({ band: r.band, mode: r.mode });
      g.ids.push(r.id);
      if (!g.note && r.note) g.note = r.note;
    } else bySlot.set(k, { station: r.station, callsign: r.callsign, s, note: r.note ?? '', pairs: [{ band: r.band, mode: r.mode }], ids: [r.id] });
  }
  const pairKey = (p: Pair[]) => p.map((x) => `${x.band}/${x.mode}`).join('+');
  const uniq = (xs: string[], order: string[]) => [...new Set(xs)].sort((a, b) => rank(order, a) - rank(order, b) || a.localeCompare(b));
  const slots = [...bySlot.values()].map((g) => {
    const pairs = g.pairs.sort((a, b) => rank(bandOrder, a.band) - rank(bandOrder, b.band) || a.band.localeCompare(b.band) || rank(modeOrder, a.mode) - rank(modeOrder, b.mode) || a.mode.localeCompare(b.mode));
    return { ...g, pairs, pk: pairKey(pairs) };
  });
  slots.sort((a, b) => a.station.localeCompare(b.station) || a.callsign.localeCompare(b.callsign) || a.pk.localeCompare(b.pk) || a.note.localeCompare(b.note) || a.s - b.s);
  const out: Span[] = [];
  let lastKey = '';
  for (const r of slots) {
    const last = out[out.length - 1];
    if (last && last.station === r.station && last.callsign === r.callsign && lastKey === r.pk && last.note === r.note && last.endMs === r.s) {
      last.endMs = r.s + SLOT_MS;
      last.ids.push(...r.ids);
    } else {
      const bands = uniq(r.pairs.map((p) => p.band), bandOrder);
      out.push({ key: `${r.station}-${r.callsign}-${r.pk}-${r.s}`, station: r.station, callsign: r.callsign,
        bands, band: bands[0], modes: uniq(r.pairs.map((p) => p.mode), modeOrder), pairs: r.pairs, startMs: r.s, endMs: r.s + SLOT_MS, ids: [...r.ids], note: r.note });
      lastKey = r.pk;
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
