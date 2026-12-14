import type { EventConfig } from './config';
import { fmtRangeUtc } from './format';

export const SLOT_MS = 30 * 60 * 1000;
export const MAX_BLOCKS_PER_REQUEST = 96; // 48 hours
/** Bands x modes of one booking: each combination is one row per 30-minute block. */

export type RuleCode =
  | 'invalid_time'
  | 'misaligned'
  | 'out_of_window'
  | 'in_past'
  | 'too_long'
  | 'invalid_station'
  | 'invalid_band'
  | 'invalid_mode'
  | 'conflict_slot'
  | 'conflict_self'
  | 'conflict_operator';

export interface RuleError {
  code: RuleCode;
  message: string;
  status: 400 | 409;
  slot?: string;
  rangeStart?: string;
  rangeEnd?: string;
  with?: { id: number; station: string; band: string; bands: string[]; mode: string; modes: string[]; callsign: string };
  /** Every clashing holder with its full clashing range inside the request. */
  conflicts?: Conflict[];
}

export interface Conflict {
  kind: 'slot' | 'self';
  callsign: string;
  station: string;
  /** First clashing band (kept for older clients); see `bands`. */
  band: string;
  /** Every clashing band of this holder in this range. */
  bands: string[];
  /** First clashing mode (kept for older clients); see `modes`. */
  mode: string;
  /** Every clashing mode of this holder in this range. */
  modes: string[];
  rangeStart: string;
  rangeEnd: string;
}

export type Result<T> = ({ ok: true } & T) | { ok: false; error: RuleError };

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

/**
 * May an operator no longer cancel this block? True once it has started, or when it starts in less than `lockHours`
 * (exactly `lockHours` ahead is still allowed). The admin is never locked.
 */
export const cancelLocked = (slotStartMs: number, nowMs: number, lockHours: number) =>
  nowMs >= slotStartMs || slotStartMs - nowMs < lockHours * 3600_000;

export function toIso(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/** Strict parse: must be ISO-8601 with trailing Z. */
export function parseUtc(s: unknown): number | null {
  if (typeof s !== 'string' || !ISO_UTC.test(s)) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

/** Window in ms; end is exclusive. An end like 23:59:59Z is treated as the end of that minute/day (+1s). */
export function windowBounds(cfg: EventConfig): { startMs: number; endMs: number } {
  const startMs = Date.parse(cfg.startUtc);
  let endMs = Date.parse(cfg.endUtc);
  if (endMs % 60000 === 59000) endMs += 1000;
  return { startMs, endMs };
}

export function validateChoice(cfg: EventConfig, station: unknown, band?: unknown, mode?: unknown): RuleError | null {
  if (typeof station !== 'string' || !cfg.callsigns.includes(station.toUpperCase()))
    return { code: 'invalid_station', status: 400, message: 'Unknown station callsign.' };
  if (band !== undefined && (typeof band !== 'string' || !cfg.bands.includes(band)))
    return { code: 'invalid_band', status: 400, message: 'Unknown band.' };
  if (mode !== undefined && (typeof mode !== 'string' || !cfg.modes.includes(mode)))
    return { code: 'invalid_mode', status: 400, message: 'Unknown mode.' };
  return null;
}

/**
 * Modes of a request: `modes` (array) or, for older clients, a single `mode`. Validated against the config,
 * de-duplicated and returned in config order. At least one; any number up to every mode in the config.
 */
export function readModes(cfg: EventConfig, body: { mode?: unknown; modes?: unknown }): Result<{ modes: string[] }> {
  const bad = (code: RuleCode, message: string): { ok: false; error: RuleError } => ({ ok: false, error: { code, message, status: 400 } });
  const raw = body.modes !== undefined && body.modes !== null ? body.modes : body.mode !== undefined && body.mode !== null ? [body.mode] : [];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 1000) return bad('invalid_mode', 'Choose at least one mode.');
  if (!raw.every((m) => typeof m === 'string' && cfg.modes.includes(m))) return bad('invalid_mode', 'Unknown mode.');
  const modes = cfg.modes.filter((m) => raw.includes(m));
  return { ok: true, modes };
}

/**
 * Bands of a request: `bands` (array) or, for older clients, a single `band`. Validated against the config,
 * de-duplicated and returned in config order. At least one.
 */
export function readBands(cfg: EventConfig, body: { band?: unknown; bands?: unknown }): Result<{ bands: string[] }> {
  const bad = (code: RuleCode, message: string): { ok: false; error: RuleError } => ({ ok: false, error: { code, message, status: 400 } });
  const raw = body.bands !== undefined && body.bands !== null ? body.bands : body.band !== undefined && body.band !== null ? [body.band] : [];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 1000) return bad('invalid_band', 'Choose at least one band.');
  if (!raw.every((b) => typeof b === 'string' && cfg.bands.includes(b))) return bad('invalid_band', 'Unknown band.');
  return { ok: true, bands: cfg.bands.filter((b) => raw.includes(b)) };
}

