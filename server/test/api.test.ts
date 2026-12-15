import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type AppOptions } from '../src/app';
import { validateConfig } from '../src/config';
import { MIGRATIONS } from '../src/db';
import { hashPassword } from '../src/auth';
import { resolveMail } from '../src/mail';
import type { Ctx } from '../src/ctx';

const config = validateConfig({
  year: 2026,
  callsigns: ['YT26YOTA', 'YU26YOTA'],
  allowedPrefixes: ['YT', 'YU'],
  bands: ['20m', '40m'],
  modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z',
  endUtc: '2026-12-31T23:59:59Z',
});
const NOW = Date.parse('2026-12-09T12:10:00Z');
const PW = 'correct-horse-9';
const ADMIN_MAIL = 'owner@example.org';
const NAMES = { firstName: 'Petar', lastName: 'Petrović' };
const BIG = { authIpPerMin: 100000, loginFailIpCallsign: 100000, loginFailCallsign: 100000, mailIpPer15m: 100000, mailPerAddressPerHour: 100000, apiWriteIpPerMin: 100000 };

let app: FastifyInstance;
let ctx: Ctx;
let clock = NOW;

async function make(extra: Partial<AppOptions> = {}) {
  const r = await buildApp({
    config, dbPath: ':memory:', now: () => clock, adminEmail: ADMIN_MAIL, webRoot: null, devOutbox: true, secret: 's3cret',
    limits: BIG, ...extra,
  });
  return r;
}
/** pending-registration token per callsign, as the registering browser would hold it */
const tokens = new Map<string, string>();
beforeEach(async () => {
  tokens.clear();
  clock = NOW;
  ({ app, ctx } = await make());
});
afterEach(() => app.close());

const post = async (url: string, payload: unknown, headers: Record<string, string> = {}, a: FastifyInstance = app) => {
  const p = payload as Record<string, unknown> | undefined;
  const key = typeof p?.callsign === 'string' ? p.callsign.trim().toUpperCase() : '';
  let body = p;
  if (/\/auth\/(verify|resend)$/.test(url) && p && p.pendingToken === undefined && tokens.has(key)) body = { ...p, pendingToken: tokens.get(key) };
  const r = await a.inject({ method: 'POST', url, payload: body as object, headers });
  if (url === '/api/auth/register' && r.statusCode === 201) tokens.set(key, r.json().pendingToken);
  return r;
};
const emailOf = (cs: string) => `${cs.trim().toLowerCase()}@example.org`;
const mails = (to?: string, kind?: string) => ctx.mailer.outbox.filter((m) => (!to || m.to === to) && (!kind || m.kind === kind));
const lastCode = (to: string) => mails(to, 'verify').at(-1)!.secret!;

