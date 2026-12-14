import type { FastifyInstance } from 'fastify';
import { type Ctx, requireUser, requireVerified } from '../ctx';
import { bookingEmail } from '../emails';
import { LANGS, type Lang } from '../format';
import {
  type ExistingBooking,
  type RuleError,
  SLOT_MS,
  cancelLocked,
  expandSlots,
  findConflict,
  parseUtc,
  toIso,
  readChoice,
  validateChoice,
} from '../bookingRules';

export interface Row {
  id: number;
  station_callsign: string;
  user_id: number;
  callsign: string;
  band: string;
  mode: string;
  slot_start_utc: string;
  note: string;
}

export const SELECT = `SELECT b.id, b.station_callsign, b.user_id, u.callsign, b.band, b.mode, b.slot_start_utc, b.note
                FROM bookings b JOIN users u ON u.id = b.user_id`;

export function toExisting(r: Row): ExistingBooking {
  return {
    id: r.id,
    station: r.station_callsign,
    userId: r.user_id,
    userCallsign: r.callsign,
    band: r.band,
    mode: r.mode,
    slotStartMs: Date.parse(r.slot_start_utc),
    note: r.note,
  };
}

export function publicBooking(b: ExistingBooking) {
  return {
    id: b.id,
    station: b.station,
    callsign: b.userCallsign,
    band: b.band,
    mode: b.mode,
    start: toIso(b.slotStartMs),
    end: toIso(b.slotStartMs + SLOT_MS),
    note: b.note ?? '',
  };
}
export type PublicBooking = ReturnType<typeof publicBooking>;

export interface NewBooking {
  station: string;
  /** One or more bands and modes: the booking is slots x bands x modes rows. */
  bands: string[];
  modes: string[];
  userId: number;
  userCallsign: string;
  slots: number[];
  note: string;
  /** Created or edited by the admin (no confirmation email was sent). */
  byAdmin?: boolean;
}

class Conflict extends Error {
  constructor(public rule: RuleError) {
    super(rule.message);
  }
}

/**
 * Atomically (optionally delete `replaceIds` and) insert a booking, applying the conflict rules.
 * On conflict nothing changes at all.
 */
/** One request may touch every row of a 48 h booking with all bands x all modes: sized with room to spare. */
export const CANCEL_MAX_IDS = 100_000;
/** Body limit of the routes that carry many row ids. */
export const BIG_BODY = 2 * 1024 * 1024;
/** Run a query with a long id list in chunks (SQLite limits the number of bound variables). */
export function chunked<T>(ids: number[], run: (part: number[]) => T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 500) out.push(...run(ids.slice(i, i + 500)));
  return out;
}

export function writeBooking(ctx: Ctx, n: NewBooking, replaceIds: number[] = []): { created: PublicBooking[] } | { conflict: RuleError } {
  const { db, cfg } = ctx;
  const createdAt = new Date(ctx.now()).toISOString();
  const first = n.slots[0];
  const last = n.slots[n.slots.length - 1];
  const run = db.transaction(() => {
    const del = db.prepare('DELETE FROM bookings WHERE id = ?');
    for (const id of replaceIds) del.run(id);
    // existing rows in range that could matter: same station OR same user
    const rows = db
      .prepare(
        `${SELECT} WHERE b.event_year = ? AND b.slot_start_utc >= ? AND b.slot_start_utc <= ?
         AND (b.station_callsign = ? OR b.user_id = ?)`,
      )
      .all(cfg.year, toIso(first), toIso(last), n.station, n.userId) as Row[];
    const conflict = findConflict(rows.map(toExisting), { station: n.station, bands: n.bands, modes: n.modes, userId: n.userId, slots: n.slots, modeOrder: ctx.cfg.modes, bandOrder: ctx.cfg.bands });
    if (conflict) throw new Conflict(conflict); // rolls the deletes back too
    const insert = db.prepare(
      'INSERT INTO bookings(event_year, station_callsign, user_id, band, mode, slot_start_utc, created_at, note, by_admin) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    return n.slots.flatMap((s) =>
      n.bands.flatMap((band) =>
        n.modes.map((mode) =>
          publicBooking({
            id: Number(insert.run(cfg.year, n.station, n.userId, band, mode, toIso(s), createdAt, n.note, n.byAdmin ? 1 : 0).lastInsertRowid),
            station: n.station,
            userId: n.userId,
            userCallsign: n.userCallsign,
            band,
            mode,
            slotStartMs: s,
            note: n.note,
          }),
        ),
      ),
    );
  });
  try {
    return { created: run() };
  } catch (e) {
    if (e instanceof Conflict) return { conflict: e.rule };
    throw e;
  }
}

