import type { EventConfig } from './config';
import { fmtRangeUtc } from './format';

export const SLOT_MS = 30 * 60 * 1000;
export const MAX_BLOCKS_PER_REQUEST = 96; // 48 hours
/** One booking may hold at most this many modes (rows = blocks x modes). */
export const MAX_MODES = 6;

export type RuleCode =
  | 'invalid_time'
  | 'misaligned'
  | 'out_of_window'
  | 'in_past'
  | 'too_long'
  | 'invalid_station'
  | 'invalid_band'
  | 'invalid_mode'
  | 'too_many_modes'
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
  with?: { id: number; station: string; band: string; mode: string; modes: string[]; callsign: string };
  /** Every clashing holder with its full clashing range inside the request. */
  conflicts?: Conflict[];
}

export interface Conflict {
  kind: 'slot' | 'self';
  callsign: string;
  station: string;
  band: string;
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

export function validateChoice(cfg: EventConfig, station: unknown, band: unknown, mode?: unknown): RuleError | null {
  if (typeof station !== 'string' || !cfg.callsigns.includes(station.toUpperCase()))
    return { code: 'invalid_station', status: 400, message: 'Unknown station callsign.' };
  if (typeof band !== 'string' || !cfg.bands.includes(band))
    return { code: 'invalid_band', status: 400, message: 'Unknown band.' };
  if (mode !== undefined && (typeof mode !== 'string' || !cfg.modes.includes(mode)))
    return { code: 'invalid_mode', status: 400, message: 'Unknown mode.' };
  return null;
}

/**
 * Modes of a request: `modes` (array) or, for older clients, a single `mode`. Validated against the config,
 * de-duplicated and returned in config order. At least one, at most MAX_MODES.
 */
export function readModes(cfg: EventConfig, body: { mode?: unknown; modes?: unknown }): Result<{ modes: string[] }> {
  const bad = (code: RuleCode, message: string): { ok: false; error: RuleError } => ({ ok: false, error: { code, message, status: 400 } });
  const raw = body.modes !== undefined && body.modes !== null ? body.modes : body.mode !== undefined && body.mode !== null ? [body.mode] : [];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) return bad('invalid_mode', 'Choose at least one mode.');
  if (!raw.every((m) => typeof m === 'string' && cfg.modes.includes(m))) return bad('invalid_mode', 'Unknown mode.');
  const modes = cfg.modes.filter((m) => raw.includes(m));
  if (modes.length > MAX_MODES) return bad('too_many_modes', `At most ${MAX_MODES} modes per booking.`);
  return { ok: true, modes };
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
  /** One row per mode: a booking with several modes is several rows. */
  mode: string;
  slotStartMs: number;
  note?: string;
}

/**
 * Conflict rules (all-or-nothing across the requested blocks and modes):
 *  - same station + same band + same mode + same slot => rejected (whoever holds it, you included)
 *  - the same user in the same slot on a DIFFERENT station or a DIFFERENT band => rejected (one person, one radio);
 *    several modes on the same station and band are fine
 *  - everything else may overlap
 * The error lists every clashing holder with full contiguous ranges and all clashing modes; code/range/with describe the first one.
 */
