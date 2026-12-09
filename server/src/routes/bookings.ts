import type { FastifyInstance } from 'fastify';
import { type Ctx, requireUser } from '../ctx';
import {
  type ExistingBooking,
  SLOT_MS,
  expandSlots,
  findConflict,
  parseUtc,
  toIso,
  validateChoice,
} from '../bookingRules';

interface Row {
  id: number;
  station_callsign: string;
  user_id: number;
  callsign: string;
  band: string;
  mode: string;
  slot_start_utc: string;
}

const SELECT = `SELECT b.id, b.station_callsign, b.user_id, u.callsign, b.band, b.mode, b.slot_start_utc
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
  };
}

export function bookingRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, cfg } = ctx;

  app.get('/api/config', async () => ({
    year: cfg.year,
    callsigns: cfg.callsigns,
    bands: cfg.bands,
    modes: cfg.modes,
    startUtc: cfg.startUtc,
    endUtc: cfg.endUtc,
    now: toIso(ctx.now()),
  }));

  app.get('/api/bookings', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const params: unknown[] = [cfg.year];
    let sql = `${SELECT} WHERE b.event_year = ?`;
    if (q.station) {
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
    if (!u) return;
    const rows = db
      .prepare(`${SELECT} WHERE b.event_year = ? AND b.user_id = ? ORDER BY b.slot_start_utc`)
      .all(cfg.year, u.id) as Row[];
    return { bookings: rows.map((r) => publicBooking(toExisting(r))) };
  });

  app.post('/api/bookings', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const choiceErr = validateChoice(cfg, b.station, b.band, b.mode);
    if (choiceErr) return reply.code(choiceErr.status).send({ error: choiceErr.code, ...choiceErr });
    const station = (b.station as string).toUpperCase();
    const band = b.band as string;
    const mode = b.mode as string;
    const sl = expandSlots(cfg, b.start, b.end, ctx.now(), u.role === 'admin');
    if (!sl.ok) return reply.code(sl.error.status).send({ error: sl.error.code, ...sl.error });
    const first = sl.slots[0];
    const last = sl.slots[sl.slots.length - 1];

    const insert = db.prepare(
      'INSERT INTO bookings(event_year, station_callsign, user_id, band, mode, slot_start_utc, created_at) VALUES (?,?,?,?,?,?,?)',
    );
    const createdAt = new Date(ctx.now()).toISOString();
    const run = db.transaction(() => {
      // existing rows in range that could matter: same station OR same user
      const rows = db
        .prepare(
          `${SELECT} WHERE b.event_year = ? AND b.slot_start_utc >= ? AND b.slot_start_utc <= ?
           AND (b.station_callsign = ? OR b.user_id = ?)`,
        )
        .all(cfg.year, toIso(first), toIso(last), station, u.id) as Row[];
      const conflict = findConflict(rows.map(toExisting), { station, band, mode, userId: u.id, slots: sl.slots });
      if (conflict) return { conflict };
      const ids: number[] = [];
      for (const s of sl.slots) ids.push(Number(insert.run(cfg.year, station, u.id, band, mode, toIso(s), createdAt).lastInsertRowid));
      return { ids };
    });
    const res = run();
    if ('conflict' in res && res.conflict) {
      const c = res.conflict;
      return reply.code(c.status).send({ error: c.code, ...c });
    }
    const created = sl.slots.map((s, i) =>
      publicBooking({
        id: (res as { ids: number[] }).ids[i],
        station,
        userId: u.id,
        userCallsign: u.callsign,
        band,
        mode,
        slotStartMs: s,
      }),
    );
    ctx.hub.broadcast({ type: 'booking.created', bookings: created });
    return reply.code(201).send({ bookings: created });
  });

  // Cancel one or many blocks atomically: POST /api/bookings/cancel {ids:[...]}
  function cancel(ids: number[], u: { id: number; role: string }) {
    const rows = ids.length
      ? (db
          .prepare(`${SELECT} WHERE b.id IN (${ids.map(() => '?').join(',')})`)
          .all(...ids) as Row[])
      : [];
    if (rows.length !== new Set(ids).size) return { status: 404, error: 'not_found', message: 'Booking not found.' };
    const now = ctx.now();
    for (const r of rows) {
      if (u.role !== 'admin') {
        if (r.user_id !== u.id) return { status: 403, error: 'forbidden', message: 'You can only cancel your own bookings.' };
        if (Date.parse(r.slot_start_utc) + SLOT_MS <= now)
          return { status: 400, error: 'in_past', message: 'That time has already passed.' };
      }
    }
    db.transaction(() => {
      const del = db.prepare('DELETE FROM bookings WHERE id = ?');
      for (const r of rows) del.run(r.id);
    })();
    const stations = [...new Set(rows.map((r) => r.station_callsign))];
    ctx.hub.broadcast({ type: 'booking.deleted', ids: rows.map((r) => r.id), stations });
    return { status: 200, ids: rows.map((r) => r.id) };
  }

  app.delete('/api/bookings/:id', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return;
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'invalid_id', message: 'Bad id.' });
    const r = cancel([id], u);
    return reply.code(r.status).send(r);
  });

  app.post('/api/bookings/cancel', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return;
    const ids = (req.body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every((i) => Number.isInteger(i)))
      return reply.code(400).send({ error: 'invalid_ids', message: 'ids must be a non-empty array of integers.' });
    const r = cancel(ids as number[], u);
    return reply.code(r.status).send(r);
  });
}
