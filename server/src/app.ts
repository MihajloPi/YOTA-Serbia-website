import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { EventConfig } from './config';
import { openDb, type DB } from './db';
import { LiveHub } from './live';
import type { Ctx } from './ctx';
import { Mailer, type MailSettings } from './mail';
import { DEFAULT_LIMITS, Limiter, type Limits } from './limiter';
import { authRoutes } from './routes/auth';
import { bookingRoutes } from './routes/bookings';
import { calendarRoutes } from './routes/calendar';
import { adminRoutes } from './routes/admin';
import { galleryRoutes } from './routes/gallery';
import { logRoutes } from './routes/logs';
import { initReminders } from './reminders';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Route takes raw application/octet-stream bytes (gallery, logs). */
    rawUpload?: boolean;
  }
}

export interface AppOptions {
  config: EventConfig;
  dbPath: string;
  secret?: string;
  /** Destination of admin codes/reset links. Without it the "admin" account cannot be registered. */
  adminEmail?: string | null;
  /** Where gallery images are stored. Default: "gallery" next to the database. */
  galleryDir?: string;
  /** Where submitted radio logs are stored (never served publicly). Default: "logs" next to the database. */
  logDir?: string;
  publicUrl?: string;
  now?: () => number;
  webRoot?: string | null;
  limits?: Partial<Limits>;
  logger?: boolean;
  /** Honour X-Forwarded-For from ONE proxy hop (right-most address). Only enable behind a reverse proxy you control (env TRUST_PROXY). Default false. */
  trustProxy?: boolean;
  /** Mail transport. Default: dev transport (in-memory outbox, no console noise). */
  mail?: MailSettings;
  /** Expose GET /api/dev/outbox. Ignored (forced off) when NODE_ENV=production. */
  devOutbox?: boolean;
}

const ERROR_CODES: Record<string, { error: string; message: string }> = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { error: 'unsupported_media_type', message: 'Use application/json.' },
  FST_ERR_CTP_BODY_TOO_LARGE: { error: 'payload_too_large', message: 'Request body is too large.' },
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: { error: 'bad_request', message: 'Invalid Content-Length.' },
  FST_ERR_CTP_EMPTY_JSON_BODY: { error: 'invalid_json', message: 'Request body is not valid JSON.' },
};

