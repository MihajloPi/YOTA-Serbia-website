import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { type Ctx, requireAdmin } from '../ctx';
import { PASSWORD_MESSAGES, checkPassword, cleanText, hashPassword } from '../auth';
import { expandSlots, readChoice, validateChoice } from '../bookingRules';
import { strikeCount } from '../reminders';
import { BIG_BODY, CANCEL_MAX_IDS, SELECT, type Row, chunked, publicBooking, toExisting, writeBooking } from './bookings';

export const NOTE_MAX = 200;
/** Admin may edit long merged spans: up to the whole 31-day window. */
const ADMIN_MAX_BLOCKS = 31 * 48; // 30-minute slots in the whole window; rows = slots x bands x modes (ids capped by CANCEL_MAX_IDS)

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
    chunked(ids, (part) => db.prepare(`${SELECT} WHERE b.event_year = ? AND b.id IN (${part.map(() => '?').join(',')})`).all(cfg.year, ...part) as Row[]);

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
      .prepare("SELECT id, callsign, banned FROM users WHERE id = ? AND role <> 'admin' AND (email_verified = 1 OR legacy = 1)")
      .get(Number(b.userId) || 0) as { id: number; callsign: string; banned: number } | undefined;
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
    db.transaction(() => {
      const up = db.prepare('UPDATE bookings SET note = ? WHERE id = ?');
      for (const id of ids) up.run(note, id);
    })();
    const bookings = rowsById(ids).map((r) => publicBooking(toExisting(r)));
    ctx.hub.broadcast({ type: 'booking.updated', removedIds: [], bookings });
    return { bookings };
  });

  app.get('/api/admin/users', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const users = db
      .prepare(
        `SELECT u.id, u.callsign, u.email, u.email_verified AS emailVerified, u.role, u.created_at AS createdAt, u.banned, u.first_name AS firstName, u.last_name AS lastName,
                (SELECT COUNT(DISTINCT b.slot_start_utc) FROM bookings b WHERE b.user_id = u.id AND b.event_year = ?) AS blocks
         FROM users u WHERE (u.legacy = 1 OR u.email_verified = 1) ORDER BY u.created_at DESC, u.id DESC`,
      )
      .all(cfg.year) as { id: number; emailVerified: number; banned: number }[];
    return { users: users.map((u) => ({ ...u, emailVerified: u.emailVerified === 1, banned: u.banned === 1, strikes: strikeCount(ctx, u.id) })) };
  });

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const admin = requireAdmin(ctx, req, reply);
    if (!admin) return reply;
    const id = Number((req.params as { id: string }).id);
    if (id === admin.id) return reply.code(400).send({ error: 'self', message: 'You cannot delete yourself.' });
    const u = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!u) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
    const rows = db.prepare('SELECT id, station_callsign FROM bookings WHERE user_id = ?').all(id) as {
      id: number;
      station_callsign: string;
    }[];
    const files = db.prepare('SELECT file FROM logs WHERE user_id = ?').all(id) as { file: string }[];
    db.prepare('DELETE FROM users WHERE id = ?').run(id); // cascades to bookings + sessions + logs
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
      if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
      db.transaction(() => {
        if (action === 'unban') {
          db.prepare('UPDATE users SET banned = 0 WHERE id = ?').run(id);
          db.prepare("UPDATE operating_sessions SET cleared = 1 WHERE user_id = ? AND status = 'struck'").run(id);
        } else
          db.prepare(
            "UPDATE operating_sessions SET cleared = 1 WHERE id = (SELECT id FROM operating_sessions WHERE user_id = ? AND status = 'struck' AND cleared = 0 ORDER BY end_ms DESC, id DESC LIMIT 1)",
          ).run(id);
      })();
      return { ok: true, strikes: strikeCount(ctx, id) };
    });
  }

  app.post('/api/admin/users/:id/password', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const id = Number((req.params as { id: string }).id);
    const pw = (req.body as { password?: unknown } | null)?.password;
    const problem = checkPassword(pw);
    if (problem) return reply.code(400).send({ error: problem, message: PASSWORD_MESSAGES[problem] });
    const r = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pw as string), id);
    if (!r.changes) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM login_challenges WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').run(id);
    return { ok: true };
  });

  app.get('/api/admin/bookings.csv', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const rows = db
      .prepare(
        `SELECT b.id, b.event_year, b.station_callsign, u.callsign, b.band, b.mode, b.slot_start_utc, b.created_at, b.note, u.first_name, u.last_name
         FROM bookings b JOIN users u ON u.id = b.user_id
         WHERE b.event_year = ? ORDER BY b.slot_start_utc, b.station_callsign, u.callsign, b.band, b.mode`,
      )
      .all(cfg.year) as { id: number; event_year: number; station_callsign: string; callsign: string; band: string; mode: string; slot_start_utc: string; created_at: string; note: string; first_name: string; last_name: string }[];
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

