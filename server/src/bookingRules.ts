import type { EventConfig } from './config';

export const SLOT_MS = 30 * 60 * 1000;
export const MAX_BLOCKS_PER_REQUEST = 96; // 48 hours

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
  | 'conflict_self';

export interface RuleError {
  code: RuleCode;
  message: string;
  status: 400 | 409;
  slot?: string;
  with?: { id: number; station: string; band: string; mode: string; callsign: string };
}

export type Result<T> = ({ ok: true } & T) | { ok: false; error: RuleError };

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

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

export function validateChoice(cfg: EventConfig, station: unknown, band: unknown, mode: unknown): RuleError | null {
  if (typeof station !== 'string' || !cfg.callsigns.includes(station.toUpperCase()))
    return { code: 'invalid_station', status: 400, message: 'Unknown station callsign.' };
  if (typeof band !== 'string' || !cfg.bands.includes(band))
    return { code: 'invalid_band', status: 400, message: 'Unknown band.' };
  if (typeof mode !== 'string' || !cfg.modes.includes(mode))
    return { code: 'invalid_mode', status: 400, message: 'Unknown mode.' };
  return null;
}

/** Validate a start/end range and expand it into 30-minute slot starts (epoch ms). */
export function expandSlots(
  cfg: EventConfig,
  start: unknown,
  end: unknown,
  nowMs: number,
  isAdmin: boolean,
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
  if (n > MAX_BLOCKS_PER_REQUEST) return fail('too_long', `At most ${MAX_BLOCKS_PER_REQUEST} blocks (48 h) per booking.`);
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
  mode: string;
  slotStartMs: number;
}

/**
 * Conflict rules:
 *  - same station + same band + same mode + same slot => rejected
 *  - same user in the same slot on any station/band/mode => rejected
 *  - everything else may overlap
 */
export function findConflict(
  existing: ExistingBooking[],
  req: { station: string; band: string; mode: string; userId: number; slots: number[] },
): RuleError | null {
  const wanted = new Set(req.slots);
  let selfHit: RuleError | null = null;
  for (const b of existing) {
    if (!wanted.has(b.slotStartMs)) continue;
    const info = { id: b.id, station: b.station, band: b.band, mode: b.mode, callsign: b.userCallsign };
    if (b.station === req.station && b.band === req.band && b.mode === req.mode) {
      return {
        code: 'conflict_slot',
        status: 409,
        slot: toIso(b.slotStartMs),
        with: info,
        message: `${b.station} on ${b.band} ${b.mode} is already booked by ${b.userCallsign} at ${toIso(b.slotStartMs)}.`,
      };
    }
    if (b.userId === req.userId && !selfHit) {
      selfHit = {
        code: 'conflict_self',
        status: 409,
        slot: toIso(b.slotStartMs),
        with: info,
        message: `You already have a booking (${b.station} ${b.band} ${b.mode}) at ${toIso(b.slotStartMs)}.`,
      };
    }
  }
  return selfHit;
}

export interface Block {
  station: string;
  userCallsign: string;
  band: string;
  mode: string;
  startMs: number;
  endMs: number;
  ids: number[];
}

/** Merge adjacent 30-minute rows of the same station/operator/band/mode into spans. */
export function mergeBlocks(rows: ExistingBooking[]): Block[] {
  const sorted = [...rows].sort(
    (a, b) =>
      a.station.localeCompare(b.station) ||
      a.userCallsign.localeCompare(b.userCallsign) ||
      a.band.localeCompare(b.band) ||
      a.mode.localeCompare(b.mode) ||
      a.slotStartMs - b.slotStartMs,
  );
  const out: Block[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      last.station === r.station &&
      last.userCallsign === r.userCallsign &&
      last.band === r.band &&
      last.mode === r.mode &&
      last.endMs === r.slotStartMs
    ) {
      last.endMs = r.slotStartMs + SLOT_MS;
      last.ids.push(r.id);
    } else {
      out.push({
        station: r.station,
        userCallsign: r.userCallsign,
        band: r.band,
        mode: r.mode,
        startMs: r.slotStartMs,
        endMs: r.slotStartMs + SLOT_MS,
        ids: [r.id],
      });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}