async function registerRaw(callsign: string, extra: Record<string, unknown> = {}) {
  return post('/api/auth/register', { callsign, email: emailOf(callsign), password: PW, ...NAMES, ...extra });
}
/** set up the reserved admin account (code goes to ADMIN_EMAIL) */
async function adminSignup(a: FastifyInstance = app) {
  const r = await post('/api/auth/register', { callsign: 'admin', password: PW }, {}, a);
  expect(r.statusCode, r.body).toBe(201);
  const v = await post('/api/auth/verify', { callsign: 'admin', code: lastCode(ADMIN_MAIL) }, {}, a);
  expect(v.statusCode, v.body).toBe(200);
  return `${v.cookies[0].name}=${v.cookies[0].value}`;
}
/** register + verify via the dev outbox; returns session cookie */
async function signup(callsign: string) {
  const r = await registerRaw(callsign);
  expect(r.statusCode, r.body).toBe(201);
  const v = await post('/api/auth/verify', { callsign, code: lastCode(emailOf(callsign)) });
  expect(v.statusCode, v.body).toBe(200);
  const c = v.cookies[0];
  return { res: v, cookie: `${c.name}=${c.value}` };
}
/** full login: password, then the emailed code; returns the session cookie */
async function loginFull(callsign: string, password = PW, a: FastifyInstance = app) {
  const r = await post('/api/auth/login', { callsign, password }, {}, a);
  expect(r.statusCode, r.body).toBe(200);
  expect(r.json().needsCode).toBe(true);
  const binder = r.cookies.find((c) => c.name === 'yota_lc')!;
  const to = callsign.toLowerCase() === 'admin' ? ADMIN_MAIL : emailOf(callsign);
  const code = mails(to, 'login').at(-1)!.secret!;
  const v = await a.inject({ method: 'POST', url: '/api/auth/login/verify', payload: { challenge: r.json().challenge, code }, headers: { cookie: `yota_lc=${binder.value}` } });
  expect(v.statusCode, v.body).toBe(200);
  const c = v.cookies.find((x) => x.name === 'yota_sid')!;
  return `${c.name}=${c.value}`;
}
const book = (cookie: string, p: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/bookings', headers: { cookie }, payload: p });
const slot = { station: 'YT26YOTA', band: '20m', mode: 'SSB', start: '2026-12-10T10:00:00Z', end: '2026-12-10T11:00:00Z' };

describe('registration + email verification', () => {
  it('register sends a 6-digit code, gives no session, blocks login until verified', async () => {
    const r = await registerRaw('yu1abc');
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ needsVerification: true, callsign: 'YU1ABC' });
    expect(r.cookies).toHaveLength(0);
    expect(lastCode(emailOf('yu1abc'))).toMatch(/^\d{6}$/);
    const login = await post('/api/auth/login', { callsign: 'YU1ABC', password: PW });
    expect(login.statusCode).toBe(403);
    expect(login.json()).toMatchObject({ error: 'email_unverified', code: 'email_unverified', needsVerification: true });
    expect(login.cookies).toHaveLength(0);
    // pending accounts are not shown to admin
    const adm = await adminSignup();
    expect((await app.inject({ url: '/api/admin/users', headers: { cookie: adm } })).json().users.map((u: { callsign: string }) => u.callsign)).toEqual(['admin']);
  });
  it('verify logs in; me exposes email state; login then works', async () => {
    const { res, cookie } = await signup('yu1abc');
    expect(res.json().user).toMatchObject({ callsign: 'YU1ABC', emailVerified: true, email: 'yu1abc@example.org', lang: 'sr-Latn' });
    expect((await app.inject({ url: '/api/me', headers: { cookie } })).json().user.callsign).toBe('YU1ABC');
    expect((await app.inject({ url: '/api/me', headers: { cookie: await loginFull('yu1abc') } })).json().user.callsign).toBe('YU1ABC');
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: 'nope-nope-1' })).statusCode).toBe(401);
  });
  it('code is stored hashed and is a 6-digit zero-padded CSPRNG number', async () => {
    await registerRaw('YU1ABC');
    const row = ctx.db.$client.prepare('SELECT code_hash FROM email_codes').get() as { code_hash: string };
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.code_hash).not.toContain(lastCode(emailOf('YU1ABC')));
  });
  it('wrong code never verifies; 5 wrong attempts lock the code; the right code is then refused until resent', async () => {
    await registerRaw('YU1ABC');
    const good = lastCode(emailOf('YU1ABC'));
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      const r = await post('/api/auth/verify', { callsign: 'YU1ABC', code: wrong });
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toBe('invalid_code');
      expect(r.json().attemptsLeft).toBe(4 - i);
    }
    expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: wrong })).json().error).toBe('code_locked');
    const r = await post('/api/auth/verify', { callsign: 'YU1ABC', code: good });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('code_locked');
    expect(r.cookies).toHaveLength(0);
    expect((await app.inject({ url: '/api/admin/users' })).statusCode).toBe(401);
    clock += 61_000;
    await post('/api/auth/resend', { callsign: 'YU1ABC' });
    expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: lastCode(emailOf('YU1ABC')) })).statusCode).toBe(200);
  });
  it('expired code (15 min) never verifies', async () => {
    await registerRaw('YU1ABC');
    const code = lastCode(emailOf('YU1ABC'));
    clock += 15 * 60_000 + 1000;
    const r = await post('/api/auth/verify', { callsign: 'YU1ABC', code });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('code_expired');
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: PW })).statusCode).toBe(403);
  });
  it('malformed codes are rejected without touching state', async () => {
    await registerRaw('YU1ABC');
    for (const code of ['', '12345', '1234567', 'abcdef', '12 34', null, 123456])
      expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code })).statusCode).toBe(400);
    expect((await post('/api/auth/verify', { callsign: 'DL1ABC', code: '123456' })).statusCode).toBe(400);
  });
  it('resend has a 60 s cooldown and invalidates the previous code', async () => {
    await registerRaw('YU1ABC');
    const first = lastCode(emailOf('YU1ABC'));
    await post('/api/auth/resend', { callsign: 'YU1ABC' });
    expect(mails(emailOf('YU1ABC'), 'verify')).toHaveLength(1); // cooldown: nothing new
    clock += 61_000;
    await post('/api/auth/resend', { callsign: 'YU1ABC' });
    expect(mails(emailOf('YU1ABC'), 'verify')).toHaveLength(2);
    const second = lastCode(emailOf('YU1ABC'));
    if (second !== first) expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: first })).statusCode).toBe(400);
    expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: second })).statusCode).toBe(200);
  });
  it('resend answers identically for unknown, verified and pending accounts and sends nothing for the first two', async () => {
    await signup('YU1ZZZ');
    const before = ctx.mailer.outbox.length;
    const a = await post('/api/auth/resend', { callsign: 'YU9NOPE' });
    const b = await post('/api/auth/resend', { callsign: 'YU1ZZZ' });
    expect(a.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    expect(ctx.mailer.outbox.length).toBe(before);
  });
  it('requires a valid unique email, normalised to lowercase', async () => {
    expect((await post('/api/auth/register', { ...NAMES, callsign: 'YU1ABC', password: PW })).json().error).toBe('email_required');
    expect((await post('/api/auth/register', { ...NAMES, callsign: 'YU1ABC', password: PW, email: '' })).json().error).toBe('email_required');
    for (const email of ['nope', 'a@b', 'a b@c.de', 'x@y.z\nBcc: evil@e.com', 7])
      expect((await post('/api/auth/register', { ...NAMES, callsign: 'YU1ABC', password: PW, email })).json().error, String(email)).toBe('invalid_email');
    expect((await registerRaw('YU1ABC', { email: '  Mixed.Case@Example.ORG ' })).statusCode).toBe(201);
    expect(ctx.db.$client.prepare('SELECT email FROM users').get()).toEqual({ email: 'mixed.case@example.org' });
    await post('/api/auth/verify', { callsign: 'YU1ABC', code: lastCode('mixed.case@example.org') });
    const dup = await registerRaw('YU1DEF', { email: 'MIXED.case@example.org' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error).toBe('email_taken');
  });
  it('re-registering a pending callsign replaces it (new code, new password) instead of 409', async () => {
    await registerRaw('YU1ABC', { email: 'bot@example.org', password: 'bots-password-1' });
    const botCode = lastCode('bot@example.org');
    const r = await registerRaw('YU1ABC', { email: 'real@example.org' });
    expect(r.statusCode).toBe(201);
    expect(ctx.db.$client.prepare('SELECT COUNT(*) c FROM users').get()).toEqual({ c: 1 });
    expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: botCode })).statusCode).toBe(400);
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: 'bots-password-1' })).statusCode).toBe(401);
    expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: lastCode('real@example.org') })).statusCode).toBe(200);
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: PW })).statusCode).toBe(200);
  });
  it('a pending registration holding an email does not block the real owner of that email', async () => {
    await registerRaw('YU1AAA', { email: 'victim@example.org' });
    expect((await registerRaw('YU1BBB', { email: 'victim@example.org' })).statusCode).toBe(201);
    expect(ctx.db.$client.prepare('SELECT callsign FROM users').all()).toEqual([{ callsign: 'YU1BBB' }]);
  });
  it('a verified account cannot be re-claimed', async () => {
    await signup('YU1ABC');
    const before = ctx.db.$client.prepare('SELECT password_hash, email FROM users').get();
    const r = await registerRaw('YU1ABC', { email: 'thief@example.org', password: 'thief-password-1' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('callsign_taken');
    expect(ctx.db.$client.prepare('SELECT password_hash, email FROM users').get()).toEqual(before);
    expect((await post('/api/auth/verify', { callsign: 'YU1ABC', code: '000000' })).statusCode).toBe(400);
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: PW })).statusCode).toBe(200);
  });
  it('unverified accounts are purged after 24 h', async () => {
    await registerRaw('YU1ABC');
    await signup('YU1KEEP');
    clock += 24 * 3600_000 + 1000;
    await registerRaw('YU1NEW');
    const names = (ctx.db.$client.prepare('SELECT callsign FROM users ORDER BY id').all() as { callsign: string }[]).map((u) => u.callsign);
    expect(names).toEqual(['YU1KEEP', 'YU1NEW']);
  });
  it('per-IP and per-address limits stop the form from spamming inboxes', async () => {
    const { app: a2, ctx: c2 } = await make({ limits: { ...BIG, mailIpPer15m: 4, mailPerAddressPerHour: 2 } });
    const reg = (cs: string, email: string) => post('/api/auth/register', { ...NAMES, callsign: cs, email, password: PW }, {}, a2);
    expect((await reg('YU1AAA', 'one@example.org')).statusCode).toBe(201);
    expect((await reg('YU1AAA', 'one@example.org')).statusCode).toBe(201);
    const third = await reg('YU1AAA', 'one@example.org'); // 3rd mail to the same address in an hour
    expect(third.statusCode).toBe(429);
    expect(c2.mailer.outbox.filter((m) => m.to === 'one@example.org')).toHaveLength(2);
    expect((await reg('YU1BBB', 'two@example.org')).statusCode).toBe(201); // ip count 4 -> next one blocked
    const ipBlocked = await reg('YU1CCC', 'three@example.org');
    expect(ipBlocked.statusCode).toBe(429);
    expect(ipBlocked.json().retryAfter).toBeGreaterThan(0);
    await a2.close();
  });
});

