/** ADIF log reminders, strikes and bans, driven by an injected clock. Also: every email carries the auto-generated note. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type AppOptions } from '../src/app';
import { validateConfig } from '../src/config';
import { runReminders } from '../src/reminders';
import * as emails from '../src/emails';
import type { Ctx } from '../src/ctx';
import type { DB } from '../src/db';

const config = validateConfig({
  year: 2026, callsigns: ['YT26YOTA', 'YU26YOTA'], allowedPrefixes: ['YT', 'YU'], bands: ['20m', '40m'], modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-31T23:59:59Z',
});
const H = 3600_000;
const START = Date.parse('2026-12-02T00:00:00Z');
const PW = 'correct-horse-9';
const OWNER = 'owner@example.org';
const SITE = 'https://yota.example';
const BIG = { authIpPerMin: 1e5, loginFailIpCallsign: 1e5, loginFailCallsign: 1e5, mailIpPer15m: 1e5, mailPerAddressPerHour: 1e5, apiWriteIpPerMin: 1e5, logUploadsPerHour: 1e5 };

let app: FastifyInstance;
let ctx: Ctx;
let db: DB;
let dir: string;
let clock = START;
const make = async (extra: Partial<AppOptions> = {}) =>
  ({ app, ctx, db } = await buildApp({
    config, dbPath: join(dir, 'db.sqlite'), now: () => clock, adminEmail: OWNER, publicUrl: SITE, webRoot: null, secret: 's', limits: BIG, ...extra,
  }));
beforeEach(async () => {
  clock = START;
  dir = mkdtempSync(join(tmpdir(), 'yota-r-'));
  await make();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;
const mails = (kind: string, to?: string) => ctx.mailer.outbox.filter((m) => m.kind === kind && (!to || m.to === to));
const post = (url: string, payload: unknown, cookie?: string) => app.inject({ method: 'POST', url, payload: payload as object, headers: cookie ? { cookie } : {} });
async function signup(callsign: string, lang = 'en') {
  const admin = callsign === 'admin';
  const r = await post('/api/auth/register', { firstName: 'Petar', lastName: 'Petrović', callsign, email: emailOf(callsign), password: PW, lang });
  const code = mails('verify', admin ? OWNER : emailOf(callsign)).at(-1)!.secret;
  const v = await post('/api/auth/verify', { callsign, code, pendingToken: r.json().pendingToken });
  expect(v.statusCode, v.body).toBe(200);
  return { cookie: `${v.cookies[0].name}=${v.cookies[0].value}`, id: v.json().user.id as number };
}
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
/** one hour on air starting `startH` hours after START */
const book = (cookie: string, startH: number, station = 'YT26YOTA') =>
  post('/api/bookings', { station, band: '20m', mode: 'SSB', start: iso(START + startH * H), end: iso(START + (startH + 1) * H) }, cookie);
const upload = (cookie: string, station = 'YT26YOTA') =>
  app.inject({
    method: 'POST', url: `/api/logs?station=${station}&filename=a.adi`, payload: Buffer.from('<EOH><CALL:4>DL1A <EOR>'),
    headers: { cookie, 'content-type': 'application/octet-stream' },
  });
const tickAt = async (ms: number) => {
  clock = ms;
  await runReminders(ctx);
};
const status = async (cookie: string) => (await app.inject({ url: '/api/my/log-status', headers: { cookie } })).json();
/** run the scheduler through every reminder and the deadline of a session ending at `end` */
async function miss(end: number) {
  for (const h of [24, 36, 47, 48]) await tickAt(end + h * H);
}