export function bookingRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, cfg } = ctx;

  app.get('/api/config', async () => ({
    year: cfg.year,
    callsigns: cfg.callsigns,
    allowedPrefixes: cfg.allowedPrefixes,
    bands: cfg.bands,
    bandMhz: cfg.bandMhz,
    modes: cfg.modes,
    startUtc: cfg.startUtc,
    endUtc: cfg.endUtc,
    cancelLockHours: cfg.cancelLockHours,
    now: toIso(ctx.now()),
  }));

  app.get('/api/bookings', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const params: unknown[] = [cfg.year];
    let sql = `${SELECT} WHERE b.event_year = ?`;
    if (q.station !== undefined && (typeof q.station !== 'string' || q.station.length > 20))
      return reply.code(400).send({ error: 'invalid_station', message: 'station must be a single callsign.' });
    if (q.station) {
      if (!cfg.callsigns.includes(q.station.toUpperCase())) return reply.code(400).send({ error: 'invalid_station', message: 'Unknown station callsign.' });
      sql += ' AND b.station_callsign = ?';
      params.push(q.station.toUpperCase());
    }
    if (q.from) {
      const f = parseUtc(q.from);
      if (f === null) return reply.code(400).send({ error: 'invalid_time', message: 'from must be ISO UTC.' });
      sql += ' AND b.slot_start_utc >= ?';
      params.push(toIso(f));
    }
    if (q.to) {
      const t = parseUtc(q.to);
      if (t === null) return reply.code(400).send({ error: 'invalid_time', message: 'to must be ISO UTC.' });
      sql += ' AND b.slot_start_utc < ?';
      params.push(toIso(t));
    }
    sql += ' ORDER BY b.slot_start_utc, b.station_callsign';
    const rows = db.prepare(sql).all(...params) as Row[];
    return { bookings: rows.map((r) => publicBooking(toExisting(r))) };
  });

  app.get('/api/my/bookings', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    const rows = db
      .prepare(`${SELECT} WHERE b.event_year = ? AND b.user_id = ? ORDER BY b.slot_start_utc`)
      .all(cfg.year, u.id) as Row[];
    return { bookings: rows.map((r) => publicBooking(toExisting(r))) };
  });

  app.post('/api/bookings', async (req, reply) => {
    const u = requireVerified(ctx, req, reply);
    if (!u) return reply;
    // the admin account is not a station operator; it books FOR operators via /api/admin/bookings
    if (u.role === 'admin')
      return reply.code(403).send({ error: 'admin_cannot_book', message: 'The admin account does not operate. Create a booking for an operator instead.' });
    if (u.banned)
      return reply.code(403).send({ error: 'banned', message: 'Booking is paused for your account because log deadlines were missed. You can still send logs.' });
    if (!u.firstName || !u.lastName)
      return reply.code(403).send({ error: 'name_required', message: 'Add your first and last name before booking.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const choiceErr = validateChoice(cfg, b.station);
    if (choiceErr) return reply.code(choiceErr.status).send({ error: choiceErr.code, ...choiceErr });
    const rm = readChoice(cfg, b);
    if (!rm.ok) return reply.code(rm.error.status).send({ error: rm.error.code, ...rm.error });
    const station = (b.station as string).toUpperCase();
    const { bands, modes } = rm;
    const sl = expandSlots(cfg, b.start, b.end, ctx.now(), false);
    if (!sl.ok) return reply.code(sl.error.status).send({ error: sl.error.code, ...sl.error });

    const res = writeBooking(ctx, { station, bands, modes, userId: u.id, userCallsign: u.callsign, slots: sl.slots, note: '' });
    if ('conflict' in res) return reply.code(res.conflict.status).send({ error: res.conflict.code, ...res.conflict });
    ctx.hub.broadcast({ type: 'booking.created', bookings: res.created });
    // Confirmation email: fire-and-forget, can never fail or delay the booking.
    try {
      if (u.email)
        ctx.mailer.enqueue(
          bookingEmail(
            u.email,
            { callsign: u.callsign, firstName: u.firstName, station, bands, modes, mhz: cfg.bandMhz, startMs: sl.slots[0], endMs: sl.slots[sl.slots.length - 1] + SLOT_MS, lockHours: cfg.cancelLockHours, nowMs: ctx.now() },
            `${ctx.publicUrl.replace(/\/+$/, '')}/my-slots`,
            LANGS.includes(b.lang as Lang) ? (b.lang as Lang) : u.lang, // the language of the page that booked, else the account's
            ctx.publicUrl,
          ),
        );
    } catch (e) {
      app.log.error({ err: e }, 'booking confirmation email failed');
    }
    return reply.code(201).send({ bookings: res.created });
  });

  // Cancel one or many blocks atomically: POST /api/bookings/cancel {ids:[...]}
  function cancel(ids: number[], u: { id: number; role: string }) {
    const rows = chunked(ids, (part) => db.prepare(`${SELECT} WHERE b.id IN (${part.map(() => '?').join(',')})`).all(...part) as Row[]);
    // one answer for "does not exist" and "not yours", whatever the order, so ids cannot be probed
    const missing = { status: 404, error: 'not_found', message: 'Booking not found.' };
    if (rows.length !== new Set(ids).size) return missing;
    const now = ctx.now();
    if (u.role !== 'admin' && rows.some((r) => r.user_id !== u.id)) return missing;
    // per block and all-or-nothing: one locked block in the selection cancels nothing
    if (u.role !== 'admin') {
      const locked = rows.filter((r) => cancelLocked(Date.parse(r.slot_start_utc), now, cfg.cancelLockHours)).map((r) => r.id);
      if (locked.length)
        return {
          status: 409,
          error: 'cancel_locked',
          message: `A block can no longer be cancelled less than ${cfg.cancelLockHours} hours before it starts. Ask the admin.`,
          lockedIds: locked,
        };
    }
    // a slot is cancelled as a whole: every mode row of the same operator + station + slot goes with it, so the API
    // can never leave a slot half booked
    const sameSlot = db.prepare('SELECT id FROM bookings WHERE event_year = ? AND user_id = ? AND station_callsign = ? AND slot_start_utc = ?');
    const all = new Set<number>(rows.map((r) => r.id));
    for (const r of rows) for (const x of sameSlot.all(cfg.year, r.user_id, r.station_callsign, r.slot_start_utc) as { id: number }[]) all.add(x.id);
    const gone = [...all];
    db.transaction(() => {
      const del = db.prepare('DELETE FROM bookings WHERE id = ?');
      for (const id of gone) del.run(id);
    })();
    const stations = [...new Set(rows.map((r) => r.station_callsign))];
    ctx.hub.broadcast({ type: 'booking.deleted', ids: gone, stations });
    return { status: 200, ids: gone };
  }

  app.delete('/api/bookings/:id', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'invalid_id', message: 'Bad id.' });
    const r = cancel([id], u);
    return reply.code(r.status).send(r);
  });

  app.post('/api/bookings/cancel', { bodyLimit: BIG_BODY }, async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    const ids = (req.body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > CANCEL_MAX_IDS || !ids.every((i) => Number.isInteger(i)))
      return reply.code(400).send({ error: 'invalid_ids', message: 'ids must be a non-empty array of integers.' });
    const r = cancel(ids as number[], u);
    return reply.code(r.status).send(r);
  });
}