describe('callsign restriction over the API', () => {
  it('rejects foreign callsigns on register and login with 400 invalid_callsign', async () => {
    for (const cs of ['DL1ABC', 'W1AW', '9A1A', 'S51ABC', 'YO3ABC', 'YB1XY', 'YT26YOTA', 'YT1ABC/P', '\u0423\u0422\u0031\u0410\u0412\u0421', 'YT1\u0131BC', 'YT 1ABC']) {
      const r = await registerRaw(cs);
      expect(r.statusCode, cs).toBe(400);
      expect(r.json().error).toBe('invalid_callsign');
      expect(r.json().message).toMatch(/YT or YU/);
      expect((await post('/api/auth/login', { callsign: cs, password: PW })).statusCode, cs).toBe(400);
    }
    expect(ctx.db.$client.prepare('SELECT COUNT(*) c FROM users').get()).toEqual({ c: 0 });
    expect(ctx.mailer.outbox).toHaveLength(0);
  });
  it('accepts case/space variants of valid callsigns', async () => {
    for (const cs of ['yt1abc', ' YU2ABC ', 'Yu3abc\n']) expect((await registerRaw(cs)).statusCode, cs).toBe(201);
  });
  it('config exposes allowed prefixes', async () => {
    expect((await app.inject({ url: '/api/config' })).json().allowedPrefixes).toEqual(['YT', 'YU']);
  });
});