describe('reminder timing', () => {
  it('reminds at +24, +36 and +47 h, then strikes at +48 h, never twice even across restarts', async () => {
    const u = await signup('YU1AAA');
    await book(u.cookie, 10);
    const end = START + 11 * H;
    await tickAt(end + 23 * H);
    expect(mails('reminder')).toHaveLength(0);
    await tickAt(end + 24 * H);
    await tickAt(end + 24 * H + 60_000);
    expect(mails('reminder')).toHaveLength(1);
    expect(mails('reminder')[0].text).toContain(`${SITE}/send-log`);
    await tickAt(end + 36 * H);
    await tickAt(end + 47 * H);
    expect(mails('reminder')).toHaveLength(3);
    expect(mails('reminder')[2].subject).toContain('about 1 h left');
    expect(mails('reminder')[2].text).toContain('UTC / ');
    await app.close(); // restart: state comes from the database
    await make();
    await tickAt(end + 47 * H + 60_000);
    expect(mails('reminder')).toHaveLength(0);
    expect((await status(u.cookie)).strikes).toBe(0);
    await tickAt(end + 48 * H);
    expect(mails('strike')).toHaveLength(1);
    await app.close();
    await make();
    await tickAt(end + 49 * H);
    expect(mails('strike')).toHaveLength(0);
    expect((await status(u.cookie))).toMatchObject({ strikes: 1, banned: false, pending: [] });
  });
  it('after downtime sends only the latest due reminder and gives a grace period instead of a strike', async () => {
    const u = await signup('YU1AAA');
    await book(u.cookie, 10);
    const back = START + 11 * H + 80 * H;
    await tickAt(back);
    await tickAt(back + 60_000);
    expect(mails('reminder')).toHaveLength(1);
    expect(mails('reminder')[0].subject).toContain('about 24 h left');
    expect(mails('strike')).toHaveLength(0);
    await tickAt(back + 23 * H);
    expect(mails('strike')).toHaveLength(0);
    await tickAt(back + 24 * H);
    expect(mails('strike')).toHaveLength(1);
  });
  it('never strikes while the final reminder cannot be sent', async () => {
    const u = await signup('YU1AAA');
    await book(u.cookie, 10);
    const end = START + 11 * H;
    const send = ctx.mailer.send.bind(ctx.mailer);
    ctx.mailer.send = async () => false;
    for (const h of [24, 47, 48, 60, 90]) await tickAt(end + h * H);
    expect((await status(u.cookie)).strikes).toBe(0);
    expect((await status(u.cookie)).pending).toHaveLength(1);
    ctx.mailer.send = send;
    await tickAt(end + 91 * H);
    expect(mails('reminder')).toHaveLength(1);
    expect(mails('strike')).toHaveLength(0);
    await tickAt(end + 115 * H);
    expect(mails('strike')).toHaveLength(1);
  });
  it('ignores sessions that ended before the feature was first deployed, and removed bookings', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const old = await post('/api/admin/bookings', { station: 'YT26YOTA', band: '20m', mode: 'SSB', userId: u.id, start: iso(START - 5 * H), end: iso(START - 4 * H) }, adm.cookie);
    expect(old.statusCode, old.body).toBe(201);
    const made = (await book(u.cookie, 20)).json().bookings as { id: number }[];
    await app.inject({ method: 'POST', url: '/api/bookings/cancel', headers: { cookie: u.cookie }, payload: { ids: made.map((b) => b.id) } });
    await miss(START + 21 * H);
    expect(mails('reminder')).toHaveLength(0);
    expect((await status(u.cookie)).strikes).toBe(0);
  });
});

