/**
 * Radio logs (ADIF / Cabrillo) that operators send to the site administrator.
 * Stored outside the web root under random names; only the admin can download them, always as an attachment.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, asc, desc, eq, getTableColumns } from 'drizzle-orm';
import { type Ctx, requireAdmin, requireUser, requireVerified } from '../ctx';
import { log_receipts, logs, operating_sessions, users } from '../schema';
import { STRIKE_LIMIT, sessionTags, settleLogs, strikeCount, syncSessions } from '../reminders';
import { toIso } from '../bookingRules';
import { cleanText } from '../auth';
import { logNotificationEmail } from '../emails';
import { asLang } from '../format';
import { refuseOversize } from '../uploads';

export const MAX_LOG_BYTES = 5 * 1024 * 1024;
const EXTENSIONS = ['adi', 'adif', 'log', 'cbr'];

/** Original name reduced to safe ASCII (used for the download name and the mail attachment, never as a path). */
export function safeFilename(name: unknown): string | null {
  if (typeof name !== 'string' || name.length > 255) return null;
  const base = name.split(/[\\/]/).pop()!;
  const m = /^(.*)\.([A-Za-z0-9]+)$/.exec(base);
  if (!m || !EXTENSIONS.includes(m[2].toLowerCase())) return null;
  const stem = m[1].replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'log';
  return `${stem}.${m[2].toLowerCase()}`;
}

/** Text only, and recognisably ADIF or Cabrillo. Returns the QSO count, or null when refused. */
export function inspectLog(data: Buffer): { qsos: number } | null {
  if (!data.length) return null;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    // tab, LF, FF, CR and a trailing DOS end-of-file marker are the only control bytes a text log may contain
    if (c < 0x20 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && !(c === 0x1a && i === data.length - 1)) return null;
  }
  const text = data.toString('latin1').replace(/^\xEF\xBB\xBF/, '');
  if (/^\s*(<!doctype|<html|<svg|<\?xml)/i.test(text)) return null;
  const cabrillo = /^START-OF-LOG:/im.test(text) || /^QSO:\s/m.test(text);
  if (cabrillo) return { qsos: (text.match(/^QSO:/gm) ?? []).length };
  if (/<(call:\d+|eoh>|eor>|adif_ver:\d+)/i.test(text)) return { qsos: (text.match(/<eor>/gi) ?? []).length };
  return null;
}

type Row = typeof logs.$inferSelect & { callsign: string; first_name: string; last_name: string };
/** A log row joined with its sender (names are only ever sent to the admin). */
const LOG_FIELDS = { ...getTableColumns(logs), callsign: users.callsign, first_name: users.first_name, last_name: users.last_name };
const publicLog = (r: Row) => ({
  id: r.id,
  callsign: r.callsign,
  station: r.station_callsign,
  note: r.note,
  filename: r.filename,
  size: r.size,
  qsos: r.qso_count,
  forwarded: r.forwarded === 1,
  createdAt: r.created_at,
});