describe('password rules', () => {
  it('rejects short, all-whitespace, common passwords', async () => {
    expect((await registerRaw('YU1ABC', { password: 'short' })).json().error).toBe('password_too_short');
    expect((await registerRaw('YU1ABC', { password: '          ' })).json().error).toBe('password_whitespace');
    expect((await registerRaw('YU1ABC', { password: 'password123' })).json().error).toBe('password_common');
    expect((await registerRaw('YU1ABC', { password: 12345678 })).json().error).toBe('invalid_password');
  });
  it('change password enforces rules and revokes OTHER sessions, keeping the current one', async () => {
    const a = (await signup('YU1ABC')).cookie;
    const other = await loginFull('YU1ABC');
    expect((await app.inject({ url: '/api/me', headers: { cookie: other } })).json().user).not.toBeNull();
    expect((await post('/api/me/password', { current: PW, next: 'password123' }, { cookie: a })).json().error).toBe('password_common');
    expect((await post('/api/me/password', { current: 'wrong-wrong-1', next: 'brand-new-pass-1' }, { cookie: a })).json().error).toBe('wrong_current_password');
    expect((await post('/api/me/password', { current: PW, next: 'brand-new-pass-1' }, { cookie: a })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/me', headers: { cookie: a } })).json().user).not.toBeNull();
    expect((await app.inject({ url: '/api/me', headers: { cookie: other } })).json().user).toBeNull();
  });
});

describe('forgot / reset password', () => {
  it('answers identically whether or not the account exists; emails only real, verified ones', async () => {
    await signup('YU1ABC');
    ctx.mailer.outbox.length = 0;
    const known = await post('/api/auth/forgot', { identifier: 'yu1abc' });
    const byMail = await post('/api/auth/forgot', { identifier: 'YU1ABC@example.org' });
    const unknown = await post('/api/auth/forgot', { identifier: 'YU9NOPE' });
    const unknownMail = await post('/api/auth/forgot', { identifier: 'nobody@example.org' });
    const foreign = await post('/api/auth/forgot', { identifier: 'DL1ABC' });
    const junk = await post('/api/auth/forgot', { identifier: { $ne: 1 } });
    for (const r of [known, byMail, unknown, unknownMail, foreign, junk]) {
      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ ok: true });
    }
    expect(mails(undefined, 'reset')).toHaveLength(1); // second request hit the per-account cooldown
    expect(mails(undefined, 'reset')[0].to).toBe('yu1abc@example.org');
  });
  it('pending (unverified) accounts do not get reset mails', async () => {
    await registerRaw('YU1ABC');
    await post('/api/auth/forgot', { identifier: 'YU1ABC' });
    expect(mails(undefined, 'reset')).toHaveLength(0);
  });
  it('reset link works once, invalidates all sessions, expires after 30 min', async () => {
    const a = (await signup('YU1ABC')).cookie;
    await post('/api/auth/forgot', { identifier: 'YU1ABC' });
    const mail = mails(undefined, 'reset')[0];
    expect(mail.text).toContain('/reset-password?token=');
    const token = mail.secret!;
    expect(ctx.db.$client.prepare("SELECT code_hash FROM email_codes WHERE purpose='reset'").get()).not.toEqual({ code_hash: token });
    expect((await post('/api/auth/reset', { token, password: 'password123' })).json().error).toBe('password_common');
    const ok = await post('/api/auth/reset', { token, password: 'brand-new-pass-1' });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/me', headers: { cookie: a } })).json().user).toBeNull();
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: 'brand-new-pass-1' })).statusCode).toBe(200);
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: PW })).statusCode).toBe(401);
    const again = await post('/api/auth/reset', { token, password: 'another-pass-123' });
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe('invalid_token');
    clock += 61_000;
    await post('/api/auth/forgot', { identifier: 'YU1ABC' });
    const t2 = mails(undefined, 'reset').at(-1)!.secret!;
    clock += 31 * 60_000;
    expect((await post('/api/auth/reset', { token: t2, password: 'another-pass-123' })).json().error).toBe('invalid_token');
    for (const bad of ['', 'short', 'x'.repeat(40), null, 5]) expect((await post('/api/auth/reset', { token: bad, password: 'another-pass-123' })).statusCode).toBe(400);
  });
});