describe('coverage by uploads, strikes and ban', () => {
  it('one upload covers all started sessions on that station only; no reminders afterwards', async () => {
    const u = await signup('YU1AAA');
    await book(u.cookie, 10);
    await book(u.cookie, 14);
    await book(u.cookie, 18, 'YU26YOTA');
    await book(u.cookie, 40); // not started at upload time
    clock = START + 20 * H;
    expect((await upload(u.cookie)).statusCode).toBe(201);
    expect((await status(u.cookie)).pending.map((p: { station: string }) => p.station)).toEqual(['YU26YOTA']);
    await tickAt(START + 66 * H);
    expect(mails('reminder').every((m) => m.text.includes('YU26YOTA') || m.text.includes('16:00'))).toBe(true);
    expect((await status(u.cookie)).pending).toHaveLength(2);
  });
  it('a log the admin deletes after forwarding still counts', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    await book(u.cookie, 10);
    clock = START + 10.5 * H; // session still running
    const id = (await upload(u.cookie)).json().log.id;
    await app.inject({ method: 'DELETE', url: `/api/admin/logs/${id}`, headers: { cookie: adm.cookie } });
    await miss(START + 11 * H);
    expect(mails('reminder')).toHaveLength(0);
    expect((await status(u.cookie)).strikes).toBe(0);
  });
  it('a late log removes no strike; an on-time session resets the row', async () => {
    const u = await signup('YU1AAA');
    for (const h of [10, 80, 150, 230]) {
      clock = START + h * H - H;
      await book(u.cookie, h);
    }
    await miss(START + 11 * H);
    clock = START + 62 * H;
    await upload(u.cookie); // late: before the second session starts
    expect((await status(u.cookie)).strikes).toBe(1);
    await miss(START + 81 * H);
    expect((await status(u.cookie)).strikes).toBe(2);
    clock = START + 152 * H;
    await upload(u.cookie);
    expect((await status(u.cookie)).strikes).toBe(0);
    await miss(START + 231 * H);
    expect(await status(u.cookie)).toMatchObject({ strikes: 1, banned: false });
  });
  it('three in a row ban: future bookings cancelled, mails sent, booking refused everywhere, upload still works, unban', async () => {
    const u = await signup('YU1AAA', 'hu');
    const adm = await signup('admin', 'sr-Latn');
    for (const h of [10, 14, 18, 400]) await book(u.cookie, h);
    await book(u.cookie, 420, 'YU26YOTA');
    const events: { type: string }[] = [];
    const broadcast = ctx.hub.broadcast.bind(ctx.hub);
    ctx.hub.broadcast = (e) => { events.push(e as { type: string }); broadcast(e); };
    for (let t = START + 30 * H; t <= START + 80 * H; t += H / 2) await tickAt(t);
    expect(await status(u.cookie)).toMatchObject({ banned: true, strikes: 3 });
    expect(events.map((e) => e.type)).toContain('booking.deleted');
    expect((await app.inject({ url: '/api/my/bookings', headers: { cookie: u.cookie } })).json().bookings).toHaveLength(6); // only past ones
    expect(mails('ban', emailOf('YU1AAA'))[0].subject).toBe('A fiókodon a foglalás szünetel');
    expect(mails('ban-admin', OWNER)[0].subject).toContain('Pauzirane rezervacije: YU1AAA');
    const refused = await book(u.cookie, 500);
    expect([refused.statusCode, refused.json().error]).toEqual([403, 'banned']);
    const input = { station: 'YT26YOTA', band: '20m', mode: 'SSB', userId: u.id, start: iso(START + 500 * H), end: iso(START + 501 * H) };
    expect((await post('/api/admin/bookings', input, adm.cookie)).json().error).toBe('user_banned');
    expect((await upload(u.cookie)).statusCode).toBe(201);
    const lg = await post('/api/auth/login', { callsign: 'YU1AAA', password: PW });
    const cookieLc = `yota_lc=${lg.cookies.find((c) => c.name === 'yota_lc')!.value}`;
    const vr = await app.inject({ method: 'POST', url: '/api/auth/login/verify', payload: { challenge: lg.json().challenge, code: mails('login', emailOf('YU1AAA')).at(-1)!.secret }, headers: { cookie: cookieLc } });
    expect(vr.json().user.banned).toBe(true);
    const users = (await app.inject({ url: '/api/admin/users', headers: { cookie: adm.cookie } })).json().users;
    expect(users.find((x: { id: number }) => x.id === u.id)).toMatchObject({ banned: true, strikes: 3 });
    expect((await post(`/api/admin/users/${u.id}/unban`, {}, u.cookie)).statusCode).toBe(403);
    expect((await post(`/api/admin/users/${u.id}/unban`, {}, adm.cookie)).json()).toMatchObject({ strikes: 0 });
    await tickAt(clock + H);
    expect(await status(u.cookie)).toMatchObject({ banned: false, strikes: 0 });
    expect((await book(u.cookie, 500)).statusCode).toBe(201);
    expect(mails('ban')).toHaveLength(1);
  });
  it('the admin can remove one strike', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    await book(u.cookie, 10);
    await miss(START + 11 * H);
    expect((await post(`/api/admin/users/${u.id}/remove-strike`, {}, adm.cookie)).json()).toMatchObject({ strikes: 0 });
    await tickAt(clock + H);
    expect((await status(u.cookie)).strikes).toBe(0);
  });
});

