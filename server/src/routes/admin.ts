import type { FastifyInstance } from 'fastify';
import { type Ctx, requireAdmin } from '../ctx';
import { hashPassword } from '../auth';

function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, cfg } = ctx;

  app.get('/api/admin/users', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return;
    const users = db
      .prepare(
        `SELECT u.id, u.callsign, u.email, u.role, u.created_at AS createdAt,
                (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id AND b.event_year = ?) AS blocks
         FROM users u ORDER BY u.created_at DESC, u.id DESC`,
      )
      .all(cfg.year);
    return { users };
  });

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const admin = requireAdmin(ctx, req, reply);
    if (!admin) return;
    const id = Number((req.params as { id: string }).id);
    if (id === admin.id) return reply.code(400).send({ error: 'self', message: 'You cannot delete yourself.' });
    const u = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!u) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
    const rows = db.prepare('SELECT id, station_callsign FROM bookings WHERE user_id = ?').all(id) as {
      id: number;
      station_callsign: string;
    }[];
    db.prepare('DELETE FROM users WHERE id = ?').run(id); // cascades to bookings + sessions
    if (rows.length)
      ctx.hub.broadcast({
        type: 'booking.deleted',
        ids: rows.map((r) => r.id),
        stations: [...new Set(rows.map((r) => r.station_callsign))],
      });
    return { ok: true, removedBlocks: rows.length };
  });

  app.post('/api/admin/users/:id/password', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return;
    const id = Number((req.params as { id: string }).id);
    const pw = (req.body as { password?: unknown } | null)?.password;
    if (typeof pw !== 'string' || pw.length < 8 || pw.length > 200)
      return reply.code(400).send({ error: 'invalid_password', message: 'Password must be 8-200 characters.' });
    const r = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pw), id);
    if (!r.changes) return reply.code(404).send({ error: 'not_found', message: 'User not found.' });
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return { ok: true };
  });

  app.get('/api/admin/bookings.csv', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return;
    const rows = db
      .prepare(
        `SELECT b.id, b.event_year, b.station_callsign, u.callsign, b.band, b.mode, b.slot_start_utc, b.created_at
         FROM bookings b JOIN users u ON u.id = b.user_id
         WHERE b.event_year = ? ORDER BY b.slot_start_utc, b.station_callsign`,
      )
      .all(cfg.year) as Record<string, unknown>[];
    const head = 'id,event_year,station,operator,band,mode,slot_start_utc,created_at';
    const body = rows.map((r) => Object.values(r).map(csvCell).join(','));
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="bookings-${cfg.year}.csv"`)
      .send([head, ...body].join('\n') + '\n');
  });
}
