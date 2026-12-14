import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from './config';
import { buildApp } from './app';
import { resolveMail } from './mail';
import { runReminders } from './reminders';
import { resolveAdminEmail, resolvePublicUrl } from './env';

// Load .env for bare `npm start` (Docker/systemd inject env themselves; existing variables are never overridden).
// Test and dev harnesses set NO_DOTENV=1 so a filled .env (real SMTP password) is never even read by them.
if (!process.env.NO_DOTENV && existsSync('.env')) {
  try {
    process.loadEnvFile('.env');
  } catch (e) {
    console.warn(`Could not read .env: ${(e as Error).message}`);
  }
}

const fatal = (m: string): never => {
  console.error(`FATAL: ${m}`);
  process.exit(1);
};
const attempt = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    return fatal((e as Error).message);
  }
};

const configPath = resolve(process.env.CONFIG_PATH ?? 'config/event.json');
const config = loadConfig(configPath);
const production = process.env.NODE_ENV === 'production';
const secret = process.env.SESSION_SECRET ?? '';
if (!secret || secret === 'change-me') {
  if (production) fatal('SESSION_SECRET is not set (or still "change-me"). Refusing to start in production.');
  console.warn('WARNING: SESSION_SECRET is not set; using an insecure default. Set it in .env.');
}

const mail = attempt(() => resolveMail(process.env));
if (mail.warning) {
  const bar = '='.repeat(78);
  console.warn(`\n${bar}\n  WARNING: ${mail.warning}\n${bar}\n`);
}

for (const n of mail.notes) console.warn(`WARNING: ${n}`);

const publicUrl = attempt(() => resolvePublicUrl(process.env));
if (publicUrl.warning) console.warn(`WARNING: ${publicUrl.warning}`);
const adminEmail = attempt(() => resolveAdminEmail(process.env.ADMIN_EMAIL));
if (!adminEmail) console.warn('WARNING: ADMIN_EMAIL is not set: the "admin" account cannot be registered or reset.');
if (process.env.ADMIN_CALLSIGN) console.warn('WARNING: ADMIN_CALLSIGN is no longer used (register the "admin" account instead); remove it from your environment.');

// Test-only knob: raise the generic per-IP limits (Playwright creates dozens of accounts from one IP).
// Login-failure limits are never relaxed, and it is ignored in production.
const relax = production ? 1 : Math.max(1, Number(process.env.RATE_LIMIT_RELAX ?? 1) || 1);
const dailyLoginMails = Number(process.env.LOGIN_MAIL_DAILY_LIMIT);
const limits = {
  authIpPerMin: 60 * relax,
  mailIpPer15m: 10 * relax,
  apiWriteIpPerMin: 240 * relax,
  loginMailIpPer15m: 12 * relax,
  loginMailPerAccountPerHour: 6 * relax,
  loginMailPerAddressPerHour: 6 * relax,
  ...(Number.isFinite(dailyLoginMails) && dailyLoginMails > 0 ? { loginMailPerDay: Math.floor(dailyLoginMails) } : {}),
};

const trustProxy = ['true', '1', 'yes'].includes((process.env.TRUST_PROXY ?? '').toLowerCase());
const dbPath = resolve(process.env.DB_PATH ?? 'data/yota.sqlite');

const { app, ctx } = await buildApp({
  config,
  dbPath,
  galleryDir: process.env.GALLERY_DIR ? resolve(process.env.GALLERY_DIR) : undefined,
  logDir: process.env.LOG_DIR ? resolve(process.env.LOG_DIR) : undefined,
  webRoot: process.env.WEB_ROOT ? resolve(process.env.WEB_ROOT) : undefined, // default web/dist; the e2e run points it at a private build
  secret: secret || 'insecure-dev-secret',
  adminEmail,
  publicUrl: publicUrl.url,
  trustProxy,
  limits,
  mail: mail.settings,
  devOutbox: mail.devOutbox,
  logger: true,
});

const port = Number(process.env.PORT || 3000);
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
app.log.info(`Event ${config.year}: ${config.callsigns.join(', ')} (${config.startUtc} .. ${config.endUtc})`);
app.log.info(`Mail mode: ${mail.settings.mode}; trustProxy=${trustProxy}; devOutbox=${mail.devOutbox}; publicUrl=${publicUrl.url}`);
if (mail.devOutbox) app.log.warn('GET /api/dev/outbox is ENABLED (MAIL_DEV=true, not production). Never expose this server publicly.');

// log reminders, strikes and bans: once at start (catches up after downtime), then every minute
const tick = () => void runReminders(ctx).catch((e) => app.log.error({ err: e }, 'reminder pass failed'));
tick();
setInterval(tick, 60_000).unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void app.close().then(() => process.exit(0)));
}
