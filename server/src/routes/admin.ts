import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { and, asc, countDistinct, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { type Ctx, requireAdmin } from '../ctx';
import { bookings, login_challenges, logs, operating_sessions, sessions, trusted_devices, users } from '../schema';
import { PASSWORD_MESSAGES, checkPassword, cleanText, hashPassword } from '../auth';
import { expandSlots, readChoice, validateChoice } from '../bookingRules';
import { strikeCount } from '../reminders';
import { BIG_BODY, CANCEL_MAX_IDS, chunked, publicBooking, selectRows, toExisting, writeBooking } from './bookings';

export const NOTE_MAX = 200;
/** Admin may edit long merged spans: up to the whole 31-day window. */
const ADMIN_MAX_BLOCKS = 31 * 48; // 30-minute slots in the whole window; rows = slots x bands x modes (ids capped by CANCEL_MAX_IDS)

/** An operator id from a JSON body: a whole number (or its digits as a string); anything else is 0 = no such user. (Number(obj) can throw.) */
const userIdOf = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) ? v : typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : 0);

function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, cfg } = ctx;

  const intIds = (v: unknown): number[] | null =>
    Array.isArray(v) && v.length > 0 && v.length <= CANCEL_MAX_IDS && v.every((i) => Number.isInteger(i)) ? [...new Set(v as number[])] : null;
  const rowsById = (ids: number[]) =>
    chunked(ids, (part) => selectRows(db).where(and(eq(bookings.event_year, cfg.year), inArray(bookings.id, part))).all());

  /** Create (ids = []) or replace (ids) a booking for any operator. Past times allowed, window and conflict rules apply. */
  function saveBooking(req: FastifyRequest, reply: FastifyReply, replace: boolean) {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const b = (req.body ?? {}) as Record<string, unknown>;
    let ids: number[] = [];
    if (replace) {
      const parsed = intIds(b.ids);
      if (!parsed) return reply.code(400).send({ error: 'invalid_ids', message: 'ids must be a non-empty array of integers.' });
      if (rowsById(parsed).length !== parsed.length) return reply.code(404).send({ error: 'not_found', message: 'Booking not found.' });
      ids = parsed;
    }
    const user = db
      .select({ id: users.id, callsign: users.callsign, banned: users.banned })
      .from(users)
      .where(and(eq(users.id, userIdOf(b.userId)), ne(users.role, 'admin'), or(eq(users.email_verified, 1), eq(users.legacy, 1))))
      .get();
    if (!user) return reply.code(400).send({ error: 'invalid_user', message: 'Choose an existing operator.' });
    const choiceErr = validateChoice(cfg, b.station);
    if (choiceErr) return reply.code(choiceErr.status).send({ error: choiceErr.code, ...choiceErr });
    const rm = readChoice(cfg, b);
    if (!rm.ok) return reply.code(rm.error.status).send({ error: rm.error.code, ...rm.error });
    const note = cleanText(b.note, NOTE_MAX);
    if (note === null) return reply.code(400).send({ error: 'invalid_note', message: `Notes are plain text of at most ${NOTE_MAX} characters.` });
    const sl = expandSlots(cfg, b.start, b.end, ctx.now(), true, ADMIN_MAX_BLOCKS);
    if (!sl.ok) return reply.code(sl.error.status).send({ error: sl.error.code, ...sl.error });
    if (user.banned) {
      // existing blocks of a banned operator may be edited or trimmed, but nothing new is added for them
      const kept = new Set((ids.length ? rowsById(ids) : []).filter((r) => r.user_id === user.id).map((r) => Date.parse(r.slot_start_utc)));
      if (sl.slots.some((s) => !kept.has(s)))
        return reply.code(409).send({ error: 'user_banned', message: 'This operator is banned from booking. Unban them first.' });
    }
    const res = writeBooking(
      ctx,
      {
        station: (b.station as string).toUpperCase(),
        bands: rm.bands,
        modes: rm.modes,
        userId: user.id,
        userCallsign: user.callsign,
        slots: sl.slots,
        note,
        byAdmin: true,
      },
      ids,
    );
    if ('conflict' in res) {
      const c = res.conflict;
      const code = c.code === 'conflict_self' ? 'conflict_operator' : c.code;
      return reply.code(409).send({ ...c, error: code, code, message: c.message.replace(/You already have/g, 'That operator already has') });
    }
    ctx.hub.broadcast({ type: 'booking.updated', removedIds: ids, bookings: res.created });
    return reply.code(replace ? 200 : 201).send({ bookings: res.created, removedIds: ids });
  }

  app.post('/api/admin/bookings', { bodyLimit: BIG_BODY }, async (req, reply) => saveBooking(req, reply, false));
  app.put('/api/admin/bookings', { bodyLimit: BIG_BODY }, async (req, reply) => saveBooking(req, reply, true));

  // Add, edit or delete (empty string) the note of a booking span.
  app.post('/api/admin/bookings/note', { bodyLimit: BIG_BODY }, async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const ids = intIds(b.ids);
    if (!ids) return reply.code(400).send({ error: 'invalid_ids', message: 'ids must be a non-empty array of integers.' });
    const note = typeof b.note === 'string' ? cleanText(b.note, NOTE_MAX) : null;
    if (note === null) return reply.code(400).send({ error: 'invalid_note', message: `Notes are plain text of at most ${NOTE_MAX} characters.` });
    if (rowsById(ids).length !== ids.length) return reply.code(404).send({ error: 'not_found', message: 'Booking not found.' });
    db.transaction((tx) => {
      for (let i = 0; i < ids.length; i += 500) tx.update(bookings).set({ note }).where(inArray(bookings.id, ids.slice(i, i + 500))).run();
    });
    const updated = rowsById(ids).map((r) => publicBooking(toExisting(r)));
    ctx.hub.broadcast({ type: 'booking.updated', removedIds: [], bookings: updated });
    return { bookings: updated };
  });

  app.get('/api/admin/users', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    // distinct slots (one slot holds many band/mode rows); the year is a bound parameter
    const blocksOf = db
      .select({ n: countDistinct(bookings.slot_start_utc) })
      .from(bookings)
      .where(and(eq(bookings.user_id, users.id), eq(bookings.event_year, cfg.year)));
    const list = db
      .select({
        id: users.id, callsign: users.callsign, email: users.email, emailVerified: users.email_verified, role: users.role, createdAt: users.created_at,
        banned: users.banned, firstName: users.first_name, lastName: users.last_name,
        blocks: sql<number>`(${blocksOf})`,
      })
      .from(users)
      .where(or(eq(users.legacy, 1), eq(users.email_verified, 1)))
      .orderBy(desc(users.created_at), desc(users.id))
      .all();
    return { users: list.map((u) => ({ ...u, emailVerified: u.emailVerified === 1, banned: u.banned === 1, strikes: strikeCount(ctx, u.id) })) };
  });

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const admin = requireAdmin(ctx, req, reply);
    if (!admin) return reply;
    const id = Number((req.params as { id: string }).id);
    if (id === admin.id) return reply.code(400).send({ error: 'self', message: 'You cannot delete yourself.' });
    const u = db.select({ id: users.id }).from(users).where(eq(users.id, id)).get();
    if (!u) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
    const rows = db.select({ id: bookings.id, station_callsign: bookings.station_callsign }).from(bookings).where(eq(bookings.user_id, id)).all();
    const files = db.select({ file: logs.file }).from(logs).where(eq(logs.user_id, id)).all();
    db.delete(users).where(eq(users.id, id)).run(); // cascades to bookings + sessions + logs
    for (const f of files) rmSync(join(ctx.logDir, f.file), { force: true });
    if (rows.length)
      ctx.hub.broadcast({
        type: 'booking.deleted',
        ids: rows.map((r) => r.id),
        stations: [...new Set(rows.map((r) => r.station_callsign))],
      });
    return { ok: true, removedBlocks: rows.length };
  });

  // unban resets the strikes; remove-strike forgives only the most recent one
  for (const action of ['unban', 'remove-strike'] as const) {
    app.post(`/api/admin/users/:id/${action}`, async (req, reply) => {
      if (!requireAdmin(ctx, req, reply)) return reply;
      const id = Number((req.params as { id: string }).id);
      if (!db.select({ one: sql`1` }).from(users).where(eq(users.id, id)).get()) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
      db.transaction((tx) => {
        if (action === 'unban') {
          tx.update(users).set({ banned: 0 }).where(eq(users.id, id)).run();
          tx.update(operating_sessions).set({ cleared: 1 }).where(and(eq(operating_sessions.user_id, id), eq(operating_sessions.status, 'struck'))).run();
        } else {
          const latest = tx
            .select({ id: operating_sessions.id })
            .from(operating_sessions)
            .where(and(eq(operating_sessions.user_id, id), eq(operating_sessions.status, 'struck'), eq(operating_sessions.cleared, 0)))
            .orderBy(desc(operating_sessions.end_ms), desc(operating_sessions.id))
            .limit(1);
          tx.update(operating_sessions).set({ cleared: 1 }).where(eq(operating_sessions.id, latest)).run();
        }
      });
      return { ok: true, strikes: strikeCount(ctx, id) };
    });
  }

  app.post('/api/admin/users/:id/password', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const id = Number((req.params as { id: string }).id);
    const pw = (req.body as { password?: unknown } | null)?.password;
    const problem = checkPassword(pw);
    if (problem) return reply.code(400).send({ error: problem, message: PASSWORD_MESSAGES[problem] });
    const r = db.update(users).set({ password_hash: hashPassword(pw as string) }).where(eq(users.id, id)).run();
    if (!r.changes) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
    db.delete(sessions).where(eq(sessions.user_id, id)).run();
    db.delete(login_challenges).where(eq(login_challenges.user_id, id)).run();
    db.delete(trusted_devices).where(eq(trusted_devices.user_id, id)).run();
    return { ok: true };
  });

  app.get('/api/admin/bookings.csv', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const rows = db
      .select({
        id: bookings.id, event_year: bookings.event_year, station_callsign: bookings.station_callsign, callsign: users.callsign, band: bookings.band, mode: bookings.mode,
        slot_start_utc: bookings.slot_start_utc, created_at: bookings.created_at, note: bookings.note, first_name: users.first_name, last_name: users.last_name,
      })
      .from(bookings)
      .innerJoin(users, eq(users.id, bookings.user_id))
      .where(eq(bookings.event_year, cfg.year))
      .orderBy(asc(bookings.slot_start_utc), asc(bookings.station_callsign), asc(users.callsign), asc(bookings.band), asc(bookings.mode))
      .all();
    const grouped = new Map<string, Record<string, unknown>>();
    const modeLists = new Map<string, string[]>();
    const bandLists = new Map<string, string[]>();
    for (const r of rows) {
      const k = [r.station_callsign, r.callsign, r.slot_start_utc].join('|');
      const g = grouped.get(k);
      if (g) { modeLists.get(k)!.push(r.mode); bandLists.get(k)!.push(r.band); }
      else { modeLists.set(k, [r.mode]); bandLists.set(k, [r.band]); }
      if (!g) grouped.set(k, { id: r.id, event_year: r.event_year, station: r.station_callsign, operator: r.callsign, band: r.band, modes: r.mode, slot_start_utc: r.slot_start_utc, created_at: r.created_at, note: r.note, first_name: r.first_name, last_name: r.last_name });
    }
    // one line per 30-minute slot, all modes of that slot in one cell
    const head = 'id,event_year,station,operator,band,modes,slot_start_utc,created_at,note,first_name,last_name';
    for (const [k, list] of modeLists) grouped.get(k)!.modes = [...new Set(list)].sort((a, b) => cfg.modes.indexOf(a) - cfg.modes.indexOf(b)).join('+');
    for (const [k, list] of bandLists) grouped.get(k)!.band = [...new Set(list)].sort((a, b) => cfg.bands.indexOf(a) - cfg.bands.indexOf(b)).join('+');
    const body = [...grouped.values()].map((r) => Object.values(r).map(csvCell).join(','));
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="bookings-${cfg.year}.csv"`)
      .send([head, ...body].join('\n') + '\n');
  });
}