describe('email language and the auto-generated note', () => {
  it('uses the language saved at registration and after a switch', async () => {
    const u = await signup('YU1AAA', 'sr-Latn');
    await book(u.cookie, 10);
    expect(mails('booking')[0].text).toContain('u roku od 48 sati');
    await tickAt(START + 35 * H);
    expect(mails('reminder')[0].subject).toBe('Podsetnik: pošalji dnevnik za YT26YOTA');
    await post('/api/me/lang', { lang: 'hu' }, u.cookie);
    await tickAt(START + 47 * H);
    expect(mails('reminder')[1].subject).toBe('Emlékeztető: küldd el a(z) YT26YOTA naplót');
  });
  it('every email type carries the note with PUBLIC_URL, in each language', () => {
    const s = { operator: 'YU1AAA', station: 'YT26YOTA', startMs: START, endMs: START + H };
    const site = `${SITE}/`;
    for (const lang of ['sr-Latn', 'hu', 'en'] as const) {
      const all = {
        verificationEmail: emails.verificationEmail('a@b.rs', 'YU1AAA', '123456', lang, site),
        resetEmail: emails.resetEmail('a@b.rs', 'YU1AAA', `${SITE}/reset-password?token=x`, lang, site),
        bookingEmail: emails.bookingEmail('a@b.rs', { callsign: 'YU1AAA', station: 'YT26YOTA', bands: ['20m'], modes: ['SSB', 'CW'], startMs: START, endMs: START + H, lockHours: 12 }, `${SITE}/my-slots`, lang, site),
        logNotificationEmail: emails.logNotificationEmail('a@b.rs', { ...s, note: '', filename: 'a.adi', qsos: 1, size: 3, content: Buffer.from('abc') }, `${SITE}/admin`, lang, site),
        logReminderEmail: emails.logReminderEmail('a@b.rs', { ...s, stage: 3, deadlineMs: START + 49 * H, hoursLeft: 1 }, `${SITE}/send-log`, lang, site),
        strikeEmail: emails.strikeEmail('a@b.rs', { ...s, strikes: 1 }, `${SITE}/send-log`, lang, site),
        startReminderEmail: emails.startReminderEmail('a@b.rs', { ...s, bands: ['20m'], modes: ['SSB'] }, `${SITE}/my-slots`, lang, site),
        loginCodeEmail: emails.loginCodeEmail('a@b.rs', 'YU1AAA', '123456', 10, `${SITE}/login?forgot=1`, lang, site),
        banEmail: emails.banEmail('a@b.rs', 'YU1AAA', `${SITE}/send-log`, lang, site),
        banAdminEmail: emails.banAdminEmail('a@b.rs', 'YU1AAA', 2, `${SITE}/admin`, lang, site),
      };
      // a new email type added to emails.ts must be added here too
      expect(Object.keys(all).sort()).toEqual(Object.keys(emails).filter((k) => k.endsWith('Email')).sort());
      for (const [name, m] of Object.entries(all)) {
        expect(m.text, `${name} ${lang}`).toContain(`${emails.AUTO_NOTE[lang]} ${SITE}\n`);
        expect(m.html, `${name} ${lang}`).toContain(emails.AUTO_NOTE[lang]);
        expect(m.html, `${name} ${lang}`).toContain(`href="${SITE}"`);
      }
    }
  });
});