/** One call for a request body: bands and modes (no cap: all bands x all modes is allowed). */
export function readChoice(cfg: EventConfig, body: { band?: unknown; bands?: unknown; mode?: unknown; modes?: unknown }): Result<{ bands: string[]; modes: string[] }> {
  const rb = readBands(cfg, body);
  if (!rb.ok) return rb;
  const rm = readModes(cfg, body);
  if (!rm.ok) return rm;
  return { ok: true, bands: rb.bands, modes: rm.modes };
}

/** Validate a start/end range and expand it into 30-minute slot starts (epoch ms). */
export function expandSlots(
  cfg: EventConfig,
  start: unknown,
  end: unknown,
  nowMs: number,
  isAdmin: boolean,
  maxBlocks: number = MAX_BLOCKS_PER_REQUEST,
): Result<{ slots: number[] }> {
  const s = parseUtc(start);
  const e = parseUtc(end);
  const fail = (code: RuleCode, message: string): { ok: false; error: RuleError } => ({
    ok: false,
    error: { code, message, status: 400 },
  });
  if (s === null || e === null) return fail('invalid_time', 'start and end must be ISO-8601 UTC timestamps ending in Z.');
  if (e <= s) return fail('invalid_time', 'end must be after start.');
  if (s % SLOT_MS !== 0 || e % SLOT_MS !== 0) return fail('misaligned', 'Times must be aligned to :00 or :30 UTC.');
  const { startMs, endMs } = windowBounds(cfg);
  if (s < startMs || e > endMs) return fail('out_of_window', 'Bookings are only allowed inside the event window (UTC).');
  const n = (e - s) / SLOT_MS;
  if (n > maxBlocks) return fail('too_long', `At most ${maxBlocks} blocks (${maxBlocks / 2} h) per booking.`);
  if (!isAdmin && e <= nowMs) return fail('in_past', 'That time has already passed.');
  if (!isAdmin && s < nowMs - (nowMs % SLOT_MS)) {
    // partially elapsed first block is allowed; fully elapsed blocks are not
    return fail('in_past', 'Part of that range has already passed.');
  }
  const slots: number[] = [];
  for (let t = s; t < e; t += SLOT_MS) slots.push(t);
  return { ok: true, slots };
}

export interface ExistingBooking {
  id: number;
  station: string;
  userId: number;
  userCallsign: string;
  band: string;
  /** One row per band and mode: a booking with several bands and modes is several rows. */
  mode: string;
  slotStartMs: number;
  note?: string;
}

/**
 * Conflict rules (all-or-nothing across the requested blocks, bands and modes):
 *  - same station + same band + same mode + same slot => rejected (whoever holds it, you included)
 *  - the same user in the same slot on the OTHER station => rejected (one person, one radio); any bands and modes on
 *    the same station are fine, they may be operated at the same time
 *  - everything else may overlap
 * The error lists every clashing holder with full contiguous ranges and all clashing bands and modes; code/range/with describe the first one.
 */
