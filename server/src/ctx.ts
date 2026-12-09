import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db';
import type { EventConfig } from './config';
import type { LiveHub } from './live';
import { hashToken } from './auth';

export interface Ctx {
  db: DB;
  cfg: EventConfig;
  now: () => number;
  secret: string;
  secureCookie: boolean;
  adminCallsign: string | null;
  hub: LiveHub;
}

export interface SessionUser {
  id: number;
  callsign: string;
  role: 'user' | 'admin';
}

export const COOKIE = 'yota_sid';

export function currentUser(ctx: Ctx, req: FastifyRequest): SessionUser | null {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  const row = ctx.db
    .prepare(
      `SELECT u.id, u.callsign, u.role FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token, ctx.secret), ctx.now()) as SessionUser | undefined;
  return row ?? null;
}

export function requireUser(ctx: Ctx, req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  const u = currentUser(ctx, req);
  if (!u) {
    reply.code(401).send({ error: 'unauthorized', message: 'Please log in.' });
    return null;
  }
  return u;
}

export function requireAdmin(ctx: Ctx, req: FastifyRequest, reply: FastifyReply): SessionUser | null {
  const u = requireUser(ctx, req, reply);
  if (!u) return null;
  if (u.role !== 'admin') {
    reply.code(403).send({ error: 'forbidden', message: 'Admin only.' });
    return null;
  }
  return u;
}