describe('session start reminder', () => {
  const kind = 'start-reminder';
  it('one mail per contiguous session about an hour before, with bands, modes, both times; no repeat after restart', async () => {
    const u = await signup('YU1AAA');
    for (const [h, band, mode] of [[10, '20m', 'SSB'], [11, '40m', 'CW']] as const)
      await post('/api/bookings', { station: 'YT26YOTA', band, mode, start: iso(START + h * H), end: iso(START + (h + 1) * H) }, u.cookie);
    await tickAt(START + 8.9 * H);
    expect(mails(kind)).toHaveLength(0);
    await tickAt(START + 9 * H);
    await tickAt(START + 9.1 * H);
    expect(mails(kind)).toHaveLength(1);
    const text = mails(kind)[0].text;
    for (const part of ['YT26YOTA', '20m: SSB; 40m: CW', '10:00', '12:00', '11:00', '13:00', 'Europe/Belgrade', '48 hours', `${SITE}/my-slots`, 'Petar (YU1AAA)', emails.AUTO_NOTE.en])
      expect(text).toContain(part);
    await app.close();
    await make();
    await tickAt(START + 9.5 * H);
    await tickAt(START + 10.5 * H); // inside the session, second hour of it
    expect(mails(kind)).toHaveLength(0);
  });
  it('nothing when booked less than an hour ahead, after the start, or after cancelling; a moved session is announced again', async () => {
    const u = await signup('YU1AAA');
    clock = START + 9.5 * H;
    await book(u.cookie, 10);
    await tickAt(START + 9.6 * H);
    clock = START + 12 * H;
    const cancelled = (await book(u.cookie, 26)).json().bookings as { id: number }[];
    await app.inject({ method: 'POST', url: '/api/bookings/cancel', headers: { cookie: u.cookie }, payload: { ids: cancelled.map((b) => b.id) } });
    await tickAt(START + 25.5 * H);
    clock = START + 20 * H;
    await book(u.cookie, 30);
    await tickAt(START + 31 * H); // server was down until after the start
    expect(mails(kind)).toHaveLength(0);

    const adm = await signup('admin');
    clock = START + 32 * H;
    const made = (await book(u.cookie, 40)).json().bookings as { id: number }[];
    await tickAt(START + 39 * H);
    expect(mails(kind)).toHaveLength(1);
    const moved = await app.inject({
      method: 'PUT', url: '/api/admin/bookings', headers: { cookie: adm.cookie },
      payload: { ids: made.map((b) => b.id), station: 'YT26YOTA', band: '20m', mode: 'SSB', userId: u.id, start: iso(START + 50 * H), end: iso(START + 51 * H) },
    });
    expect(moved.statusCode, moved.body).toBeLessThan(300);
    await tickAt(START + 39.5 * H);
    expect(mails(kind)).toHaveLength(1);
    await tickAt(START + 49 * H);
    expect(mails(kind)).toHaveLength(2);
    expect(mails(kind)[1].text).toContain('02:00'); // 50 h after START
  });
  it('is retried after a failed send, but never after the start', async () => {
    const u = await signup('YU1AAA', 'sr-Latn');
    await book(u.cookie, 10);
    const send = ctx.mailer.send.bind(ctx.mailer);
    ctx.mailer.send = async () => false;
    await tickAt(START + 9 * H);
    ctx.mailer.send = send;
    await tickAt(START + 9.2 * H);
    expect(mails(kind).map((m) => m.subject)).toEqual(['Za sat vremena si u etru: YT26YOTA']);
  });
});