export function findConflict(
  existing: ExistingBooking[],
  req: { station: string; band: string; modes: string[]; userId: number; slots: number[]; modeOrder?: string[] },
): RuleError | null {
  const rank = (m: string) => { const i = req.modeOrder?.indexOf(m) ?? -1; return i < 0 ? 999 : i; };
  const wanted = new Set(req.slots);
  const hits: { kind: 'slot' | 'self'; b: ExistingBooking }[] = [];
  for (const b of existing) {
    if (!wanted.has(b.slotStartMs)) continue;
    const sameSpot = b.station === req.station && b.band === req.band;
    if (sameSpot && req.modes.includes(b.mode)) hits.push({ kind: 'slot', b });
    else if (b.userId === req.userId && !sameSpot) hits.push({ kind: 'self', b });
  }
  if (!hits.length) return null;

  // contiguous ranges per holder and mode, then holders with identical ranges are merged into one entry listing their modes
  const key = (h: (typeof hits)[number]) => [h.kind === 'slot' ? 0 : 1, h.b.userCallsign, h.b.station, h.b.band, h.b.mode].join('|');
  hits.sort((x, y) => key(x).localeCompare(key(y)) || x.b.slotStartMs - y.b.slotStartMs);
  const runs: { key: string; kind: 'slot' | 'self'; b: ExistingBooking; start: number; end: number }[] = [];
  for (const h of hits) {
    const last = runs[runs.length - 1];
    if (last && last.key === key(h) && last.end === h.b.slotStartMs) last.end += SLOT_MS;
    else runs.push({ key: key(h), kind: h.kind, b: h.b, start: h.b.slotStartMs, end: h.b.slotStartMs + SLOT_MS });
  }
  const groups: { kind: 'slot' | 'self'; b: ExistingBooking; start: number; end: number; modes: string[] }[] = [];
  for (const r of runs) {
    const g = groups.find((x) => x.kind === r.kind && x.b.userCallsign === r.b.userCallsign && x.b.station === r.b.station && x.b.band === r.b.band && x.start === r.start && x.end === r.end);
    if (g) g.modes.push(r.b.mode);
    else groups.push({ kind: r.kind, b: r.b, start: r.start, end: r.end, modes: [r.b.mode] });
  }
  for (const g of groups) g.modes.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)); // config order, as everywhere else
  groups.sort((x, y) => (x.kind === y.kind ? x.start - y.start : x.kind === 'slot' ? -1 : 1));
  const conflicts: Conflict[] = groups.map((g) => ({
    kind: g.kind,
    callsign: g.b.userCallsign,
    station: g.b.station,
    band: g.b.band,
    mode: g.modes[0],
    modes: g.modes,
    rangeStart: toIso(g.start),
    rangeEnd: toIso(g.end),
  }));
  const first = groups[0];
  const message = conflicts
    .map((c) => {
      const range = fmtRangeUtc(Date.parse(c.rangeStart), Date.parse(c.rangeEnd), 'en');
      const m = c.modes.join('+');
      return c.kind === 'slot'
        ? `${c.station} on ${c.band} ${m} is already booked by ${c.callsign}: ${range}.`
        : `You already have a booking (${c.station} ${c.band} ${m}): ${range}.`;
    })
    .join(' ');
  return {
    code: first.kind === 'slot' ? 'conflict_slot' : 'conflict_self',
    status: 409,
    slot: conflicts[0].rangeStart,
    rangeStart: conflicts[0].rangeStart,
    rangeEnd: conflicts[0].rangeEnd,
    with: { id: first.b.id, station: first.b.station, band: first.b.band, mode: first.modes[0], modes: first.modes, callsign: first.b.userCallsign },
    conflicts,
    message,
  };
}

export interface Block {
  station: string;
  userCallsign: string;
  band: string;
  /** All modes held in these blocks (sorted by name). */
  modes: string[];
  startMs: number;
  endMs: number;
  /** Every row id (all modes of all blocks). */
  ids: number[];
  note: string;
}

/**
 * Merge rows into spans: first one entry per slot (station, operator, band) with its SET of modes, then adjacent slots
 * with the same set (and note) become one span.
 */
export function mergeBlocks(rows: ExistingBooking[], modeOrder: string[] = []): Block[] {
  const rank = (m: string) => { const i = modeOrder.indexOf(m); return i < 0 ? 999 : i; };
  const slots = new Map<string, { station: string; userCallsign: string; band: string; slot: number; modes: string[]; ids: number[]; note: string }>();
  for (const r of rows) {
    const k = [r.station, r.userCallsign, r.band, r.slotStartMs].join('|');
    const s = slots.get(k);
    if (s) {
      s.modes.push(r.mode);
      s.ids.push(r.id);
    } else slots.set(k, { station: r.station, userCallsign: r.userCallsign, band: r.band, slot: r.slotStartMs, modes: [r.mode], ids: [r.id], note: r.note ?? '' });
  }
  const sorted = [...slots.values()]
    .map((s) => ({ ...s, modes: [...new Set(s.modes)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)) }))
    .sort(
      (a, b) =>
        a.station.localeCompare(b.station) ||
        a.userCallsign.localeCompare(b.userCallsign) ||
        a.band.localeCompare(b.band) ||
        a.modes.join('+').localeCompare(b.modes.join('+')) ||
        a.note.localeCompare(b.note) ||
        a.slot - b.slot,
    );
  const out: Block[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      last.station === r.station &&
      last.userCallsign === r.userCallsign &&
      last.band === r.band &&
      last.modes.join('+') === r.modes.join('+') &&
      last.note === r.note &&
      last.endMs === r.slot
    ) {
      last.endMs = r.slot + SLOT_MS;
      last.ids.push(...r.ids);
    } else {
      out.push({ station: r.station, userCallsign: r.userCallsign, band: r.band, modes: r.modes, startMs: r.slot, endMs: r.slot + SLOT_MS, ids: [...r.ids], note: r.note });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}
