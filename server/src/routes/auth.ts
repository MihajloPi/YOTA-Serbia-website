import type { FastifyInstance } from 'fastify';
import { type Ctx, COOKIE, currentUser, requireUser } from '../ctx';
import { hashPassword, hashToken, newToken, normalizeCallsign, verifyPassword } from '../auth';

const SESSION_MS = 30 * 24 * 3600 * 1000;

export function authRoutes(app: FastifyInstance, ctx: Ctx, rl: { max: number; timeWindow: string }) {
  const limited = { config: { rateLimit: rl } };

  function startSession(reply: import('fastify').FastifyReply, userId: number) {
    const token = newToken();
    ctx.db
      .prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)')
      .run(hashToken(token, ctx.secret), userId, ctx.now() + SESSION_MS);
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: ctx.secureCookie,
      path: '/',
      maxAge: SESSION_MS / 1000,
    });
  }

  app.post('/api/auth/register', limited, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const callsign = normalizeCallsign(b.callsign);
    if (!callsign) return reply.code(400).send({ error: 'invalid_callsign', message: 'Enter a valid amateur radio callsign.' });
    const pw = b.password;
    if (typeof pw !== 'string' || pw.length < 8 || pw.length > 200)
      return reply.code(400).send({ error: 'invalid_password', message: 'Password must be 8-200 characters.' });
    let email: string | null = null;
    if (b.email !== undefined && b.email !== null && b.email !== '') {
      if (typeof b.email !== 'string' || b.email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email))
        return reply.code(400).send({ error: 'invalid_email', message: 'Invalid email address.' });
      email = b.email;
    }
    if (ctx.db.prepare('SELECT 1 FROM users WHERE callsign = ?').get(callsign))
      return reply.code(409).send({ error: 'callsign_taken', message: 'That callsign is already registered.' });
    const role = ctx.adminCallsign && ctx.adminCallsign === callsign ? 'admin' : 'user';
    const r = ctx.db
      .prepare('INSERT INTO users(callsign, password_hash, email, role, created_at) VALUES (?,?,?,?,?)')
      .run(callsign, hashPassword(pw), email, role, new Date(ctx.now()).toISOString());
    startSession(reply, Number(r.lastInsertRowid));
    return reply.code(201).send({ user: { id: Number(r.lastInsertRowid), callsign, role } });
  });

  app.post('/api/auth/login', limited, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const callsign = normalizeCallsign(b.callsign);
    const row = callsign
      ? (ctx.db.prepare('SELECT id, callsign, role, password_hash FROM users WHERE callsign = ?').get(callsign) as
          | { id: number; callsign: string; role: string; password_hash: string }
          | undefined)
      : undefined;
    const ok = typeof b.password === 'string' && row && verifyPassword(b.password, row.password_hash);
    if (!ok || !row) return reply.code(401).send({ error: 'bad_credentials', message: 'Wrong callsign or password.' });
    startSession(reply, row.id);
    return { user: { id: row.id, callsign: row.callsign, role: row.role } };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) ctx.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token, ctx.secret));
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => ({ user: currentUser(ctx, req) }));

  app.post('/api/me/password', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id) as { password_hash: string };
    if (typeof b.current !== 'string' || !verifyPassword(b.current, row.password_hash))
      return reply.code(403).send({ error: 'bad_credentials', message: 'Current password is wrong.' });
    if (typeof b.next !== 'string' || b.next.length < 8 || b.next.length > 200)
      return reply.code(400).send({ error: 'invalid_password', message: 'Password must be 8-200 characters.' });
    ctx.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.next), u.id);
    return { ok: true };
  });
}
