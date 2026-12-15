/** Admin account, admin booking tools, notes, gallery, radio logs and the related hardening. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildApp, type AppOptions } from '../src/app';
import { validateConfig } from '../src/config';
import { MIGRATIONS } from '../src/db';
import { resolveAdminEmail, resolvePublicUrl } from '../src/env';
import { inspectLog, safeFilename } from '../src/routes/logs';
import type { Ctx } from '../src/ctx';

const config = validateConfig({
  year: 2026, callsigns: ['YT26YOTA', 'YU26YOTA'], allowedPrefixes: ['YT', 'YU'], bands: ['20m', '40m'], modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-31T23:59:59Z',
});
const NOW = Date.parse('2026-12-09T12:10:00Z');
const PW = 'correct-horse-9';
const OWNER = 'owner@example.org';
const BIG = { authIpPerMin: 1e5, loginFailIpCallsign: 1e5, loginFailCallsign: 1e5, mailIpPer15m: 1e5, mailPerAddressPerHour: 1e5, apiWriteIpPerMin: 1e5 };

let app: FastifyInstance;
let ctx: Ctx;
let dir: string;
const make = (extra: Partial<AppOptions> = {}) =>
  buildApp({ config, dbPath: ':memory:', now: () => NOW, adminEmail: OWNER, webRoot: null, secret: 's', limits: BIG, galleryDir: join(dir, 'gallery'), logDir: join(dir, 'logs'), ...extra });
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'yota-t-'));
  ({ app, ctx } = await make());
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;
const post = (url: string, payload: unknown, cookie?: string) => app.inject({ method: 'POST', url, payload: payload as object, headers: cookie ? { cookie } : {} });
const get = (url: string, cookie?: string) => app.inject({ url, headers: cookie ? { cookie } : {} });
const mail = (to: string, kind: string) => ctx.mailer.outbox.filter((m) => m.to === to && m.kind === kind);
const cookieOf = (r: { cookies: { name: string; value: string }[] }) => `${r.cookies[0].name}=${r.cookies[0].value}`;
async function signup(callsign: string, extra: object = {}) {
  const admin = callsign === 'admin';
  const r = await post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign, email: admin ? undefined : emailOf(callsign), password: PW, ...extra });
  expect(r.statusCode, r.body).toBe(201);
  const to = admin ? OWNER : emailOf(callsign);
  const v = await post('/api/auth/verify', { callsign, code: mail(to, 'verify').at(-1)!.secret, pendingToken: r.json().pendingToken });
  expect(v.statusCode, v.body).toBe(200);
  return { cookie: cookieOf(v), user: v.json().user as { id: number; role: string } };
}

describe('reserved admin account', () => {
  it('sends the code only to ADMIN_EMAIL, never reveals it, and only the registering browser can use it', async () => {
    const r = await post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign: 'ADMIN', email: 'attacker@example.org', password: PW });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ callsign: 'admin', email: '' });
    expect(r.body).not.toContain(OWNER);
    expect(ctx.mailer.outbox.map((m) => m.to)).toEqual([OWNER]);
    const code = mail(OWNER, 'verify')[0].secret;
    expect((await post('/api/auth/verify', { callsign: 'admin', code })).statusCode).toBe(400);
    const v = await post('/api/auth/verify', { callsign: 'admin', code, pendingToken: r.json().pendingToken });
    expect(v.statusCode).toBe(200);
    expect(v.json().user).toMatchObject({ role: 'admin', email: null });
    expect(v.body).not.toContain(OWNER);
    expect((await post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign: 'Admin', password: 'someone-else-pass-1' })).json().error).toBe('callsign_taken');
  });
  it('a hijacking re-registration cannot be activated by the owner', async () => {
    const owner = await post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign: 'admin', password: PW });
    await post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign: 'admin', password: 'attacker-password-77' });
    const code = mail(OWNER, 'verify').at(-1)!.secret;
    expect((await post('/api/auth/verify', { callsign: 'admin', code, pendingToken: owner.json().pendingToken })).statusCode).toBe(400);
    expect(ctx.db.$client.prepare('SELECT COUNT(*) c FROM users').get()).toEqual({ c: 1 });
    expect(ctx.db.$client.prepare('SELECT email_verified v FROM users').get()).toEqual({ v: 0 });
  });
  it('is refused without ADMIN_EMAIL; ordinary users are never admin', async () => {
    const other = await make({ adminEmail: null });
    const r = await other.app.inject({ method: 'POST', url: '/api/auth/register', payload: { firstName: 'Petar', lastName: 'Petrović', callsign: 'admin', password: PW } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('admin_disabled');
    await other.app.close();
    expect((await signup('YT1GS')).user.role).toBe('user');
  });
  it('forgot password for admin mails ADMIN_EMAIL', async () => {
    await signup('admin');
    await post('/api/auth/forgot', { identifier: 'admin' });
    expect(mail(OWNER, 'reset')).toHaveLength(1);
  });
  it('migration demotes every other admin', async () => {
    const path = join(dir, 'v2.sqlite');
    const old = new Database(path);
    old.exec(MIGRATIONS[0]);
    old.exec(MIGRATIONS[1]);
    old.pragma('user_version = 2');
    old.prepare("INSERT INTO users(callsign, password_hash, role, created_at) VALUES ('YU1OLD','x','admin','2026-11-01')").run();
    old.close();
    const r = await make({ dbPath: path });
    expect(r.db.$client.prepare('SELECT role FROM users').get()).toEqual({ role: 'user' });
    await r.app.close();
  });
});

describe('admin bookings and notes', () => {
  const choice = { station: 'YT26YOTA', band: '20m', mode: 'SSB', start: '2026-12-02T10:00:00Z', end: '2026-12-02T11:00:00Z' };
  it('only the admin may use the admin endpoints', async () => {
    const u = await signup('YU1AAA');
    for (const [method, url] of [['POST', '/api/admin/bookings'], ['PUT', '/api/admin/bookings'], ['POST', '/api/admin/bookings/note'], ['GET', '/api/admin/logs'], ['GET', '/api/admin/logs/1/file'], ['PATCH', '/api/admin/logs/1'], ['DELETE', '/api/admin/logs/1'], ['POST', '/api/admin/gallery'], ['DELETE', '/api/admin/gallery/1'], ['PATCH', '/api/admin/gallery/1']] as const) {
      expect((await app.inject({ method, url, headers: { cookie: u.cookie } })).statusCode, `${method} ${url}`).toBe(403);
      expect((await app.inject({ method, url })).statusCode, `${method} ${url}`).toBe(401);
    }
  });
  it('creates (also in the past), edits atomically, reports clashes, and keeps notes in list, CSV and ICS', async () => {
    const adm = (await signup('admin')).cookie;
    const a = await signup('YU1AAA');
    const b = await signup('YU1BBB');
    const made = await post('/api/admin/bookings', { ...choice, userId: a.user.id, note: 'Hello; "club", <b>x</b>' }, adm);
    expect(made.statusCode, made.body).toBe(201);
    const ids = made.json().bookings.map((x: { id: number }) => x.id);
    expect(ids).toHaveLength(2);
    const other = await post('/api/admin/bookings', { ...choice, start: '2026-12-02T12:00:00Z', end: '2026-12-02T13:00:00Z', userId: b.user.id }, adm);
    expect(other.statusCode).toBe(201);

    const clash = await app.inject({ method: 'PUT', url: '/api/admin/bookings', headers: { cookie: adm }, payload: { ...choice, ids, userId: a.user.id, start: '2026-12-02T12:30:00Z', end: '2026-12-02T13:30:00Z' } });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().conflicts[0]).toMatchObject({ callsign: 'YU1BBB' });
    expect((await get('/api/bookings', adm)).json().bookings).toHaveLength(4); // nothing was lost

    const ics = (await get('/api/calendar/YT26YOTA.ics')).body;
    expect(ics).toContain('DESCRIPTION:');
    expect(ics.replace(/\r\n /g, '')).toContain('Hello\\; "club"\\, <b>x</b>');
    expect((await get('/api/admin/bookings.csv', adm)).body).toContain('"Hello; ""club"", <b>x</b>"');

    const noted = await post('/api/admin/bookings/note', { ids, note: 'x'.repeat(201) }, adm);
    expect(noted.json().error).toBe('invalid_note');
    expect((await post('/api/admin/bookings/note', { ids, note: 'new note' }, adm)).statusCode).toBe(200);
    expect((await get('/api/bookings')).json().bookings.filter((x: { note: string }) => x.note === 'new note')).toHaveLength(2);
  });
});

const upload = (url: string, data: Buffer, cookie?: string) =>
  app.inject({ method: 'POST', url, payload: data, headers: { 'content-type': 'application/octet-stream', ...(cookie ? { cookie } : {}) } });

describe('gallery', () => {
  it('accepts real images only, strips EXIF, serves them with nosniff and deletes the files', async () => {
    const adm = (await signup('admin')).cookie;
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c00' } }).jpeg().withExif({ IFD0: { Copyright: 'secret-gps-stand-in' } }).toBuffer();
    expect(jpeg.includes('secret-gps-stand-in')).toBe(true);
    for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('<html></html>'), Buffer.from('GIF89a-not-allowed-here')])
      expect((await upload('/api/admin/gallery', bad, adm)).json().error).toBe('unsupported_image');
    expect((await upload('/api/admin/gallery', Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), adm)).json().error).toBe('invalid_image');
    expect((await upload('/api/admin/gallery', Buffer.alloc(8 * 1024 * 1024 + 1), adm)).statusCode).toBe(413);
    const ok = await upload('/api/admin/gallery', jpeg, adm);
    expect(ok.statusCode, ok.body).toBe(201);
    const img = ok.json().image;
    const file = await get(img.url);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.rawPayload.includes('secret-gps-stand-in')).toBe(false);
    expect((await get('/api/gallery')).json().images).toHaveLength(1);
    expect((await get('/api/gallery/files/..%2f..%2fpackage.json')).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/gallery/${img.id}`, headers: { cookie: adm } })).statusCode).toBe(200);
    expect(readdirSync(join(dir, 'gallery'))).toEqual([]);
  });
});

const ADIF = Buffer.from('log\n<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>DL1AB <EOR>\n<CALL:5>S51AB <eor>\n');
const logUrl = (name = 'my log.adi', station = 'YT26YOTA', note = '') => `/api/logs?${new URLSearchParams({ station, filename: name, note })}`;

describe('radio logs', () => {
  it('validates content and names', () => {
    expect(inspectLog(ADIF)).toEqual({ qsos: 2 });
    expect(inspectLog(Buffer.from('START-OF-LOG: 3.0\nQSO: 14000 PH\nQSO: 7000 CW\nEND-OF-LOG:\n'))).toEqual({ qsos: 2 });
    for (const bad of [Buffer.alloc(0), Buffer.from('just text'), Buffer.from('<html><eor></html>'), Buffer.concat([ADIF, Buffer.from([0])]), Buffer.from([0x4d, 0x5a, 0x90, 0])])
      expect(inspectLog(bad)).toBeNull();
    expect(safeFilename('../../etc/pa ss"wd.ADI')).toBe('pa_ss_wd.adi');
    expect(safeFilename('x.exe')).toBeNull();
  });
  it('lets operators see only their own logs, the admin all of them, and mails the owner with the file', async () => {
    const adm = (await signup('admin')).cookie;
    const a = await signup('YU1AAA');
    const b = await signup('YU1BBB');
    expect((await upload(logUrl(), ADIF)).statusCode).toBe(401);
    const r = await upload(logUrl('my log.adi', 'YT26YOTA', '<script>x</script>'), ADIF, a.cookie);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().log).toMatchObject({ callsign: 'YU1AAA', filename: 'my_log.adi', qsos: 2, forwarded: false });
    expect(r.body).not.toContain(OWNER);
    const m = mail(OWNER, 'log')[0];
    expect(m.attachments![0].filename).toBe('YU1AAA_YT26YOTA_my_log.adi');
    expect(m.attachments![0].content.equals(ADIF)).toBe(true);
    expect(m.html).not.toContain('<script>');

    expect((await upload(logUrl('x.adi', 'XX1XX'), ADIF, a.cookie)).json().error).toBe('invalid_station');
    expect((await upload(logUrl('x.exe'), ADIF, a.cookie)).json().error).toBe('unsupported_log');
    expect((await upload(logUrl(), Buffer.from([1, 2, 3]), a.cookie)).json().error).toBe('invalid_log');
    expect((await upload(logUrl(), Buffer.alloc(5 * 1024 * 1024 + 1, 'a'), a.cookie)).statusCode).toBe(413);
    expect((await upload(logUrl(), ADIF, adm)).statusCode).toBe(403);

    expect((await get('/api/my/logs', b.cookie)).json().logs).toEqual([]);
    expect((await get('/api/my/logs', a.cookie)).json().logs).toHaveLength(1);
    const id = r.json().log.id;
    expect((await get(`/api/admin/logs/${id}/file`, a.cookie)).statusCode).toBe(403);
    const dl = await get(`/api/admin/logs/${id}/file`, adm);
    expect(dl.headers['content-disposition']).toBe('attachment; filename="YU1AAA_YT26YOTA_my_log.adi"');
    expect(dl.rawPayload.equals(ADIF)).toBe(true);
    const fwd = await app.inject({ method: 'PATCH', url: `/api/admin/logs/${id}`, headers: { cookie: adm }, payload: { forwarded: true } });
    expect(fwd.json().log.forwarded).toBe(true);
    // deleting the user removes the stored file too
    expect(readdirSync(join(dir, 'logs'))).toHaveLength(1);
    await app.inject({ method: 'DELETE', url: `/api/admin/users/${a.user.id}`, headers: { cookie: adm } });
    expect(readdirSync(join(dir, 'logs'))).toEqual([]);
    expect(existsSync(join(dir, 'logs'))).toBe(true);
  });
  it('limits uploads per user and survives a failing mailer', async () => {
    await app.close();
    ({ app, ctx } = await make({ limits: { ...BIG, logUploadsPerHour: 2 } }));
    const a = await signup('YU1AAA');
    ctx.mailer.enqueue = () => { throw new Error('smtp down'); };
    expect((await upload(logUrl(), ADIF, a.cookie)).statusCode).toBe(201);
    expect((await upload(logUrl(), ADIF, a.cookie)).statusCode).toBe(201);
    expect((await upload(logUrl(), ADIF, a.cookie)).statusCode).toBe(429);
  });
});

describe('hardening', () => {
  it('takes only the right-most X-Forwarded-For entry behind the proxy', async () => {
    await app.close();
    ({ app, ctx } = await make({ trustProxy: true, limits: { ...BIG, authIpPerMin: 2 } }));
    const codes: number[] = [];
    for (let i = 0; i < 4; i++)
      codes.push((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1ABC', password: 'wrong-pass-1' }, headers: { 'x-forwarded-for': `9.9.9.${i}, 10.0.0.1` } })).statusCode);
    expect(codes).toEqual([401, 401, 429, 429]);
  });
  it('rate limits current-password guesses', async () => {
    await app.close();
    ({ app, ctx } = await make({ limits: { ...BIG, pwChangeFail: 2 } }));
    const a = await signup('YU1AAA');
    const attempt = (current: string) => post('/api/me/password', { current, next: 'brand-new-pass-1' }, a.cookie);
    expect((await attempt('nope-nope-1')).statusCode).toBe(403);
    expect((await attempt('nope-nope-2')).statusCode).toBe(403);
    expect((await attempt(PW)).statusCode).toBe(429);
  });
  it('concurrent registrations leave one pending row per callsign', async () => {
    await Promise.all([1, 2, 3, 4].map((i) => post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign: 'YU1RAC', email: `r${i}@example.org`, password: PW })));
    expect(ctx.db.$client.prepare('SELECT COUNT(*) c FROM users').get()).toEqual({ c: 1 });
  });
  it('accepts Hungarian as a language and mails in it', async () => {
    const a = await signup('YU1HUN', { lang: 'hu' });
    expect(mail(emailOf('YU1HUN'), 'verify')[0].subject).toContain('megerősítő');
    expect((await post('/api/me/lang', { lang: 'hu' }, a.cookie)).statusCode).toBe(200);
    expect((await post('/api/me/lang', { lang: 'de' }, a.cookie)).json().error).toBe('invalid_lang');
    await post('/api/bookings', { station: 'YT26YOTA', band: '20m', mode: 'SSB', start: '2026-12-10T10:00:00Z', end: '2026-12-10T10:30:00Z' }, a.cookie);
    expect(mail(emailOf('YU1HUN'), 'booking')[0].subject).toContain('visszaigazolása');
  });
  it('env: PUBLIC_URL follows PORT and warns on localhost in production; ADMIN_EMAIL is validated', () => {
    expect(resolvePublicUrl({ PORT: '4123' })).toMatchObject({ url: 'http://localhost:4123' });
    expect(resolvePublicUrl({ NODE_ENV: 'production' }).warning).toBeTruthy();
    expect(resolvePublicUrl({ NODE_ENV: 'production', PUBLIC_URL: 'https://x.example' }).warning).toBeFalsy();
    expect(resolveAdminEmail(undefined)).toBeNull();
    expect(resolveAdminEmail(OWNER)).toBe(OWNER);
    expect(() => resolveAdminEmail('nope')).toThrow(/ADMIN_EMAIL/);
  });
});
