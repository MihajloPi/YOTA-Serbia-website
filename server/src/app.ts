import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { EventConfig } from './config';
import { openDb, type DB } from './db';
import { LiveHub } from './live';
import type { Ctx } from './ctx';
import { authRoutes } from './routes/auth';
import { bookingRoutes } from './routes/bookings';
import { calendarRoutes } from './routes/calendar';
import { adminRoutes } from './routes/admin';

export interface AppOptions {
  config: EventConfig;
  dbPath: string;
  secret?: string;
  adminCallsign?: string | null;
  publicUrl?: string;
  now?: () => number;
  webRoot?: string | null;
  authRateLimit?: { max: number; timeWindow: string };
  logger?: boolean;
}

export async function buildApp(opts: AppOptions): Promise<{ app: FastifyInstance; ctx: Ctx; db: DB }> {
  const db = openDb(opts.dbPath);
  const hub = new LiveHub();
  const ctx: Ctx = {
    db,
    cfg: opts.config,
    now: opts.now ?? (() => Date.now()),
    secret: opts.secret ?? 'dev-secret',
    secureCookie: (opts.publicUrl ?? '').startsWith('https://'),
    adminCallsign: opts.adminCallsign ? opts.adminCallsign.toUpperCase() : null,
    hub,
  };
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 32 * 1024 });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(websocket);

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
    );
    return payload;
  });

  // Reject state-changing requests that are not JSON (blocks simple cross-site form posts).
  app.addHook('preValidation', async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/') && req.body !== undefined) {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json'))
        return reply.code(415).send({ error: 'unsupported_media_type', message: 'Use application/json.' });
    }
  });

  authRoutes(app, ctx, opts.authRateLimit ?? { max: 20, timeWindow: '1 minute' });
  bookingRoutes(app, ctx);
  calendarRoutes(app, ctx);
  adminRoutes(app, ctx);

  app.get('/api/live', { websocket: true }, (socket) => {
    hub.add(socket);
    socket.send(JSON.stringify({ type: 'hello', year: ctx.cfg.year }));
  });

  app.get('/api/health', async () => ({ ok: true }));

  const ping = setInterval(() => hub.ping(), 30000);
  ping.unref();
  app.addHook('onClose', async () => {
    clearInterval(ping);
    hub.closeAll();
    db.close();
  });

  const webRoot = opts.webRoot === undefined ? join(process.cwd(), 'web', 'dist') : opts.webRoot;
  if (webRoot && existsSync(webRoot)) {
    await app.register(fastifyStatic, { root: webRoot, wildcard: false, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') return reply.code(404).send({ error: 'not_found' });
      return reply.sendFile('index.html');
    });
  }
  return { app, ctx, db };
}
