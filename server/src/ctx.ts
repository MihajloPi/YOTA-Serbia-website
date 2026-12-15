import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db';
import type { EventConfig } from './config';
import type { LiveHub } from './live';
import type { Mailer } from './mail';
import type { Limiter, Limits } from './limiter';
import { and, eq, gt } from 'drizzle-orm';
import { sessions, users } from './schema';
import { hashToken } from './auth';
import { asLang, type Lang } from './format';

export interface Ctx {
  db: DB;
  cfg: EventConfig;
  now: () => number;
  secret: string;
  secureCookie: boolean;
  publicUrl: string;
  /** Where admin codes/reset links go (env ADMIN_EMAIL). null = admin account cannot be set up. Never sent to clients. */
  adminEmail: string | null;
  galleryDir: string;
  logDir: string;
  hub: LiveHub;
  mailer: Mailer;
  limits: Limits;
  limiters: {
    authIp: Limiter;
    loginIpCallsign: Limiter;
    loginCallsign: Limiter;
    mailIp: Limiter;
    mailAddress: Limiter;
    writeIp: Limiter;
    pwChange: Limiter;
    logUpload: Limiter;
    loginMailAccount: Limiter;
    loginMailIp: Limiter;
    loginMailAddress: Limiter;
    loginMailDay: Limiter;
  };
}

export interface SessionUser {
  id: number;
  callsign: string;
  role: 'user' | 'admin';
  email: string | null;
  emailVerified: boolean;
  lang: Lang;
  /** Booking paused after three missed log deadlines. */
  banned: boolean;
  /** Private: only ever sent to the user themself and to the admin. */
  firstName: string;
  lastName: string;
}

export const COOKIE = 'yota_sid';

export function currentUser(ctx: Ctx, req: FastifyRequest): SessionUser | null {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  const row = ctx.db
    .select({
      id: users.id, callsign: users.callsign, role: users.role, email: users.email, ev: users.email_verified, lang: users.lang,
      banned: users.banned, firstName: users.first_name, lastName: users.last_name,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.user_id))
    .where(and(eq(sessions.token_hash, hashToken(token, ctx.secret)), gt(sessions.expires_at, ctx.now())))
    .get();
  if (!row) return null;
  return { id: row.id, callsign: row.callsign, role: row.role, email: row.email, emailVerified: row.ev === 1, lang: asLang(row.lang), banned: row.banned === 1, firstName: row.firstName, lastName: row.lastName };
}

export function requireUser(ctx: Ctx, req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  const u = currentUser(ctx, req);
  if (!u) {
    reply.code(401).send({ error: 'unauthorized', message: 'Please log in.' });
    return null;
  }
  return u;
}

/** Logged in AND email verified (required to book). */
export function requireVerified(ctx: Ctx, req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  const u = requireUser(ctx, req, reply);
  if (!u) return null;
  if (!u.emailVerified) {
    reply.code(403).send({ error: 'email_unverified', message: 'Add and verify your email address before booking.' });
    return null;
  }
  return u;
}

export function requireAdmin(ctx: Ctx, req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  const u = requireUser(ctx, req, reply);
  if (!u) return null;
  if (u.role !== 'admin' || u.callsign !== 'admin') {
    reply.code(403).send({ error: 'forbidden', message: 'Admin only.' });
    return null;
  }
  return u;
}