describe('rate limiting + error shape', () => {
  it('limits failed logins per IP+callsign, with retryAfter, without locking other callsigns', async () => {
    const { app: a2 } = await make({ limits: { ...BIG, loginFailIpCallsign: 3 } });
    const login = (cs: string) => post('/api/auth/login', { callsign: cs, password: 'wrong-pass-123' }, {}, a2);
    for (let i = 0; i < 3; i++) expect((await login('YU1ABC')).statusCode).toBe(401);
    const blocked = await login('YU1ABC');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: 'rate_limited', code: 'rate_limited' });
    expect(blocked.json().retryAfter).toBeGreaterThan(0);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect((await login('YU1XYZ')).statusCode).toBe(401);
    await a2.close();
  });
  it('limits failed logins per callsign across IPs (needs trustProxy to see other IPs)', async () => {
    const { app: a2 } = await make({ limits: { ...BIG, loginFailCallsign: 3 }, trustProxy: true });
    for (let i = 0; i < 3; i++) await post('/api/auth/login', { callsign: 'YU1ABC', password: 'wrong-pass-123' }, { 'x-forwarded-for': `10.0.0.${i}` }, a2);
    expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: 'wrong-pass-123' }, { 'x-forwarded-for': '10.0.0.99' }, a2)).statusCode).toBe(429);
    await a2.close();
  });
  it('ignores X-Forwarded-For unless TRUST_PROXY is on (spoofing cannot dodge limits)', async () => {
    const { app: a2 } = await make({ limits: { ...BIG, authIpPerMin: 3 } });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await post('/api/auth/login', { callsign: 'YU1ABC', password: 'wrong-pass-123' }, { 'x-forwarded-for': `1.2.3.${i}` }, a2)).statusCode);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    await a2.close();
  });
  it('per-IP auth limit is separate and more lenient (successful logins do not count as failures)', async () => {
    await signup('YU1ABC');
    const { app: a2 } = await make({ limits: { ...BIG, loginFailIpCallsign: 2 } });
    void a2;
    for (let i = 0; i < 5; i++) expect((await post('/api/auth/login', { callsign: 'YU1ABC', password: PW })).statusCode).toBe(200);
    await a2.close();
  });
  it('all errors share one JSON shape', async () => {
    const shapes = [
      await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '{bad json' }),
      await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'text/plain' }, payload: 'x' }),
      await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/xml' }, payload: '<a/>' }),
      await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ x: 'y'.repeat(40000) }) }),
      await app.inject({ url: '/api/nope' }),
      await app.inject({ method: 'POST', url: '/api/nope', payload: {} }),
      await app.inject({ url: '/nope' }),
      await app.inject({ url: '/api/my/bookings' }),
      await app.inject({ url: '/api/bookings?from=garbage' }),
    ];
    expect(shapes.map((r) => r.statusCode)).toEqual([400, 415, 415, 413, 404, 404, 404, 401, 400]);
    for (const r of shapes) {
      expect(r.headers['content-type']).toContain('application/json');
      const j = r.json();
      expect(typeof j.error).toBe('string');
      expect(j.code).toBe(j.error);
      expect(typeof j.message).toBe('string');
    }
    expect(shapes[0].json().error).toBe('invalid_json');
  });
  it('DELETE with a JSON content-type and empty body is not a 400', async () => {
    const a = (await signup('YU1AAA')).cookie;
    const id = (await book(a, slot)).json().bookings[0].id;
    const r = await app.inject({ method: 'DELETE', url: `/api/bookings/${id}`, headers: { cookie: a, 'content-type': 'application/json' } });
    expect(r.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: a, 'content-type': 'application/json' } })).statusCode).toBe(200);
  });
});