export async function buildApp(opts: AppOptions): Promise<{ app: FastifyInstance; ctx: Ctx; db: DB }> {
  const db = openDb(opts.dbPath);
  const hub = new LiveHub();
  const now = opts.now ?? (() => Date.now());
  const limits: Limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const dataDir = (name: string) => (opts.dbPath === ':memory:' ? join(tmpdir(), `yota-${name}-${process.pid}`) : join(dirname(opts.dbPath), name));
  const galleryDir = opts.galleryDir ?? dataDir('gallery');
  const logDir = opts.logDir ?? dataDir('logs');
  // trustProxy = 1 hop: req.ip is the right-most X-Forwarded-For entry (the one our proxy added), never a client-chosen one.
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: opts.trustProxy ? (_address: string, hop: number) => hop === 0 : false, bodyLimit: 32 * 1024 });
  const mailer = new Mailer(opts.mail ?? { mode: 'dev', from: 'dev@localhost', log: false }, {
    info: (m) => app.log.info(m),
    error: (m) => app.log.error(m),
  });
  const ctx: Ctx = {
    db,
    cfg: opts.config,
    now,
    secret: opts.secret ?? 'dev-secret',
    secureCookie: (opts.publicUrl ?? '').startsWith('https://'),
    publicUrl: opts.publicUrl ?? 'http://localhost:3000',
    adminEmail: opts.adminEmail ? opts.adminEmail.trim().toLowerCase() : null,
    galleryDir,
    logDir,
    hub,
    mailer,
    limits,
    limiters: {
      authIp: new Limiter(limits.authIpPerMin, 60_000, now),
      loginIpCallsign: new Limiter(limits.loginFailIpCallsign, 5 * 60_000, now),
      loginCallsign: new Limiter(limits.loginFailCallsign, 15 * 60_000, now),
      mailIp: new Limiter(limits.mailIpPer15m, 15 * 60_000, now),
      mailAddress: new Limiter(limits.mailPerAddressPerHour, 3600_000, now),
      writeIp: new Limiter(limits.apiWriteIpPerMin, 60_000, now),
      pwChange: new Limiter(limits.pwChangeFail, 15 * 60_000, now),
      logUpload: new Limiter(limits.logUploadsPerHour, 3600_000, now),
      loginMailAccount: new Limiter(limits.loginMailPerAccountPerHour, 3600_000, now),
      loginMailIp: new Limiter(limits.loginMailIpPer15m, 15 * 60_000, now),
      loginMailAddress: new Limiter(limits.loginMailPerAddressPerHour, 3600_000, now),
      loginMailDay: new Limiter(limits.loginMailPerDay, 24 * 3600_000, now),
    },
  };

  await app.register(compress, { threshold: 1024 });
  await app.register(cookie);
  // clients never send anything meaningful: keep inbound frames tiny
  await app.register(websocket, {
    options: { maxPayload: 1024 },
    // an oversize or broken frame is the client's problem: one short warning, no stack trace at error level
    errorHandler: (err, socket, req) => {
      req.log.warn({ code: (err as { code?: string }).code }, `websocket closed: ${err.message}`);
      socket.terminate();
    },
  });

  // JSON parser: an empty body with a JSON content-type is allowed (e.g. DELETE); bad JSON -> 400 invalid_json.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const s = typeof body === 'string' ? body : body.toString('utf8');
    if (s.trim() === '') return done(null, undefined);
    try {
      done(null, JSON.parse(s));
    } catch {
      done(Object.assign(new Error('Request body is not valid JSON.'), { statusCode: 400, code: 'FST_ERR_CTP_EMPTY_JSON_BODY' }));
    }
  });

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

  // Every error body: { error, code, message, ... } (code mirrors error; clients translate by code).
  app.addHook('preSerialization', async (_req, reply, payload) => {
    if (reply.statusCode >= 400 && payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const p = payload as Record<string, unknown>;
      if (typeof p.error === 'string' && p.code === undefined) return { ...p, code: p.error };
    }
    return payload;
  });
  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') req.raw.resume(); // chunked body over the limit: drain it
    if (status >= 500) {
      req.log.error(err);
      return reply.code(500).send({ error: 'internal_error', message: 'Internal server error.' });
    }
    const known = (err.code && ERROR_CODES[err.code]) || { error: status === 429 ? 'rate_limited' : 'bad_request', message: 'Bad request.' };
    return reply.code(status).send(known);
  });

  // Decided by the MATCHED route, never by the raw URL (a percent-encoded path such as /%61pi/... must not slip past).
  const isApiRoute = (req: { routeOptions?: { url?: string } }) => (req.routeOptions?.url ?? '').startsWith('/api/');
  // A body announced as bigger than the route allows gets a clean JSON 413 at once; the rest is read and discarded so
  // the client receives the answer instead of a reset connection (any route, known or not).
  app.addHook('onRequest', async (req, reply) => {
    const announced = Number(req.headers['content-length']);
    const limit = req.routeOptions?.bodyLimit ?? app.initialConfig.bodyLimit;
    if (Number.isFinite(announced) && announced > limit) {
      req.raw.resume();
      return reply.code(413).send({ error: 'payload_too_large', message: 'Request body is too large.' });
    }
  });
  app.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && isApiRoute(req)) {
      const wait = ctx.limiters.writeIp.hit(req.ip);
      if (wait)
        return reply
          .code(429)
          .header('Retry-After', String(wait))
          .send({ error: 'rate_limited', message: `Too many requests. Try again in ${wait} s.`, retryAfter: wait });
    }
  });

  // Reject state-changing requests that are not JSON (blocks simple cross-site form posts).
  app.addHook('preValidation', async (req, reply) => {
    // The gallery upload takes raw bytes as application/octet-stream (cross-site forms cannot send that type).
    if (req.routeOptions.config && (req.routeOptions.config as { rawUpload?: boolean }).rawUpload) return;
    if (req.method !== 'GET' && req.method !== 'HEAD' && isApiRoute(req) && req.body !== undefined) {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json'))
        return reply.code(415).send({ error: 'unsupported_media_type', message: 'Use application/json.' });
    }
  });

  initReminders(ctx);
  const { purgeStale } = authRoutes(app, ctx);
  bookingRoutes(app, ctx);
  calendarRoutes(app, ctx);
  adminRoutes(app, ctx);
  galleryRoutes(app, ctx);
  logRoutes(app, ctx);

  // Dev-only outbox so testers can read verification codes. Impossible in production.
  if (opts.devOutbox && process.env.NODE_ENV !== 'production' && mailer.mode === 'dev') {
    app.get('/api/dev/outbox', async (req) => {
      const q = req.query as { to?: string; kind?: string };
      let mails = mailer.outbox.map((m) => ({ ...m, attachments: m.attachments?.map((a) => ({ filename: a.filename, size: a.content.length })) }));
      if (q.to) mails = mails.filter((m) => m.to === q.to!.toLowerCase());
      if (q.kind) mails = mails.filter((m) => m.kind === q.kind);
      return { mails };
    });
    app.delete('/api/dev/outbox', async () => {
      mailer.outbox.length = 0;
      return { ok: true };
    });
  }

  app.get('/api/live', { websocket: true }, (socket) => {
    hub.add(socket);
    socket.send(JSON.stringify({ type: 'hello', year: ctx.cfg.year }));
  });

  app.get('/api/health', async () => ({ ok: true }));

  const ping = setInterval(() => hub.ping(), 30000);
  ping.unref();
  const purge = setInterval(() => purgeStale(), 3600_000);
  purge.unref();
  app.addHook('onClose', async () => {
    clearInterval(ping);
    clearInterval(purge);
    hub.closeAll();
    db.$client.close();
  });

  const webRoot = opts.webRoot === undefined ? join(process.cwd(), 'web', 'dist') : opts.webRoot;
  const serveSpa = !!webRoot && existsSync(webRoot);
  if (serveSpa) await app.register(fastifyStatic, { root: webRoot!, wildcard: false, index: ['index.html'] });
  app.setNotFoundHandler((req, reply) => {
    // only extension-less routes are SPA routes; a missing file (/assets/x.js, /favicon.ico, /x.png) is a real 404
    let path = req.url.split('?')[0];
    try { path = decodeURIComponent(path); } catch { /* keep raw */ }
    const isApi = path === '/api' || path.startsWith('/api/');
    const fileLike = /\.[A-Za-z0-9]+$/.test(path) || path.startsWith('/assets/');
    if (serveSpa && (req.method === 'GET' || req.method === 'HEAD') && !isApi && !fileLike) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'not_found', message: 'Not found.' });
  });
  return { app, ctx, db };
}