export function logRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, cfg } = ctx;
  const selectLogs = () => db.select(LOG_FIELDS).from(logs).innerJoin(users, eq(users.id, logs.user_id));
  const byId = (id: unknown): Row | undefined => selectLogs().where(eq(logs.id, Number(id) || 0)).get();

  // only verified operators; checked before the (large) body is read
  async function uploader(req: FastifyRequest, reply: FastifyReply) {
    const u = requireVerified(ctx, req, reply);
    if (!u) return reply;
    if (u.role === 'admin') return reply.code(403).send({ error: 'forbidden', message: 'The administrator does not send logs.' });
    return refuseOversize(req, reply, MAX_LOG_BYTES);
  }

  app.post('/api/logs', { bodyLimit: MAX_LOG_BYTES, config: { rawUpload: true }, onRequest: uploader }, async (req, reply) => {
    const u = requireVerified(ctx, req, reply);
    if (!u) return reply;
    const q = req.query as Record<string, string | undefined>;
    const station = String(q.station ?? '').toUpperCase();
    if (!cfg.callsigns.includes(station)) return reply.code(400).send({ error: 'invalid_station', message: 'Unknown station callsign.' });
    const filename = safeFilename(q.filename);
    if (!filename) return reply.code(415).send({ error: 'unsupported_log', message: 'Only .adi, .adif, .log and .cbr files are accepted.' });
    const note = cleanText(q.note, 200);
    if (note === null) return reply.code(400).send({ error: 'invalid_note', message: 'Notes are plain text of at most 200 characters.' });
    const body = req.body;
    const info = Buffer.isBuffer(body) && String(req.headers['content-type']).startsWith('application/octet-stream') ? inspectLog(body) : null;
    if (!info) return reply.code(400).send({ error: 'invalid_log', message: 'That is not a plain-text ADIF or Cabrillo log.' });
    const wait = ctx.limiters.logUpload.hit(String(u.id));
    if (wait)
      return reply.code(429).header('Retry-After', String(wait)).send({ error: 'rate_limited', message: `Too many uploads. Try again in ${wait} s.`, retryAfter: wait });

    const data = body as Buffer;
    const file = randomBytes(16).toString('hex'); // no extension: nothing can ever interpret it
    await mkdir(ctx.logDir, { recursive: true });
    await writeFile(join(ctx.logDir, file), data);
    const id = db
      .insert(logs)
      .values({ user_id: u.id, station_callsign: station, note, filename, file, size: data.length, qso_count: info.qsos, created_at: new Date(ctx.now()).toISOString() })
      .run().lastInsertRowid;

    db.insert(log_receipts).values({ user_id: u.id, station_callsign: station, created_at: new Date(ctx.now()).toISOString() }).run();
    syncSessions(ctx, u.id);
    const waiting = db
      .select({ id: operating_sessions.id, start_ms: operating_sessions.start_ms, end_ms: operating_sessions.end_ms })
      .from(operating_sessions)
      .where(and(eq(operating_sessions.user_id, u.id), eq(operating_sessions.station_callsign, station), eq(operating_sessions.status, 'open')))
      .orderBy(asc(operating_sessions.start_ms))
      .all();
    settleLogs(ctx, u.id); // covers every open session on this station that has started
    const covered = waiting
      .filter((w) => db.select({ status: operating_sessions.status }).from(operating_sessions).where(eq(operating_sessions.id, w.id)).get()?.status === 'satisfied')
      .map((w) => ({ startMs: w.start_ms, endMs: w.end_ms, ...sessionTags(ctx, u.id, station, w.start_ms, w.end_ms) }));
    // fire-and-forget notification to the owner; a mail problem never fails the upload
    try {
      if (ctx.adminEmail) {
        const admin = db.select({ lang: users.lang }).from(users).where(eq(users.callsign, 'admin')).get();
        ctx.mailer.enqueue(
          logNotificationEmail(
            ctx.adminEmail,
            { operator: u.callsign, station, note, filename: `${u.callsign}_${station}_${filename}`, qsos: info.qsos, size: data.length, content: data, uploadedMs: ctx.now(), sessions: covered, mhz: cfg.bandMhz },
            `${ctx.publicUrl.replace(/\/+$/, '')}/admin`,
            asLang(admin?.lang),
            ctx.publicUrl,
          ),
        );
      }
    } catch (e) {
      app.log.error({ err: e }, 'log notification email failed');
    }
    return reply.code(201).send({ log: publicLog(byId(id)!) });
  });

  // the log rule's current state for the logged-in operator
  app.get('/api/my/log-status', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    settleLogs(ctx, u.id);
    const pending = db
      .select({ station: operating_sessions.station_callsign, start_ms: operating_sessions.start_ms, end_ms: operating_sessions.end_ms, deadline_ms: operating_sessions.deadline_ms })
      .from(operating_sessions)
      .where(and(eq(operating_sessions.user_id, u.id), eq(operating_sessions.status, 'open'), eq(operating_sessions.event_year, cfg.year)))
      .orderBy(asc(operating_sessions.end_ms))
      .all();
    return {
      banned: u.banned,
      strikes: strikeCount(ctx, u.id),
      limit: STRIKE_LIMIT,
      pending: pending.map((s) => ({ station: s.station, start: toIso(s.start_ms), end: toIso(s.end_ms), deadline: toIso(s.deadline_ms) })),
    };
  });

  app.get('/api/my/logs', async (req, reply) => {
    const u = requireVerified(ctx, req, reply);
    if (!u) return reply;
    return { logs: selectLogs().where(eq(logs.user_id, u.id)).orderBy(desc(logs.id)).all().map(publicLog) };
  });

  app.get('/api/admin/logs', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    // names are added for the admin only
    return { logs: selectLogs().orderBy(desc(logs.id)).all().map((r) => ({ ...publicLog(r), firstName: r.first_name, lastName: r.last_name })) };
  });

  app.get('/api/admin/logs/:id/file', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const row = byId((req.params as { id: string }).id);
    const data = row ? await readFile(join(ctx.logDir, row.file)).catch(() => null) : null;
    if (!row || !data) return reply.code(404).send({ error: 'not_found', message: 'Log not found.' });
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${row.callsign}_${row.station_callsign}_${row.filename}"`)
      .header('Cache-Control', 'no-store')
      .send(data);
  });

  app.patch('/api/admin/logs/:id', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const row = byId((req.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Log not found.' });
    const forwarded = (req.body as { forwarded?: unknown } | null)?.forwarded;
    if (typeof forwarded !== 'boolean') return reply.code(400).send({ error: 'bad_request', message: 'forwarded must be true or false.' });
    db.update(logs).set({ forwarded: forwarded ? 1 : 0 }).where(eq(logs.id, row.id)).run();
    return { log: publicLog(byId(row.id)!) };
  });

  app.delete('/api/admin/logs/:id', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const row = byId((req.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Log not found.' });
    db.delete(logs).where(eq(logs.id, row.id)).run();
    await rm(join(ctx.logDir, row.file), { force: true });
    return { ok: true };
  });
}