describe('operator names', () => {
  const base = { callsign: 'YU1BBB', email: 'yu1bbb@example.org', password: PW, lang: 'en' };
  it('are required, trimmed and validated', async () => {
    for (const [firstName, error] of [
      [undefined, 'name_required'], ['   ', 'name_required'], ['a'.repeat(51), 'invalid_name'], ['Ana\r\nBcc: x', 'invalid_name'],
      ['http://spam.example', 'invalid_name'], ['www.spam.rs', 'invalid_name'], ['<b>', 'invalid_name'], ['A1', 'invalid_name'], ['--', 'invalid_name'],
    ] as const) {
      const r = await post('/api/auth/register', { ...base, firstName, lastName: 'Ilić' });
      expect([r.statusCode, r.json().error], String(firstName)).toEqual([400, error]);
    }
    const ok = await post('/api/auth/register', { ...base, firstName: "  Đurđa-Čeda ", lastName: "O'Šőző Nagy űž" });
    expect(ok.statusCode, ok.body).toBeLessThan(300);
    expect(db.$client.prepare("SELECT first_name f, last_name l FROM users WHERE callsign='YU1BBB'").get()).toEqual({ f: 'Đurđa-Čeda', l: "O'Šőző Nagy űž" });
    expect(mails('verify').at(-1)!.text).toContain('Hi Đurđa-Čeda (YU1BBB),');
  });
  it('an account without a name must add it before booking', async () => {
    const u = await signup('YU1AAA');
    db.$client.prepare("UPDATE users SET first_name='', last_name='' WHERE id=?").run(u.id);
    expect((await book(u.cookie, 10)).json().error).toBe('name_required');
    expect((await post('/api/me/name', { firstName: 'Ana', lastName: '' }, u.cookie)).json().error).toBe('name_required');
    expect((await post('/api/me/name', { firstName: 'Ana', lastName: 'Ilić' }, u.cookie)).statusCode).toBe(200);
    expect((await book(u.cookie, 10)).statusCode).toBe(201);
  });
  it('are seen only by the owner and the admin', async () => {
    const u = await signup('YU1AAA');
    const other = await signup('YU1CCC');
    await post('/api/me/name', { firstName: 'Zvezdana', lastName: 'Tajnović' }, u.cookie);
    const adm = await signup('admin');
    const events: unknown[] = [];
    const broadcast = ctx.hub.broadcast.bind(ctx.hub);
    ctx.hub.broadcast = (e) => { events.push(e); broadcast(e); };
    await book(u.cookie, 10);
    await upload(u.cookie);
    const secret = /Zvezdana|Tajnovi/;
    const get = async (url: string, cookie?: string) => (await app.inject({ url, headers: cookie ? { cookie } : {} })).body;
    const open = ['/api/config', '/api/bookings', '/api/gallery', '/api/calendar/YT26YOTA.ics', '/api/me'];
    for (const url of open) {
      expect(await get(url), url).not.toMatch(secret);
      expect(await get(url, other.cookie), url).not.toMatch(secret);
    }
    expect(events.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toMatch(secret);
    for (const url of ['/api/admin/users', '/api/admin/logs', '/api/admin/bookings.csv']) {
      expect(await get(url, other.cookie), url).not.toMatch(secret);
      expect(await get(url, adm.cookie), url).toMatch(secret);
    }
    expect(await get('/api/me', u.cookie)).toMatch(secret);
  });
});

describe('cancellation lock', () => {
  const cancel = (cookie: string, ids: number[]) => post('/api/bookings/cancel', { ids }, cookie);
  const ids = (r: { json: () => { bookings: { id: number }[] } }) => r.json().bookings.map((b) => b.id);
  const left = () => (db.$client.prepare('SELECT COUNT(*) AS n FROM bookings').get() as { n: number }).n;

  it('allows exactly 12 h before a block and refuses a moment later, on both cancel paths', async () => {
    const u = await signup('YU1AAA');
    const [a, b] = ids(await book(u.cookie, 40));
    clock = START + 28 * H; // exactly 12 h before the first block
    expect((await cancel(u.cookie, [a])).statusCode).toBe(200);
    clock = START + 28.5 * H + 1; // 1 ms inside the lock of the second block
    const r = await cancel(u.cookie, [b]);
    expect([r.statusCode, r.json().error, r.json().lockedIds]).toEqual([409, 'cancel_locked', [b]]);
    const d = await app.inject({ method: 'DELETE', url: `/api/bookings/${b}`, headers: { cookie: u.cookie } });
    expect([d.statusCode, d.json().error]).toEqual([409, 'cancel_locked']);
    expect(left()).toBe(1);
    clock -= 1;
    expect((await app.inject({ method: 'DELETE', url: `/api/bookings/${b}`, headers: { cookie: u.cookie } })).statusCode).toBe(200);
  });
  it('is atomic, covers running and finished blocks, and never limits the admin', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const made = ids(await book(u.cookie, 40));
    clock = START + 28.25 * H; // first block locked, second not
    expect((await cancel(u.cookie, made)).json().error).toBe('cancel_locked');
    expect(left()).toBe(2);
    for (const at of [40.25, 50]) {
      clock = START + at * H; // running, then ended
      expect((await cancel(u.cookie, [made[0]])).json().error).toBe('cancel_locked');
    }
    expect((await cancel(adm.cookie, made)).statusCode).toBe(200);
    expect(left()).toBe(0);
  });
  it('allows booking inside the lock, says so in the confirmation, and the hours are configurable', async () => {
    const u = await signup('YU1AAA');
    clock = START + 39 * H;
    const made = await book(u.cookie, 40);
    expect(made.statusCode).toBe(201);
    expect((await cancel(u.cookie, ids(made))).json().error).toBe('cancel_locked');
    expect(mails('booking')[0].text).toContain('starts in less than 12 hours, so you cannot cancel or shorten it yourself');
    expect(mails('booking')[0].text).not.toContain('You can cancel or shorten');
    await app.close();
    await make({ config: { ...config, cancelLockHours: 0.5 } });
    expect((await cancel(u.cookie, ids(made))).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/config' })).json().cancelLockHours).toBe(0.5);
    expect(() => validateConfig({ ...config, cancelLockHours: -1 })).toThrow();
    expect(validateConfig({ ...config, cancelLockHours: undefined }).cancelLockHours).toBe(12);
  });
});