export function findConflict(
  existing: ExistingBooking[],
  req: { station: string; bands: string[]; modes: string[]; userId: number; slots: number[]; modeOrder?: string[]; bandOrder?: string[] },
): RuleError | null {
  const rankIn = (order: string[] | undefined, v: string) => { const i = order?.indexOf(v) ?? -1; return i < 0 ? 999 : i; };
  const wanted = new Set(req.slots);
  const hits: { kind: 'slot' | 'self'; b: ExistingBooking }[] = [];
  for (const b of existing) {
    if (!wanted.has(b.slotStartMs)) continue;
    if (b.station === req.station && req.bands.includes(b.band) && req.modes.includes(b.mode)) hits.push({ kind: 'slot', b });
    else if (b.userId === req.userId && b.station !== req.station) hits.push({ kind: 'self', b });
  }
  if (!hits.length) return null;

  // contiguous ranges per holder, band and mode, then holders with identical ranges are merged into one entry listing their bands and modes
  const key = (h: (typeof hits)[number]) => [h.kind === 'slot' ? 0 : 1, h.b.userCallsign, h.b.station, h.b.band, h.b.mode].join('|');
  hits.sort((x, y) => key(x).localeCompare(key(y)) || x.b.slotStartMs - y.b.slotStartMs);
  const runs: { key: string; kind: 'slot' | 'self'; b: ExistingBooking; start: number; end: number }[] = [];
  for (const h of hits) {
    const last = runs[runs.length - 1];
    if (last && last.key === key(h) && last.end === h.b.slotStartMs) last.end += SLOT_MS;
    else runs.push({ key: key(h), kind: h.kind, b: h.b, start: h.b.slotStartMs, end: h.b.slotStartMs + SLOT_MS });
  }
  const groups: { kind: 'slot' | 'self'; b: ExistingBooking; start: number; end: number; bands: string[]; modes: string[] }[] = [];
  for (const r of runs) {
    const g = groups.find((x) => x.kind === r.kind && x.b.userCallsign === r.b.userCallsign && x.b.station === r.b.station && x.start === r.start && x.end === r.end);
    if (g) {
      if (!g.bands.includes(r.b.band)) g.bands.push(r.b.band);
      if (!g.modes.includes(r.b.mode)) g.modes.push(r.b.mode);
    } else groups.push({ kind: r.kind, b: r.b, start: r.start, end: r.end, bands: [r.b.band], modes: [r.b.mode] });
  }
  for (const g of groups) {
    g.modes.sort((a, b) => rankIn(req.modeOrder, a) - rankIn(req.modeOrder, b) || a.localeCompare(b)); // config order, as everywhere else
    g.bands.sort((a, b) => rankIn(req.bandOrder, a) - rankIn(req.bandOrder, b) || a.localeCompare(b));
  }
  groups.sort((x, y) => (x.kind === y.kind ? x.start - y.start : x.kind === 'slot' ? -1 : 1));
  const conflicts: Conflict[] = groups.map((g) => ({
    kind: g.kind,
    callsign: g.b.userCallsign,
    station: g.b.station,
    band: g.bands[0],
    bands: g.bands,
    mode: g.modes[0],
    modes: g.modes,
    rangeStart: toIso(g.start),
    rangeEnd: toIso(g.end),
  }));
  const first = groups[0];
  const message = conflicts
    .map((c) => {
      const range = fmtRangeUtc(Date.parse(c.rangeStart), Date.parse(c.rangeEnd), 'en');
      const m = c.modes.join(', ');
      const bd = c.bands.join(', ');
      return c.kind === 'slot'
        ? `${c.station} is already booked by ${c.callsign} (bands: ${bd}; modes: ${m}): ${range}.`
        : `You already have a booking (${c.station}; bands: ${bd}; modes: ${m}): ${range}.`;
    })
    .join(' ');
  return {
    code: first.kind === 'slot' ? 'conflict_slot' : 'conflict_self',
    status: 409,
    slot: conflicts[0].rangeStart,
    rangeStart: conflicts[0].rangeStart,
    rangeEnd: conflicts[0].rangeEnd,
    with: { id: first.b.id, station: first.b.station, band: first.bands[0], bands: first.bands, mode: first.modes[0], modes: first.modes, callsign: first.b.userCallsign },
    conflicts,
    message,
  };
}

export interface Block {
  station: string;
  userCallsign: string;
  /** Every band appearing in these blocks (config order); with `pairs` this can be MORE than one slot holds per mode. */
  bands: string[];
  /** Every mode appearing in these blocks (config order). */
  modes: string[];
  /** The exact (band, mode) pairs held in every slot of this span: what is really booked (config order). */
  pairs: { band: string; mode: string }[];
  startMs: number;
  endMs: number;
  /** Every row id (all bands and modes of all blocks). */
  ids: number[];
  note: string;
}