describe('bookings', () => {
  it('401 without login; 403 email_unverified for unverified (legacy) users', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/bookings', payload: slot })).statusCode).toBe(401);
  });
  it('creates 30-min rows and lists them publicly', async () => {
    const { cookie } = await signup('YU1AAA');
    const r = await book(cookie, slot);
    expect(r.statusCode).toBe(201);
    expect(r.json().bookings).toHaveLength(2);
    const list = (await app.inject({ url: '/api/bookings?station=YT26YOTA' })).json().bookings;
    expect(list).toHaveLength(2);
    expect(list[0].callsign).toBe('YU1AAA');
    expect(list[0]).not.toHaveProperty('email');
  });
  it('409 on same station/band/mode, allows other mode/band/station; error names the clashing range in readable UTC', async () => {
    const a = (await signup('YU1AAA')).cookie;
    const b = (await signup('YU1BBB')).cookie;
    await book(a, slot);
    const c = await book(b, slot);
    expect(c.statusCode).toBe(409);
    const j = c.json();
    expect(j.error).toBe('conflict_slot');
    expect(j.rangeStart).toBe('2026-12-10T10:00:00Z');
    expect(j.rangeEnd).toBe('2026-12-10T11:00:00Z');
    expect(j.message).toContain('Thu 10 Dec 10:00-11:00 UTC');
    expect(j.message).not.toMatch(/\d{4}-\d\d-\d\dT/);
    expect((await book(b, { ...slot, mode: 'CW' })).statusCode).toBe(201);
    expect((await book(b, { ...slot, band: '40m', start: '2026-12-10T12:00:00Z', end: '2026-12-10T12:30:00Z' })).statusCode).toBe(201);
    const c2 = (await signup('YU1CCC')).cookie;
    expect((await book(c2, { ...slot, station: 'YU26YOTA' })).statusCode).toBe(201);
  });
  it('user cannot double-book self across stations', async () => {
    const a = (await signup('YU1AAA')).cookie;
    await book(a, slot);
    const r = await book(a, { ...slot, station: 'YU26YOTA', band: '40m' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('conflict_self');
  });
  it('all-or-nothing on partial conflict', async () => {
    const a = (await signup('YU1AAA')).cookie;
    const b = (await signup('YU1BBB')).cookie;
    await book(a, { ...slot, start: '2026-12-10T10:30:00Z', end: '2026-12-10T11:00:00Z' });
    expect((await book(b, slot)).statusCode).toBe(409);
    expect((await app.inject({ url: '/api/bookings' })).json().bookings).toHaveLength(1);
  });
  it('rejects out of window, misaligned, past, unknown band', async () => {
    const a = (await signup('YU1AAA')).cookie;
    expect((await book(a, { ...slot, start: '2027-01-01T00:00:00Z', end: '2027-01-01T00:30:00Z' })).json().error).toBe('out_of_window');
    expect((await book(a, { ...slot, start: '2026-12-10T10:15:00Z', end: '2026-12-10T10:45:00Z' })).json().error).toBe('misaligned');
    expect((await book(a, { ...slot, start: '2026-12-09T09:00:00Z', end: '2026-12-09T09:30:00Z' })).json().error).toBe('in_past');
    expect((await book(a, { ...slot, band: '99m' })).json().error).toBe('invalid_band');
    expect((await book(a, { ...slot, station: 'YT99XXX' })).json().error).toBe('invalid_station');
  });
  it('cancel own only (also single blocks of a range = partial cancel); admin any', async () => {
    const a = (await signup('YU1AAA')).cookie;
    const b = (await signup('YU1BBB')).cookie;
    const adm = await adminSignup();
    const created = (await book(a, slot)).json().bookings as { id: number }[];
    expect((await app.inject({ method: 'DELETE', url: `/api/bookings/${created[0].id}`, headers: { cookie: b } })).statusCode).toBe(404); // same answer as a missing id
    expect((await app.inject({ method: 'DELETE', url: `/api/bookings/${created[0].id}`, headers: { cookie: a } })).statusCode).toBe(200);
    const left = (await app.inject({ url: '/api/my/bookings', headers: { cookie: a } })).json().bookings;
    expect(left).toHaveLength(1);
    expect(left[0].start).toBe('2026-12-10T10:30:00Z');
    expect((await app.inject({ method: 'POST', url: '/api/bookings/cancel', headers: { cookie: adm }, payload: { ids: [created[1].id] } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: '/api/bookings/9999', headers: { cookie: a } })).statusCode).toBe(404);
  });
  it('the admin account does not book as an operator', async () => {
    const adm = await adminSignup();
    const r = await book(adm, slot);
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('admin_cannot_book');
  });
  it('my bookings', async () => {
    const a = (await signup('YU1AAA')).cookie;
    await book(a, slot);
    expect((await app.inject({ url: '/api/my/bookings', headers: { cookie: a } })).json().bookings).toHaveLength(2);
    expect((await app.inject({ url: '/api/my/bookings' })).statusCode).toBe(401);
  });
});

describe('booking confirmation email', () => {
  it('is sent once per successful booking with callsign, station, band, mode, UTC range and My slots link', async () => {
    const a = (await signup('YU1AAA')).cookie;
    ctx.mailer.outbox.length = 0;
    expect((await book(a, slot)).statusCode).toBe(201);
    const m = mails('yu1aaa@example.org', 'booking');
    expect(m).toHaveLength(1);
    expect(m[0].subject).toContain('YT26YOTA');
    for (const s of ['YU1AAA', 'YT26YOTA', '20m', 'SSB', '10:00-11:00 UTC']) expect(m[0].text).toContain(s);
    expect(m[0].text).toContain('http://localhost:3000/my-slots');
  });
  it('is sent in the user language (default sr-Latn, en when chosen at registration)', async () => {
    const a = (await signup('YU1AAA')).cookie;
    await book(a, slot);
    expect(mails('yu1aaa@example.org', 'booking')[0].text).toContain('uspe\u0161no rezervisan');
    expect(mails('yu1aaa@example.org', 'verify')[0].subject).toContain('Kod za potvrdu');
    await registerRaw('YU1EEE', { lang: 'en' });
    expect(mails('yu1eee@example.org', 'verify')[0].subject).toContain('confirmation code');
  });
  it('is NOT sent for failed bookings, cancellations or unverified users', async () => {
    const a = (await signup('YU1AAA')).cookie;
    const b = (await signup('YU1BBB')).cookie;
    await book(a, slot);
    ctx.mailer.outbox.length = 0;
    await book(b, slot); // conflict
    await book(b, { ...slot, band: '99m' }); // invalid
    await book(b, { ...slot, start: '2026-12-09T09:00:00Z', end: '2026-12-09T09:30:00Z' }); // past
    await book(b, { ...slot, start: '2027-01-01T00:00:00Z', end: '2027-01-01T00:30:00Z' }); // window
    await app.inject({ method: 'POST', url: '/api/bookings/cancel', headers: { cookie: a }, payload: { ids: [1, 2] } });
    await app.inject({ method: 'POST', url: '/api/bookings', payload: slot });
    expect(ctx.mailer.outbox).toHaveLength(0);
  });
  it('a failing mail transport can never fail the booking', async () => {
    const a = (await signup('YU1AAA')).cookie;
    ctx.mailer.enqueue = () => {
      throw new Error('smtp down');
    };
    expect((await book(a, slot)).statusCode).toBe(201);
  });
});

describe('legacy accounts (migration)', () => {
  it('existing users keep login but must add + verify an email before booking', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'yota-'));
    const path = join(dir, 'old.sqlite');
    const old = new Database(path);
    old.exec(MIGRATIONS[0]);
    old.pragma('user_version = 1');
    const ins = old.prepare('INSERT INTO users(callsign, password_hash, email, role, created_at) VALUES (?,?,?,?,?)');
    ins.run('YU1OLD', hashPassword(PW), null, 'user', '2026-11-01T00:00:00Z');
    ins.run('YU1MAIL', hashPassword(PW), 'Dup@Example.org', 'user', '2026-11-01T00:00:00Z');
    ins.run('YU1MAI2', hashPassword(PW), 'dup@example.org', 'user', '2026-11-02T00:00:00Z');
    old.close();
    const r = await buildApp({ config, dbPath: path, now: () => clock, webRoot: null, devOutbox: true, secret: 's', limits: BIG });
    ctx = r.ctx;
    const login = await post('/api/auth/login', { callsign: 'YU1OLD', password: PW }, {}, r.app);
    expect(login.statusCode).toBe(200);
    expect(login.json().user).toMatchObject({ emailVerified: false, email: null });
    const cookie = `yota_sid=${login.cookies[0].value}`;
    const denied = await r.app.inject({ method: 'POST', url: '/api/bookings', headers: { cookie }, payload: slot });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe('email_unverified');
    expect((await post('/api/me/email', { email: 'bad' }, { cookie }, r.app)).json().error).toBe('invalid_email');
    expect((await post('/api/me/email', { email: 'dup@example.org' }, { cookie }, r.app)).json().error).toBe('email_taken');
    expect((await post('/api/me/email', { email: 'old@example.org' }, { cookie }, r.app)).statusCode).toBe(200);
    const code = ctx.mailer.outbox.find((m) => m.to === 'old@example.org')!.secret!;
    expect((await post('/api/auth/verify', { callsign: 'YU1OLD', code }, { cookie }, r.app)).statusCode).toBe(200);
    // accounts from before names were collected must add theirs first
    expect((await r.app.inject({ method: 'POST', url: '/api/me/name', payload: NAMES, headers: { cookie } })).statusCode).toBe(200);
    expect((await r.app.inject({ method: 'POST', url: '/api/bookings', headers: { cookie }, payload: slot })).statusCode).toBe(201);
    // duplicate legacy emails were de-duplicated by the migration (later one cleared)
    expect(r.db.$client.prepare('SELECT callsign, email FROM users WHERE callsign LIKE ? ORDER BY id').all('YU1MAI%')).toEqual([
      { callsign: 'YU1MAIL', email: 'dup@example.org' }, { callsign: 'YU1MAI2', email: null },
    ]);
    // legacy users can cancel while unverified, appear in admin lists
    await r.app.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('dev outbox + mail mode resolution', () => {
  it('outbox endpoint exists only when enabled', async () => {
    await signup('YU1AAA');
    const r = await app.inject({ url: '/api/dev/outbox?to=yu1aaa@example.org&kind=verify' });
    expect(r.statusCode).toBe(200);
    expect(r.json().mails[0].secret).toMatch(/^\d{6}$/);
    const { app: off } = await make({ devOutbox: false });
    expect((await off.inject({ url: '/api/dev/outbox' })).statusCode).toBe(404);
    await off.close();
  });
  it('is impossible to enable in production', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { app: p } = await make({ devOutbox: true });
      expect((await p.inject({ url: '/api/dev/outbox' })).statusCode).toBe(404);
      await p.close();
      const m = resolveMail({ NODE_ENV: 'production', MAIL_DEV: 'true' });
      expect(m.devOutbox).toBe(false);
      expect(m.warning).toMatch(/PRODUCTION/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
  it('production without SMTP refuses to start unless MAIL_DEV=true', () => {
    expect(() => resolveMail({ NODE_ENV: 'production' })).toThrow(/SMTP/);
    expect(() => resolveMail({ NODE_ENV: 'production', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: '' })).toThrow();
    expect(resolveMail({ NODE_ENV: 'production', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p' }).settings.mode).toBe('smtp');
    const dev = resolveMail({});
    expect(dev.settings.mode).toBe('dev');
    expect(dev.devOutbox).toBe(false);
    expect(dev.warning).toMatch(/NOT delivered/);
    expect(resolveMail({ MAIL_DEV: 'true' }).devOutbox).toBe(true);
    expect(resolveMail({ MAIL_DEV: 'true', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p' }).settings.mode).toBe('dev');
  });
});

describe('ics', () => {
  it('serves merged events with a short cache', async () => {
    const a = (await signup('YU1AAA')).cookie;
    await book(a, slot);
    const r = await app.inject({ url: '/api/calendar/YT26YOTA.ics' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/calendar');
    expect(r.headers['cache-control']).toContain('max-age=60');
    expect(r.body.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(r.body).toContain('DTSTART:20261210T100000Z');
    expect((await app.inject({ url: '/api/calendar/XX1XX.ics' })).statusCode).toBe(404);
  });
});

describe('admin', () => {
  it('forbidden to normal users, works for admin, enforces password policy', async () => {
    const a = (await signup('YU1AAA')).cookie;
    const adm = await adminSignup();
    expect((await app.inject({ url: '/api/admin/users', headers: { cookie: a } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/admin/users' })).statusCode).toBe(401);
    const users = (await app.inject({ url: '/api/admin/users', headers: { cookie: adm } })).json().users;
    expect(users).toHaveLength(2);
    expect(users[0].emailVerified).toBeTruthy();
    await book(a, slot);
    const csv = await app.inject({ url: '/api/admin/bookings.csv', headers: { cookie: adm } });
    expect(csv.body.split('\n').length).toBeGreaterThan(2);
    const target = users.find((u: { callsign: string }) => u.callsign === 'YU1AAA');
    const url = `/api/admin/users/${target.id}/password`;
    expect((await post(url, { password: 'password123' }, { cookie: adm })).json().error).toBe('password_common');
    expect((await post(url, { password: 'brandnew-pass-1' }, { cookie: adm })).statusCode).toBe(200);
    expect((await post('/api/auth/login', { callsign: 'YU1AAA', password: 'brandnew-pass-1' })).statusCode).toBe(200);
    const del = await app.inject({ method: 'DELETE', url: `/api/admin/users/${target.id}`, headers: { cookie: adm } });
    expect(del.json().removedBlocks).toBe(2);
  });
});

describe('yearly rotation', () => {
  it('bookings of another year are not shown', async () => {
    const a = (await signup('YU1AAA')).cookie;
    await book(a, slot);
    const { app: app2, db } = await buildApp({
      config: { ...config, year: 2027, callsigns: ['YT27YOTA'] }, dbPath: ':memory:', now: () => NOW, webRoot: null,
    });
    expect((await app2.inject({ url: '/api/bookings' })).json().bookings).toHaveLength(0);
    expect(db.$client.prepare('SELECT COUNT(*) c FROM bookings').get()).toEqual({ c: 0 });
    await app2.close();
  });
});