/**
 * Group pairs for display without overstating them: bands that hold the identical set of modes are listed together.
 * 20m CW + 40m SSB -> [{20m: CW}, {40m: SSB}]; 20m+40m both CW+SSB -> one group {20m,40m x CW,SSB}.
 */
export function groupPairs(pairs: { band: string; mode: string }[], bandOrder: string[] = [], modeOrder: string[] = []): { bands: string[]; modes: string[] }[] {
  const rank = (order: string[], m: string) => { const i = order.indexOf(m); return i < 0 ? 999 : i; };
  // without a config order the order the pairs came in is kept
  const cmp = (order: string[], x: string, y: string) => (order.length ? rank(order, x) - rank(order, y) || x.localeCompare(y) : 0);
  const byBand = new Map<string, Set<string>>();
  for (const p of pairs) {
    if (!byBand.has(p.band)) byBand.set(p.band, new Set());
    byBand.get(p.band)!.add(p.mode);
  }
  const groups = new Map<string, { bands: string[]; modes: string[] }>();
  for (const [band, modes] of byBand) {
    const ms = [...modes].sort((a, b) => cmp(modeOrder, a, b));
    const k = ms.join('|');
    const g = groups.get(k);
    if (g) g.bands.push(band);
    else groups.set(k, { bands: [band], modes: ms });
  }
  const out = [...groups.values()];
  for (const g of out) g.bands.sort((a, b) => cmp(bandOrder, a, b));
  return out.sort((a, b) => cmp(bandOrder, a.bands[0], b.bands[0]));
}

/**
 * Merge rows into spans: first one entry per slot (station, operator) with the exact set of (band, mode) pairs it holds,
 * then adjacent slots with IDENTICAL pair sets (and note) become one span. Overlapping bookings of one operator with
 * different pairs therefore never turn into a cross product. Hours are counted once however many rows a slot has.
 */
export function mergeBlocks(rows: ExistingBooking[], modeOrder: string[] = [], bandOrder: string[] = []): Block[] {
  const rank = (order: string[], m: string) => { const i = order.indexOf(m); return i < 0 ? 999 : i; };
  const slots = new Map<string, { station: string; userCallsign: string; slot: number; pairs: { band: string; mode: string }[]; ids: number[]; note: string }>();
  for (const r of rows) {
    const k = [r.station, r.userCallsign, r.slotStartMs].join('|');
    const s = slots.get(k);
    if (s) {
      if (!s.pairs.some((p) => p.band === r.band && p.mode === r.mode)) s.pairs.push({ band: r.band, mode: r.mode });
      s.ids.push(r.id);
    } else slots.set(k, { station: r.station, userCallsign: r.userCallsign, slot: r.slotStartMs, pairs: [{ band: r.band, mode: r.mode }], ids: [r.id], note: r.note ?? '' });
  }
  const pairKey = (p: { band: string; mode: string }[]) => p.map((x) => `${x.band}/${x.mode}`).join('+');
  const sorted = [...slots.values()]
    .map((s) => {
      const pairs = s.pairs.sort((a, b) => rank(bandOrder, a.band) - rank(bandOrder, b.band) || a.band.localeCompare(b.band) || rank(modeOrder, a.mode) - rank(modeOrder, b.mode) || a.mode.localeCompare(b.mode));
      return { ...s, pairs, key: pairKey(pairs) };
    })
    .sort((a, b) => a.station.localeCompare(b.station) || a.userCallsign.localeCompare(b.userCallsign) || a.key.localeCompare(b.key) || a.note.localeCompare(b.note) || a.slot - b.slot);
  const uniq = (xs: string[], order: string[]) => [...new Set(xs)].sort((a, b) => rank(order, a) - rank(order, b) || a.localeCompare(b));
  const out: Block[] = [];
  let lastKey = '';
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && last.station === r.station && last.userCallsign === r.userCallsign && lastKey === r.key && last.note === r.note && last.endMs === r.slot) {
      last.endMs = r.slot + SLOT_MS;
      last.ids.push(...r.ids);
    } else {
      out.push({
        station: r.station, userCallsign: r.userCallsign, bands: uniq(r.pairs.map((p) => p.band), bandOrder), modes: uniq(r.pairs.map((p) => p.mode), modeOrder),
        pairs: r.pairs, startMs: r.slot, endMs: r.slot + SLOT_MS, ids: [...r.ids], note: r.note,
      });
      lastKey = r.key;
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}
