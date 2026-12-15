/** Iteration 4: several modes per booking, e-mailed login code, fair session sync, QA round 3 fixes, MAIL_FROM. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type AppOptions } from '../src/app';
import { validateConfig } from '../src/config';
import { runReminders } from '../src/reminders';
import { resolveFrom } from '../src/mail';
import type { Ctx } from '../src/ctx';
import type { DB } from '../src/db';

const config = validateConfig({
  year: 2026, callsigns: ['YT26YOTA', 'YU26YOTA'], allowedPrefixes: ['YT', 'YU'], bands: ['20m', '40m'],
  modes: ['SSB', 'CW', 'FT8', 'FT4', 'RTTY', 'FM', 'DMR'],
  startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-31T23:59:59Z',
});
const H = 3600_000;
const START = Date.parse('2026-12-02T00:00:00Z');
const PW = 'correct-horse-9';
const OWNER = 'owner@example.org';
const SITE = 'https://yota.example';
const BIG = {
  authIpPerMin: 1e5, loginFailIpCallsign: 1e5, loginFailCallsign: 1e5, mailIpPer15m: 1e5, mailPerAddressPerHour: 1e5, apiWriteIpPerMin: 1e5, logUploadsPerHour: 1e5,
  loginMailPerAccountPerHour: 1e5, loginMailIpPer15m: 1e5, loginMailPerAddressPerHour: 1e5, loginMailPerDay: 1e5,
};

let app: FastifyInstance;
let ctx: Ctx;
let db: DB;
let dir: string;
let clock = START;
let dbCount = 0;
const make = async (extra: Partial<AppOptions> = {}) =>
  ({ app, ctx, db } = await buildApp({
    config, dbPath: join(dir, `db${dbCount++}.sqlite`), now: () => clock, adminEmail: OWNER, publicUrl: SITE, webRoot: null, secret: 's', limits: BIG,
    galleryDir: join(dir, 'g'), logDir: join(dir, 'l'), ...extra,
  }));
beforeEach(async () => {
  clock = START;
  dir = mkdtempSync(join(tmpdir(), 'yota-i4-'));
  await make();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

const emailOf = (cs: string) => (cs === 'admin' ? OWNER : `${cs.toLowerCase()}@example.org`);
const mails = (kind: string, to?: string) => ctx.mailer.outbox.filter((m) => m.kind === kind && (!to || m.to === to));
const post = (url: string, payload: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: { ...(cookie ? { cookie } : {}), ...headers } });
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
const sid = (r: { cookies: { name: string; value: string }[] }) => {
  const c = r.cookies.find((x) => x.name === 'yota_sid');
  return c ? `yota_sid=${c.value}` : null;
};

async function signup(callsign: string, lang = 'en') {
  const r = await post('/api/auth/register', { callsign, email: emailOf(callsign), password: PW, lang, firstName: 'Petar', lastName: 'Petrović' });
  const code = mails('verify', emailOf(callsign)).at(-1)!.secret;
  const v = await post('/api/auth/verify', { callsign, code, pendingToken: r.json().pendingToken });
  expect(v.statusCode, v.body).toBe(200);
  return { cookie: sid(v)!, id: v.json().user.id as number };
}
const book = (cookie: string, startH: number, modes: string[] | string, o: { station?: string; band?: string; hours?: number } = {}) =>
  post('/api/bookings', {
    station: o.station ?? 'YT26YOTA', band: o.band ?? '20m', ...(Array.isArray(modes) ? { modes } : { mode: modes }),
    start: iso(START + startH * H), end: iso(START + (startH + (o.hours ?? 1)) * H),
  }, cookie);
const rowCount = () => (db.$client.prepare('SELECT COUNT(*) AS n FROM bookings').get() as { n: number }).n;
const tickAt = async (ms: number) => {
  clock = ms;
  await runReminders(ctx);
};

describe('several modes per booking', () => {
  it('books blocks x modes, accepts a single mode, de-duplicates and keeps config order', async () => {
    const u = await signup('YU1AAA');
    const r = await book(u.cookie, 40, ['CW', 'SSB', 'CW'], { hours: 1 });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().bookings.map((b: { mode: string; start: string }) => `${b.start.slice(11, 16)} ${b.mode}`)).toEqual(['16:00 SSB', '16:00 CW', '16:30 SSB', '16:30 CW']);
    expect((await book(u.cookie, 50, 'FT8')).json().bookings).toHaveLength(2);
    expect(rowCount()).toBe(6);
    expect(mails('booking')[0].subject).toContain('20m SSB+CW');
    expect(mails('booking')[0].text).toContain('Europe/Belgrade');
    const adm = await signup('admin');
    const users = (await app.inject({ url: '/api/admin/users', headers: { cookie: adm.cookie } })).json().users;
    expect(users.find((x: { callsign: string }) => x.callsign === 'YU1AAA').blocks).toBe(4); // distinct slots, not rows
  });
  it('validates: at least one, only configured', async () => {
    const u = await signup('YU1AAA');
    for (const [modes, code] of [[[], 'invalid_mode'], [['XXX'], 'invalid_mode'], [['SSB', 5], 'invalid_mode']] as const) {
      const r = await book(u.cookie, 40, modes as unknown as string[]);
      expect([r.statusCode, r.json().error], JSON.stringify(modes)).toEqual([400, code]);
    }
    expect((await post('/api/bookings', { station: 'YT26YOTA', band: '20m', modes: 'SSB', start: iso(START + 40 * H), end: iso(START + 41 * H) }, u.cookie)).json().error).toBe('invalid_mode');
    expect((await post('/api/bookings', { station: 'YT26YOTA', band: '20m', start: iso(START + 40 * H), end: iso(START + 41 * H) }, u.cookie)).json().error).toBe('invalid_mode');
    expect(rowCount()).toBe(0);
  });
  it('is all-or-nothing and names every clashing mode', async () => {
    const a = await signup('YU1AAA');
    const b = await signup('YU1BBB');
    expect((await book(b.cookie, 40.5, ['CW', 'FT8'], { hours: 0.5 })).statusCode).toBe(201); // the second block of the range
    const before = rowCount();
    const r = await book(a.cookie, 40, ['SSB', 'CW', 'FT8'], { hours: 1 });
    expect([r.statusCode, r.json().error]).toEqual([409, 'conflict_slot']);
    expect(r.json().conflicts[0]).toMatchObject({ callsign: 'YU1BBB', modes: ['CW', 'FT8'] });
    expect(r.json().message).toMatch(/is already booked by YU1BBB \(bands: 20m; modes: CW, FT8\)/);
    expect(rowCount()).toBe(before); // not even the free first block or the free SSB row
  });
  it('the same operator: any bands and modes on the same station, never the other station at once', async () => {
    const u = await signup('YU1AAA');
    expect((await book(u.cookie, 40, 'SSB')).statusCode).toBe(201);
    expect((await book(u.cookie, 40, ['CW', 'FT8'])).statusCode).toBe(201);
    expect((await book(u.cookie, 40, ['CW'])).json().error).toBe('conflict_slot');
    expect((await book(u.cookie, 40, 'RTTY', { band: '40m' })).statusCode).toBe(201); // another band on the same station: fine now
    expect((await book(u.cookie, 40, 'RTTY', { station: 'YU26YOTA' })).json().error).toBe('conflict_self');
    const own = (await post('/api/bookings', { station: 'YU26YOTA', band: '40m', mode: 'DMR', start: iso(START + 40 * H), end: iso(START + 41 * H) }, u.cookie)).json();
    expect(own.conflicts[0].modes.sort()).toEqual(['CW', 'FT8', 'RTTY', 'SSB']);
    expect(own.conflicts[0].bands.sort()).toEqual(['20m', '40m']);
    expect((await book(u.cookie, 60, 'SSB', { station: 'YU26YOTA' })).statusCode).toBe(201); // another time is fine
  });
  it('cancel frees every mode of a slot; admin create/edit/note/CSV/ICS handle modes', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const made = (await book(u.cookie, 40, ['SSB', 'CW'], { hours: 1 })).json().bookings as { id: number; start: string }[];
    const firstSlot = made.filter((b) => b.start === iso(START + 40 * H)).map((b) => b.id);
    expect(firstSlot).toHaveLength(2);
    expect((await post('/api/bookings/cancel', { ids: firstSlot }, u.cookie)).statusCode).toBe(200);
    expect(rowCount()).toBe(2);
    const created = await post('/api/admin/bookings', { userId: u.id, station: 'YU26YOTA', band: '40m', modes: ['FT8', 'FT4'], start: iso(START + 5 * H), end: iso(START + 6 * H) }, adm.cookie);
    expect(created.statusCode, created.body).toBe(201);
    const ids = created.json().bookings.map((b: { id: number }) => b.id);
    expect(ids).toHaveLength(4);
    const edited = await app.inject({ method: 'PUT', url: '/api/admin/bookings', headers: { cookie: adm.cookie }, payload: { ids, userId: u.id, station: 'YU26YOTA', band: '40m', modes: ['FT4', 'RTTY', 'FM'], start: iso(START + 5 * H), end: iso(START + 6 * H) } });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json().removedIds).toHaveLength(4);
    expect(edited.json().bookings).toHaveLength(6);
    const noteIds = edited.json().bookings.map((b: { id: number }) => b.id);
    const noted = await post('/api/admin/bookings/note', { ids: noteIds, note: 'special event' }, adm.cookie);
    expect(noted.json().bookings.every((b: { note: string }) => b.note === 'special event')).toBe(true);
    const csv = (await app.inject({ url: '/api/admin/bookings.csv', headers: { cookie: adm.cookie } })).body;
    expect(csv.split('\n')[0]).toBe('id,event_year,station,operator,band,modes,slot_start_utc,created_at,note,first_name,last_name');
    expect(csv).toContain('YU26YOTA,YU1AAA,40m,FT4+RTTY+FM,2026-12-02T05:00:00Z');
    expect(csv.trim().split('\n')).toHaveLength(1 + 2 + 1); // two slots here + one remaining slot of the first booking
    const ics = (await app.inject({ url: '/api/calendar/YU26YOTA.ics' })).body;
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('SUMMARY:YU26YOTA: YU1AAA 40m FT4+RTTY+FM');
  });
  it('a session counts each slot once however many modes it holds; reminders list every mode', async () => {
    const u = await signup('YU1AAA');
    await book(u.cookie, 40, ['SSB', 'CW', 'FT8'], { hours: 2 }); // 4 slots x 3 modes
    clock = START + 39.1 * H;
    await runReminders(ctx);
    const start = mails('start-reminder');
    expect(start).toHaveLength(1);
    for (const m of ['SSB', 'CW', 'FT8']) expect(start[0].text).toContain(m);
    expect(start[0].text).toMatch(/Modes: SSB, CW, FT8/);
    await tickAt(START + 42.1 * H);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM operating_sessions').get()).toEqual({ n: 1 });
    expect(db.$client.prepare('SELECT start_ms, end_ms FROM operating_sessions').get()).toEqual({ start_ms: START + 40 * H, end_ms: START + 42 * H });
  });
});

describe('login security code', () => {
  const login = (callsign: string, password = PW, headers: Record<string, string> = {}) => post('/api/auth/login', { callsign, password }, undefined, headers);
  const binderOf = (r: { cookies: { name: string; value: string }[] }) => `yota_lc=${r.cookies.find((c) => c.name === 'yota_lc')!.value}`;
  const verify = (challenge: string, code: string, binder?: string) => post('/api/auth/login/verify', { challenge, code }, binder);

  it('a correct password gives a challenge and a mailed code, never a session', async () => {
    const { id } = await signup('YU1AAA', 'hu');
    const r = await login('yu1aaa');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ needsCode: true, email: 'y***@example.org', resendAfter: 60, codeMinutes: 10 });
    expect(r.json().user).toBeUndefined();
    expect(sid(r)).toBeNull();
    const lc = r.cookies.find((c) => c.name === 'yota_lc')!;
    expect(lc).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
    const m = mails('login', emailOf('YU1AAA'));
    expect(m).toHaveLength(1);
    expect(m[0].secret).toMatch(/^\d{6}$/);
    expect(m[0].subject).toBe(`YOTA biztonsági kód: ${m[0].secret}`); // the account's saved language
    expect(m[0].text).toContain('változtasd meg azonnal');
    expect(m[0].text).toContain(`${SITE}/login?forgot=1`);
    expect(m[0].text).toContain('automatikusan generálta');
    const row = db.$client.prepare('SELECT * FROM login_challenges WHERE user_id = ?').get(id) as { code_hash: string; token_hash: string; binder_hash: string };
    expect(JSON.stringify(row)).not.toContain(m[0].secret!);
    expect(JSON.stringify(row)).not.toContain(r.json().challenge);
    expect(JSON.stringify(row)).not.toContain(lc.value);
  });
  it('a wrong password or unknown callsign is a generic 401 and sends nothing', async () => {
    await signup('YU1AAA');
    const before = ctx.mailer.outbox.length;
    const a = await login('YU1AAA', 'wrong-wrong-1');
    const b = await login('YU9ZZZ', 'wrong-wrong-1');
    expect([a.statusCode, b.statusCode]).toEqual([401, 401]);
    expect(a.json()).toEqual(b.json());
    expect(ctx.mailer.outbox.length).toBe(before);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM login_challenges').get()).toEqual({ n: 0 });
  });
  it('the right code issues the session once; a replay or a parallel try fails', async () => {
    await signup('YU1AAA');
    const r = await login('YU1AAA');
    const binder = binderOf(r);
    const code = mails('login')[0].secret!;
    const [x, y] = await Promise.all([verify(r.json().challenge, code, binder), verify(r.json().challenge, code, binder)]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([200, 400]);
    const ok = x.statusCode === 200 ? x : y;
    const lost = x.statusCode === 200 ? y : x;
    expect(lost.json().error).toBe('invalid_challenge');
    expect((await app.inject({ url: '/api/me', headers: { cookie: sid(ok)! } })).json().user.callsign).toBe('YU1AAA');
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM login_challenges').get()).toEqual({ n: 0 });
    const replay = await verify(r.json().challenge, code, binder);
    expect(replay.json().error).toBe('invalid_challenge');
    expect(sid(replay)).toBeNull();
  });
  it('is tied to the browser: the code alone, a wrong token or another challenge cannot be used', async () => {
    await signup('YU1AAA');
    await signup('YU1BBB');
    const mine = await login('YU1AAA');
    const other = await login('YU1BBB');
    const code = mails('login', emailOf('YU1AAA'))[0].secret!;
    for (const [challenge, binder] of [
      [mine.json().challenge, undefined], // someone who only has the emailed code and the token, without the cookie
      [mine.json().challenge, binderOf(other)], // another browser's cookie
      ['x'.repeat(43), binderOf(mine)], // unknown token
      [other.json().challenge, binderOf(mine)],
    ] as const) {
      const r = await verify(challenge, code, binder);
      // a real token without this browser's cookie means another sign-in replaced it; an unknown token is simply invalid
      expect([r.statusCode, r.json().error]).toEqual([400, challenge === 'x'.repeat(43) ? 'invalid_challenge' : 'code_replaced']);
    }
    // none of that touched the attempt counter
    expect(db.$client.prepare('SELECT attempts FROM login_challenges ORDER BY id').all()).toEqual([{ attempts: 0 }, { attempts: 0 }]);
    expect((await verify(mine.json().challenge, code, binderOf(mine))).statusCode).toBe(200);
  });
  it('5 wrong attempts lock the code; the right one no longer works; a new login starts fresh', async () => {
    await signup('YU1AAA');
    const r = await login('YU1AAA');
    const binder = binderOf(r);
    const code = mails('login')[0].secret!;
    const wrong = code === '000000' ? '111111' : '000000';
    const left: unknown[] = [];
    for (let i = 0; i < 5; i++) {
      const w = await verify(r.json().challenge, wrong, binder);
      left.push(w.json().attemptsLeft ?? w.json().error);
    }
    expect(left).toEqual([4, 3, 2, 1, 'code_locked']);
    expect((await verify(r.json().challenge, code, binder)).json().error).toBe('code_locked');
    const again = await login('YU1AAA');
    const code2 = mails('login').at(-1)!.secret!;
    expect((await verify(again.json().challenge, code2, binderOf(again))).statusCode).toBe(200);
  });
  it('codes expire after 10 minutes; resend has a 60 s cooldown and replaces the old code', async () => {
    await signup('YU1AAA');
    const r = await login('YU1AAA');
    const binder = binderOf(r);
    const challenge = r.json().challenge;
    const first = mails('login')[0].secret!;
    const early = await post('/api/auth/login/resend', { challenge }, binder);
    expect(early.json()).toMatchObject({ ok: true, sent: false });
    expect(early.json().resendAfter).toBeGreaterThan(0);
    expect(mails('login')).toHaveLength(1);
    clock += 61_000;
    expect((await post('/api/auth/login/resend', { challenge }, binder)).json()).toMatchObject({ sent: true, resendAfter: 60 });
    const second = mails('login')[1].secret!;
    if (second !== first) expect((await verify(challenge, first, binder)).json().error).toBe('invalid_code');
    expect((await post('/api/auth/login/resend', { challenge }, undefined)).json().error).toBe('code_replaced'); // not this browser
    clock += 10 * 60_000 + 1000;
    const late = await verify(challenge, second, binder);
    expect([late.statusCode, late.json().error]).toEqual([400, 'code_expired']);
    // only the code expired: the challenge lives on (30 minute cap), so asking for a new code works
    const again = await post('/api/auth/login/resend', { challenge }, binder);
    expect(again.json()).toMatchObject({ ok: true, sent: true });
    expect((await verify(challenge, mails('login').at(-1)!.secret!, binder)).statusCode).toBe(200);
  });
  it('the whole challenge ends after 30 minutes however often it is resent', async () => {
    await signup('YU1AAA');
    const r = await login('YU1AAA');
    const binder = binderOf(r);
    for (let i = 0; i < 4; i++) {
      clock += 9 * 60_000;
      await post('/api/auth/login/resend', { challenge: r.json().challenge }, binder);
    }
    const code = mails('login').at(-1)!.secret!;
    const v = await verify(r.json().challenge, code, binder);
    expect(v.statusCode).toBe(400);
    expect(['code_expired', 'invalid_challenge']).toContain(v.json().error);
  });
  it('the admin code goes to ADMIN_EMAIL in the admin account language and reveals nothing', async () => {
    await signup('admin', 'sr-Latn');
    ctx.mailer.outbox.length = 0;
    const r = await login('admin');
    expect(r.json()).toMatchObject({ needsCode: true, email: '' });
    const m = mails('login', OWNER);
    expect(m).toHaveLength(1);
    expect(m[0].subject).toContain('Sigurnosni kod za');
    expect((await verify(r.json().challenge, m[0].secret!, binderOf(r))).json().user).toMatchObject({ callsign: 'admin', role: 'admin' });
  });
  it('legacy accounts without a verified email keep the password-only login', async () => {
    const hash = db.$client.prepare('SELECT password_hash FROM users LIMIT 1').get();
    void hash;
    db.$client.prepare("INSERT INTO users(callsign, password_hash, email, role, created_at, email_verified, legacy) VALUES ('YU1OLD', ?, NULL, 'user', ?, 0, 1)").run(
      (await import('../src/auth')).hashPassword(PW), new Date(START).toISOString(),
    );
    const r = await login('YU1OLD');
    expect(r.json().user).toMatchObject({ callsign: 'YU1OLD', emailVerified: false });
    expect(sid(r)).not.toBeNull();
    expect(mails('login')).toHaveLength(0);
  });
  it('changing or resetting the password cancels open login attempts', async () => {
    const u = await signup('YU1AAA');
    const r = await login('YU1AAA');
    const code = mails('login')[0].secret!;
    expect((await post('/api/me/password', { current: PW, next: 'brand-new-pass-1' }, u.cookie)).statusCode).toBe(200);
    expect((await verify(r.json().challenge, code, binderOf(r))).json().error).toBe('invalid_challenge');
  });
  it('caps: per account, per IP, per address and a global daily guard that spares verification and reset mails', async () => {
    await app.close();
    await make({ limits: { ...BIG, loginMailPerAccountPerHour: 3 } });
    await signup('YU1AAA');
    for (let i = 0; i < 3; i++) expect((await login('YU1AAA')).statusCode).toBe(200);
    const blocked = await login('YU1AAA');
    expect([blocked.statusCode, blocked.json().error]).toEqual([429, 'rate_limited']);
    expect(blocked.json().retryAfter).toBeGreaterThan(0);
    expect(mails('login')).toHaveLength(3);
    clock += 3600_000 + 1000;
    expect((await login('YU1AAA')).statusCode).toBe(200);

    await app.close();
    await make({ limits: { ...BIG, loginMailIpPer15m: 2 } });
    await signup('YU1AAA');
    await signup('YU1BBB');
    expect((await login('YU1AAA')).statusCode).toBe(200);
    expect((await login('YU1BBB')).statusCode).toBe(200);
    expect((await login('YU1AAA')).statusCode).toBe(429);
    expect((await login('YU1AAA', PW, { 'x-forwarded-for': '9.9.9.9' })).statusCode).toBe(429); // untrusted header does not help

    await app.close();
    await make({ limits: { ...BIG, loginMailPerAddressPerHour: 1 } });
    await signup('YU1AAA');
    expect((await login('YU1AAA')).statusCode).toBe(200);
    expect((await login('YU1AAA')).statusCode).toBe(429);

    await app.close();
    await make({ limits: { ...BIG, loginMailPerDay: 2 } });
    await signup('YU1AAA');
    await signup('YU1BBB');
    await signup('YU1CCC');
    expect((await login('YU1AAA')).statusCode).toBe(200);
    expect((await login('YU1BBB')).statusCode).toBe(200);
    const busy = await login('YU1CCC');
    expect([busy.statusCode, busy.json().error]).toEqual([503, 'login_mail_busy']);
    expect(busy.headers['retry-after']).toBeDefined();
    // everything else that needs mail keeps working
    const sent = mails('verify').length;
    await post('/api/auth/register', { callsign: 'YU1NEW', email: 'new@example.org', password: PW, firstName: 'A', lastName: 'B' });
    expect(mails('verify').length).toBe(sent + 1);
    await post('/api/auth/forgot', { identifier: 'YU1CCC' });
    expect(mails('reset')).toHaveLength(1);
    expect((await login('YU1CCC', 'wrong-wrong-1')).statusCode).toBe(401); // wrong passwords never reach the mail guard
    clock += 24 * 3600_000 + 1000;
    expect((await login('YU1CCC')).statusCode).toBe(200);
  });
  it('sessions issued before the upgrade stay valid (no code is needed for a session that exists)', async () => {
    const u = await signup('YU1AAA');
    await login('YU1AAA'); // a new login attempt does not disturb it
    expect((await app.inject({ url: '/api/me', headers: { cookie: u.cookie } })).json().user.callsign).toBe('YU1AAA');
  });
});

describe('session sync is fair to past sessions the admin edits', () => {
  /** A user whose session (3 slots, 1.5 h) ended at `end`; the log rule is run up to just before its deadline. */
  async function pastSession() {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const created = await post('/api/admin/bookings', { userId: u.id, station: 'YT26YOTA', band: '20m', mode: 'SSB', start: iso(START + 10 * H), end: iso(START + 11.5 * H) }, adm.cookie);
    expect(created.statusCode, created.body).toBe(201);
    return { u, adm, ids: created.json().bookings.map((b: { id: number }) => b.id) as number[] };
  }
  const sessions = () => db.$client.prepare('SELECT stage, status, cleared, start_ms, end_ms FROM operating_sessions ORDER BY id').all() as { stage: number; status: string; cleared: number; start_ms: number; end_ms: number }[];
  const end = START + 11.5 * H;

  it('trimming the end of a session that already got its final reminder changes nothing and sends nothing', async () => {
    const { adm, u, ids } = await pastSession();
    for (const h of [24, 36, 47]) await tickAt(end + h * H);
    const sent = mails('reminder').length;
    expect(sent).toBe(3);
    const rows = db.$client.prepare('SELECT id, slot_start_utc FROM bookings ORDER BY slot_start_utc').all() as { id: number; slot_start_utc: string }[];
    const trimmed = await post('/api/bookings/cancel', { ids: [rows[2].id] }, adm.cookie);
    expect(trimmed.statusCode).toBe(200);
    await tickAt(end + 47.5 * H);
    expect(mails('reminder')).toHaveLength(sent);
    expect(sessions()).toMatchObject([{ stage: 3, status: 'open', end_ms: START + 11 * H }]);
    await tickAt(end + 49 * H);
    expect(mails('strike')).toHaveLength(1);
    expect(sessions()).toMatchObject([{ status: 'struck', cleared: 0 }]);
    void u; void ids;
  });
  it('trimming, extending or deleting a middle block of a struck session neither erases nor doubles the strike', async () => {
    const { adm, u } = await pastSession();
    await miss();
    expect(sessions()).toMatchObject([{ status: 'struck', cleared: 0 }]);
    const strikes = async () => (await app.inject({ url: '/api/my/log-status', headers: { cookie: u.cookie } })).json().strikes;
    expect(await strikes()).toBe(1);
    const rows = db.$client.prepare('SELECT id FROM bookings ORDER BY slot_start_utc').all() as { id: number }[];
    await post('/api/bookings/cancel', { ids: [rows[2].id] }, adm.cookie); // trim the end
    await tickAt(clock + H);
    expect(await strikes()).toBe(1);
    await post('/api/admin/bookings', { userId: u.id, station: 'YT26YOTA', band: '20m', mode: 'SSB', start: iso(START + 11 * H), end: iso(START + 12 * H) }, adm.cookie); // extend it again
    await tickAt(clock + H);
    expect(await strikes()).toBe(1);
    await post('/api/bookings/cancel', { ids: [rows[1].id] }, adm.cookie); // hole in the middle: split in two
    await tickAt(clock + H);
    expect(await strikes()).toBe(1);
    expect(sessions().filter((s) => s.status === 'struck' && !s.cleared)).toHaveLength(1);
    expect(mails('strike')).toHaveLength(1);
    expect(mails('ban')).toHaveLength(0);
  });
  it('splitting an open session keeps the reminder progress and never creates a second obligation', async () => {
    const { adm } = await pastSession();
    for (const h of [24, 36]) await tickAt(end + h * H);
    expect(mails('reminder')).toHaveLength(2);
    const rows = db.$client.prepare('SELECT id FROM bookings ORDER BY slot_start_utc').all() as { id: number }[];
    await post('/api/bookings/cancel', { ids: [rows[1].id] }, adm.cookie);
    await tickAt(end + 36.5 * H);
    expect(mails('reminder')).toHaveLength(2);
    expect(sessions().filter((s) => s.status === 'open')).toHaveLength(1);
    await tickAt(end + 47 * H);
    expect(mails('reminder')).toHaveLength(3);
    await tickAt(end + 48 * H);
    expect(mails('strike')).toHaveLength(1);
    expect(sessions().filter((s) => s.status === 'struck' && !s.cleared)).toHaveLength(1);
  });
  it('bridging two sessions keeps the most advanced stage and the earlier strike', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const mk = (from: number, to: number) => post('/api/admin/bookings', { userId: u.id, station: 'YT26YOTA', band: '20m', mode: 'SSB', start: iso(START + from * H), end: iso(START + to * H) }, adm.cookie);
    await mk(10, 11);
    await mk(12, 13);
    for (const h of [24, 36, 47, 48]) await tickAt(START + 11 * H + h * H); // first session: struck
    await tickAt(START + 13 * H + 36 * H); // second one is at stage 2
    expect(sessions().map((s) => [s.stage, s.status])).toEqual([[3, 'struck'], [2, 'open']]);
    const remindersBefore = mails('reminder').length;
    await mk(11, 12); // now one session from 10:00 to 13:00
    await tickAt(clock + 60_000);
    expect(sessions()).toHaveLength(2);
    // the bridged session inherits the most advanced stage of what it swallowed and no reminder is sent again
    expect(sessions().map((s) => [s.stage, s.status])).toEqual([[3, 'struck'], [3, 'open']]);
    expect(mails('reminder')).toHaveLength(remindersBefore);
  });
  async function miss() {
    for (const h of [24, 36, 47, 48]) await tickAt(end + h * H);
  }
});

describe('QA round 3 server fixes', () => {
  it('write limit and JSON check follow the matched route, not the spelling of the URL', async () => {
    await app.close();
    await make({ limits: { ...BIG, apiWriteIpPerMin: 3 } });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await post(i % 2 ? '/%61pi/auth/forgot' : '/api/auth/%66orgot', { identifier: 'x' })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    await app.close();
    await make();
    const plain = await app.inject({ method: 'POST', url: '/%61pi/auth/forgot', headers: { 'content-type': 'text/plain' }, payload: 'x' });
    expect(plain.statusCode).toBe(415);
  });
  it('guards answer once with clean JSON', async () => {
    for (const [method, url] of [['GET', '/api/my/bookings'], ['POST', '/api/bookings'], ['POST', '/api/logs?station=YT26YOTA&filename=a.adi'], ['GET', '/api/admin/users'], ['POST', '/api/admin/gallery'], ['GET', '/api/my/log-status']] as const) {
      const r = await app.inject({ method, url, headers: method === 'POST' ? { 'content-type': 'application/json' } : {}, payload: method === 'POST' ? '{}' : undefined });
      expect(r.statusCode, url).toBe(401);
      expect(r.json(), url).toMatchObject({ error: 'unauthorized', code: 'unauthorized' });
    }
    const u = await signup('YU1AAA');
    for (const [method, url] of [['GET', '/api/admin/users'], ['POST', '/api/admin/gallery'], ['PATCH', '/api/admin/gallery/1'], ['DELETE', '/api/admin/users/1']] as const) {
      const r = await app.inject({ method, url, headers: { cookie: u.cookie, ...(method === 'GET' || method === 'DELETE' ? {} : { 'content-type': 'application/json' }) }, payload: method === 'GET' || method === 'DELETE' ? undefined : '{}' });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
  });
  it('repeated station parameters are a 400, not a crash', async () => {
    const r = await app.inject({ url: '/api/bookings?station=YT26YOTA&station=YU26YOTA' });
    expect([r.statusCode, r.json().error]).toEqual([400, 'invalid_station']);
    expect((await app.inject({ url: '/api/bookings?station=YT26YOTA' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/bookings?from=a&from=b' })).statusCode).toBe(400);
    const u = await signup('YU1AAA');
    const l = await app.inject({ method: 'POST', url: '/api/logs?station=YT26YOTA&station=YU26YOTA&filename=a.adi', headers: { cookie: u.cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('<EOH><EOR>') });
    expect(l.statusCode).toBeLessThan(500);
  });
  it('booking notes are plain text of at most 200 characters; gallery dates must be real days', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const made = (await post('/api/admin/bookings', { userId: u.id, station: 'YT26YOTA', band: '20m', mode: 'SSB', start: iso(START + 10 * H), end: iso(START + 11 * H) }, adm.cookie)).json().bookings.map((b: { id: number }) => b.id);
    const note = (n: unknown) => post('/api/admin/bookings/note', { ids: made, note: n }, adm.cookie);
    expect((await note('x'.repeat(200))).statusCode).toBe(200);
    expect((await note('x'.repeat(201))).json().error).toBe('invalid_note');
    expect((await note('\u{1F384}'.repeat(200))).statusCode).toBe(200);
    expect((await note('\u{1F384}'.repeat(201))).json().error).toBe('invalid_note');
    expect((await note({ a: 1 })).json().error).toBe('invalid_note');
    expect((await post('/api/admin/bookings', { userId: u.id, station: 'YT26YOTA', band: '20m', mode: 'CW', start: iso(START + 10 * H), end: iso(START + 11 * H), note: 'y'.repeat(201) }, adm.cookie)).json().error).toBe('invalid_note');
    db.$client.prepare("INSERT INTO gallery(file, thumb, width, height, created_at) VALUES ('a.jpg','a_t.webp',1,1,'2026-12-01T00:00:00Z')").run();
    const patch = (date: unknown) => app.inject({ method: 'PATCH', url: '/api/admin/gallery/1', headers: { cookie: adm.cookie }, payload: { sender: 'DL1X', note: '', date } });
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-12-32', '26-12-01', 'yesterday', 5]) expect((await patch(bad)).json().error, String(bad)).toBe('invalid_caption');
    for (const good of ['2026-12-31', '2028-02-29', '']) expect((await patch(good)).statusCode, good).toBe(200);
  });
  it('an upload over the limit gets a clean 413, not a reset connection', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const send = async (path: string, bytes: number, cookie: string) => {
      const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', cookie }, body: Buffer.alloc(bytes, 65) });
      return { status: r.status, body: (await r.json()) as { error: string } };
    };
    const log = await send('/api/logs?station=YT26YOTA&filename=big.adi', 6 * 1024 * 1024, u.cookie);
    expect([log.status, log.body.error]).toEqual([413, 'payload_too_large']);
    const img = await send('/api/admin/gallery', 9 * 1024 * 1024, adm.cookie);
    expect([img.status, img.body.error]).toEqual([413, 'payload_too_large']);
    // the server is still fine afterwards
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });
  it('resend and forgot answer the same, cleanly, for any input', async () => {
    await signup('YU1AAA');
    const bodies = [{}, null, [], { callsign: 5 }, { identifier: ['a'] }, { callsign: 'YU1AAA' }];
    for (const body of bodies) {
      const a = await app.inject({ method: 'POST', url: '/api/auth/resend', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      const f = await app.inject({ method: 'POST', url: '/api/auth/forgot', headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      expect([a.statusCode, f.statusCode], JSON.stringify(body)).toEqual([200, 200]);
      expect(a.json()).toEqual({ ok: true, resendAfter: 60 });
      expect(f.json()).toEqual({ ok: true });
    }
  });
});

describe('MAIL_FROM', () => {
  it('needs a real address; strays quotes; falls back to SMTP_USER with a warning', () => {
    expect(resolveFrom('YOTA Serbia <yota@example.org>', 'u@example.org')).toEqual({ from: 'YOTA Serbia <yota@example.org>', warning: null });
    expect(resolveFrom('"YOTA Serbia <yota@example.org>"', 'u@example.org').from).toBe('YOTA Serbia <yota@example.org>');
    expect(resolveFrom("'yota@example.org'", undefined)).toEqual({ from: 'yota@example.org', warning: null });
    expect(resolveFrom('"YOTA decembar"', 'u@example.org')).toMatchObject({ from: 'YOTA decembar <u@example.org>' });
    expect(resolveFrom('"YOTA decembar"', 'u@example.org').warning).toMatch(/does not contain an email address/);
    expect(resolveFrom('YOTA <not-an-address>', 'u@example.org').from).toBe('YOTA <u@example.org>');
    expect(resolveFrom('', 'u@example.org')).toEqual({ from: null, warning: null });
    expect(resolveFrom('nonsense', 'nope').warning).toMatch(/may be rejected/);
    expect(resolveFrom('YOTA\r\nBcc: x@example.org <a@example.org>', undefined).from).not.toMatch(/[\r\n]/);
  });
});

describe('QA follow-ups: admin registration, log note, bulk cancel, 30 MB upload', () => {
  const regAdmin = (payload: object = { callsign: 'admin', password: 'another-pass-123', lang: 'en' }) => post('/api/auth/register', payload);
  it('once admin is set up, registering "admin" is a plain 409 like any taken callsign and stages nothing', async () => {
    await signup('admin');
    const before = db.$client.prepare("SELECT password_hash, email_verified, role FROM users WHERE callsign = 'admin'").get();
    const sent = ctx.mailer.outbox.length;
    const taken = await regAdmin();
    expect([taken.statusCode, taken.json().error]).toEqual([409, 'callsign_taken']);
    expect(Object.keys(taken.json()).sort()).toEqual(['code', 'error', 'message']);
    expect(db.$client.prepare("SELECT password_hash, email_verified, role FROM users WHERE callsign = 'admin'").get()).toEqual(before);
    expect(ctx.mailer.outbox.length).toBe(sent); // no mail at all
    expect(mails('verify', OWNER).length).toBe(1); // only the original setup mail
    // same refusal with or without ADMIN_EMAIL, with a weak password or a client email (nothing is validated first)
    expect((await regAdmin({ callsign: 'ADMIN', password: 'x', email: 'evil@example.org' })).json().error).toBe('callsign_taken');
    // forgot password for admin still works
    ctx.mailer.outbox.length = 0;
    expect((await post('/api/auth/forgot', { identifier: 'admin' })).statusCode).toBe(200);
    expect(mails('reset', OWNER)).toHaveLength(1);
  });
  it('while admin is not set up the mail is labelled as the admin setup code', async () => {
    expect((await regAdmin()).statusCode).toBe(201);
    const m = mails('verify', OWNER)[0];
    expect(m.subject).toMatch(/ADMIN account setup code/);
    expect(m.text).toMatch(/ADMINISTRATOR account/);
    expect(m.text).not.toMatch(/Welcome/);
  });
  it('log notes lose control characters, are capped and shown as plain text', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const up = (note: string) => app.inject({ method: 'POST', url: '/api/logs?station=YT26YOTA&filename=a.adi&note=' + encodeURIComponent(note), headers: { cookie: u.cookie, 'content-type': 'application/octet-stream' }, payload: Buffer.from('<EOH><CALL:4>W1AW<EOR>') });
    const ok = await up('hello\u0000\u0007 \r\nworld\u202Etxt <b>x</b>');
    expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json().log.note).toBe('hello worldtxt <b>x</b>');
    expect(ok.json().log.note).not.toMatch(/[\u0000-\u001f\u202e]/);
    expect((await up('x'.repeat(201))).json().error).toBe('invalid_note');
    expect((await up('x'.repeat(200))).statusCode).toBe(201);
    const list = (await app.inject({ url: '/api/admin/logs', headers: { cookie: adm.cookie } })).json().logs;
    expect(list[0].note).not.toMatch(/[\u0000-\u001f]/);
  });
  it('bulk cancel answers not_found for any id that is missing or not yours, in any order', async () => {
    const a = await signup('YU1AAA');
    const b = await signup('YU1BBB');
    const mine = (await book(a.cookie, 40, 'SSB')).json().bookings.map((x: { id: number }) => x.id) as number[];
    const theirs = (await book(b.cookie, 50, 'SSB')).json().bookings.map((x: { id: number }) => x.id) as number[];
    const ghost = 99999;
    const answers = [];
    for (const ids of [[...mine, theirs[0]], [theirs[0], ...mine], [ghost], [theirs[0]], [mine[0], ghost], [ghost, mine[0]], [ghost, theirs[0]]]) {
      const r = await post('/api/bookings/cancel', { ids }, a.cookie);
      answers.push([r.statusCode, r.json().error]);
    }
    expect(new Set(answers.map((x) => x.join())).size).toBe(1);
    expect(answers[0]).toEqual([404, 'not_found']);
    const one = await app.inject({ method: 'DELETE', url: '/api/bookings/' + theirs[0], headers: { cookie: a.cookie } });
    expect([one.statusCode, one.json().error]).toEqual([404, 'not_found']);
    expect(rowCount()).toBe(mine.length + theirs.length); // nothing was cancelled
  });
  it('a 30 MB log or image upload gets a clean 413 JSON answer', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
    const big = Buffer.alloc(30 * 1024 * 1024, 65);
    for (const [path, cookie] of [['/api/logs?station=YT26YOTA&filename=big.adi', u.cookie], ['/api/admin/gallery', adm.cookie]] as const) {
      const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/octet-stream', cookie }, body: big });
      expect(r.status, path).toBe(413);
      expect(((await r.json()) as { error: string }).error).toBe('payload_too_large');
    }
    app.server.closeAllConnections();
  });
});

describe('remembered browsers (trusted devices)', () => {
  const jar = (r: { cookies: { name: string; value: string }[] }, name: string) => r.cookies.find((c) => c.name === name);
  /** password step with an optional remembered-browser cookie */
  const pw = (callsign: string, td?: string, password = PW) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign, password }, headers: td ? { cookie: `yota_td=${td}` } : {} });
  /** full login with the code; returns the verify response */
  async function codeLogin(callsign: string) {
    const r = await pw(callsign);
    expect(r.json().needsCode, r.body).toBe(true);
    const to = callsign === 'admin' ? OWNER : emailOf(callsign);
    const code = mails('login', to).at(-1)!.secret!;
    return post('/api/auth/login/verify', { challenge: r.json().challenge, code }, `yota_lc=${jar(r, 'yota_lc')!.value}`);
  }

  it('a new browser needs the code; after it the browser is remembered with a hardened cookie', async () => {
    await signup('YU1AAA');
    const v = await codeLogin('YU1AAA');
    expect(v.statusCode, v.body).toBe(200);
    const td = jar(v, 'yota_td')!;
    expect(td).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 90 * 24 * 3600 });
    expect(td.value.length).toBeGreaterThanOrEqual(40);
    const row = db.$client.prepare('SELECT * FROM trusted_devices').get() as { token_hash: string; label: string; expires_at: number };
    expect(JSON.stringify(row)).not.toContain(td.value); // only a hash is stored
    expect(row.expires_at).toBe(clock + 90 * 24 * 3600_000);
    expect(typeof row.label).toBe('string');
  });
  it('a remembered browser skips the code (no mail, no challenge); logout keeps it', async () => {
    await signup('YU1AAA');
    const td = jar(await codeLogin('YU1AAA'), 'yota_td')!.value;
    const sent = mails('login').length;
    const r = await pw('YU1AAA', td);
    expect(r.json().user.callsign).toBe('YU1AAA');
    expect(r.json().needsCode).toBeUndefined();
    expect(sid(r)).not.toBeNull();
    expect(mails('login')).toHaveLength(sent);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM login_challenges').get()).toEqual({ n: 0 });
    const out = await post('/api/auth/logout', {}, sid(r)!);
    expect(out.cookies.some((c) => c.name === 'yota_td')).toBe(false); // logout does not clear it
    expect((await pw('YU1AAA', td)).json().user.callsign).toBe('YU1AAA');
    expect((await pw('YU1AAA', td, 'wrong-wrong-1')).statusCode).toBe(401); // the cookie never replaces the password
  });
  it("another user's cookie, a forged cookie and an expired one are ignored", async () => {
    await signup('YU1AAA');
    await signup('YU1BBB');
    const tdA = jar(await codeLogin('YU1AAA'), 'yota_td')!.value;
    expect((await pw('YU1BBB', tdA)).json().needsCode).toBe(true);
    expect((await pw('YU1AAA', 'x'.repeat(43))).json().needsCode).toBe(true);
    clock += 90 * 24 * 3600_000 + 1000;
    expect((await pw('YU1AAA', tdA)).json().needsCode).toBe(true);
  });
  it('use slides the 90 days', async () => {
    await signup('YU1AAA');
    const td = jar(await codeLogin('YU1AAA'), 'yota_td')!.value;
    clock += 60 * 24 * 3600_000;
    expect((await pw('YU1AAA', td)).json().user).toBeDefined();
    clock += 60 * 24 * 3600_000; // 120 days after creation, 60 after last use
    expect((await pw('YU1AAA', td)).json().user).toBeDefined();
  });
  it('password change, reset, admin reset, ban and delete revoke every remembered browser', async () => {
    const a = await signup('YU1AAA');
    const adm = await signup('admin');
    const td = async () => jar(await codeLogin('YU1AAA'), 'yota_td')!.value;
    let t = await td();
    expect((await post('/api/me/password', { current: PW, next: 'brand-new-pass-1' }, a.cookie)).statusCode).toBe(200);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 0 });
    expect((await pw('YU1AAA', t, 'brand-new-pass-1')).json().needsCode).toBe(true);
    // reset link
    await post('/api/auth/forgot', { identifier: 'YU1AAA' });
    t = await (async () => { const r = await pw('YU1AAA', undefined, 'brand-new-pass-1'); const code = mails('login', emailOf('YU1AAA')).at(-1)!.secret!; const v = await post('/api/auth/login/verify', { challenge: r.json().challenge, code }, `yota_lc=${jar(r, 'yota_lc')!.value}`); return jar(v, 'yota_td')!.value; })();
    const token = mails('reset', emailOf('YU1AAA')).at(-1)!.secret!;
    expect((await post('/api/auth/reset', { token, password: 'another-pass-123' })).statusCode).toBe(200);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 0 });
    // admin reset
    const r2 = await pw('YU1AAA', undefined, 'another-pass-123');
    const v2 = await post('/api/auth/login/verify', { challenge: r2.json().challenge, code: mails('login', emailOf('YU1AAA')).at(-1)!.secret! }, `yota_lc=${jar(r2, 'yota_lc')!.value}`);
    expect(jar(v2, 'yota_td')).toBeDefined();
    const id = (db.$client.prepare("SELECT id FROM users WHERE callsign='YU1AAA'").get() as { id: number }).id;
    expect((await post(`/api/admin/users/${id}/password`, { password: 'admin-set-pass-9' }, adm.cookie)).statusCode).toBe(200);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 0 });
    // delete cascades
    db.$client.prepare('INSERT INTO trusted_devices(user_id, token_hash, created_at, last_used_at, expires_at) VALUES (?,?,?,?,?)').run(id, 'h', 1, 1, clock + 1e9);
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/users/${id}`, headers: { cookie: adm.cookie } })).statusCode).toBe(200);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 0 });
  });
  it('a ban revokes remembered browsers', async () => {
    const a = await signup('YU1AAA');
    await codeLogin('YU1AAA');
    const id = a.id;
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices WHERE user_id = ?').get(id)).toEqual({ n: 2 }); // sign-up verification + the code login
    const adm = await signup('admin');
    void adm;
    const { ban } = await import('../src/reminders') as unknown as { ban?: unknown };
    void ban;
    // three missed deadlines in a row ban the user (same path as in reminders.test.ts)
    for (let i = 0; i < 3; i++) {
      const start = START + (10 + i * 5) * H;
      db.$client.prepare("INSERT INTO bookings(event_year, station_callsign, user_id, band, mode, slot_start_utc, created_at, note, by_admin) VALUES (2026,'YT26YOTA',?,'20m','SSB',?,?, '', 1)").run(id, new Date(start).toISOString().replace('.000Z', 'Z'), new Date(START).toISOString());
    }
    for (const h of [24, 36, 47, 49, 60, 71, 73, 85, 96, 97]) await tickAt(START + (10 + 4 * 5) * H + h * H);
    expect((db.$client.prepare('SELECT banned FROM users WHERE id = ?').get(id) as { banned: number }).banned).toBe(1);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices WHERE user_id = ?').get(id)).toEqual({ n: 0 });
  });
  it('the admin account is always asked for the code and gets no remembered-browser cookie', async () => {
    await signup('admin');
    const v = await codeLogin('admin');
    expect(v.statusCode).toBe(200);
    expect(jar(v, 'yota_td')).toBeUndefined();
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 0 });
    const id = (db.$client.prepare("SELECT id FROM users WHERE callsign='admin'").get() as { id: number }).id;
    db.$client.prepare('INSERT INTO trusted_devices(user_id, token_hash, created_at, last_used_at, expires_at) VALUES (?,?,?,?,?)').run(id, 'x', 1, 1, clock + 1e9);
    expect((await pw('admin', 'x'.repeat(43))).json().needsCode).toBe(true);
  });
  it('keeps at most 10 browsers per user, dropping the oldest', async () => {
    await signup('YU1AAA');
    const first = jar(await codeLogin('YU1AAA'), 'yota_td')!.value;
    for (let i = 0; i < 10; i++) { clock += 61_000; await codeLogin('YU1AAA'); }
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 10 });
    expect((await pw('YU1AAA', first)).json().needsCode).toBe(true); // the oldest was dropped
  });
  it('"sign out of all devices" ends sessions and remembered browsers; Secure cookie with https', async () => {
    const u = await signup('YU1AAA');
    const td = jar(await codeLogin('YU1AAA'), 'yota_td')!.value;
    const out = await post('/api/me/sign-out-everywhere', {}, u.cookie);
    expect(out.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/me', headers: { cookie: u.cookie } })).json().user).toBeNull();
    expect((await pw('YU1AAA', td)).json().needsCode).toBe(true);
    await app.close();
    await make({ publicUrl: 'https://yota.example' });
    await signup('YU1BBB');
    expect(jar(await codeLogin('YU1BBB'), 'yota_td')).toMatchObject({ secure: true });
  });
});

describe('time-zone tester round (server)', () => {
  const login = (callsign: string, extra: Record<string, unknown> = {}) => post('/api/auth/login', { callsign, password: PW, ...extra });
  const binderOf = (r: { cookies: { name: string; value: string }[] }) => `yota_lc=${r.cookies.find((c) => c.name === 'yota_lc')!.value}`;

  it('the login-code email uses the language selected in the UI, else the account language', async () => {
    await signup('YU1AAA', 'hu');
    await login('YU1AAA', { lang: 'en' });
    await login('YU1AAA', { lang: 'xx' }); // invalid: ignored
    await login('YU1AAA');
    const subjects = mails('login', emailOf('YU1AAA')).map((m) => m.subject);
    expect(subjects[0]).toMatch(/^Your YOTA security code/);
    expect(subjects[1]).toMatch(/^YOTA biztonsági kód/); // account language hu
    expect(subjects[2]).toMatch(/^YOTA biztonsági kód/);
  });
  it('a resend uses the language sent with it; an expired code keeps the challenge for a resend', async () => {
    await signup('YU1AAA', 'hu');
    const r = await login('YU1AAA', { lang: 'sr-Latn' });
    const binder = binderOf(r);
    clock += 11 * 60_000; // the code expired, the challenge did not
    const v = await post('/api/auth/login/verify', { challenge: r.json().challenge, code: '123456' }, binder);
    expect(v.json().error).toBe('code_expired');
    const again = await post('/api/auth/login/resend', { challenge: r.json().challenge, lang: 'en' }, binder);
    expect(again.json()).toMatchObject({ ok: true, sent: true });
    expect(mails('login').at(-1)!.subject).toMatch(/^Your YOTA security code/);
    const ok = await post('/api/auth/login/verify', { challenge: r.json().challenge, code: mails('login').at(-1)!.secret! }, binder);
    expect(ok.statusCode).toBe(200);
  });
  it('past the 30 minute cap the challenge is gone for good', async () => {
    await signup('YU1AAA');
    const r = await login('YU1AAA');
    clock += 31 * 60_000;
    const again = await post('/api/auth/login/resend', { challenge: r.json().challenge }, binderOf(r));
    expect(again.json().error).toBe('invalid_challenge');
  });
  it('a booking confirmation does not promise cancelling when the block starts inside the lock window', async () => {
    const { bookingEmail } = await import('../src/emails');
    const base = { callsign: 'YU1AAA', station: 'YT26YOTA', bands: ['20m'], modes: ['SSB'], startMs: clock + 3 * 3600_000, endMs: clock + 4 * 3600_000, lockHours: 12 };
    for (const lang of ['en', 'hu', 'sr-Latn'] as const) {
      const soon = bookingEmail('a@b.rs', { ...base, nowMs: clock }, 'https://x/my-slots', lang, 'https://x');
      const later = bookingEmail('a@b.rs', { ...base, startMs: clock + 40 * 3600_000, endMs: clock + 41 * 3600_000, nowMs: clock }, 'https://x/my-slots', lang, 'https://x');
      expect(soon.text, lang).not.toBe(later.text);
      expect(soon.text, lang).toMatch(lang === 'en' ? /cannot cancel or shorten it yourself/ : lang === 'hu' ? /nem tudod magad lemondani/ : /ne možeš da otkažeš ili skratiš samostalno/);
      expect(later.text, lang).toMatch(lang === 'en' ? /You can cancel or shorten/ : lang === 'hu' ? /mondhatod le vagy rövidítheted/ : /otkažeš ili skratiš najkasnije/);
    }
  });
  it('missing files are 404; extension-less routes fall back to the SPA', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const web = join(dir, 'web');
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, 'index.html'), '<html>spa</html>');
    await app.close();
    await make({ webRoot: web });
    for (const p of ['/assets/missing.js', '/favicon.ico', '/x/y.png', '/robots.txt']) expect((await app.inject({ url: p })).statusCode, p).toBe(404);
    expect((await app.inject({ url: '/calendar' })).body).toContain('spa');
    expect((await app.inject({ url: '/api/nope' })).statusCode).toBe(404);
  });
});

describe('several bands per booking, taken combinations, frequencies', () => {
  const bookBands = (cookie: string, startH: number, bands: string[], modes: string[], o: { station?: string; hours?: number } = {}) =>
    post('/api/bookings', { station: o.station ?? 'YT26YOTA', bands, modes, start: iso(START + startH * H), end: iso(START + (startH + (o.hours ?? 1)) * H) }, cookie);

  it('bands[] x modes[] is one row per slot, band and mode; the old single band still works', async () => {
    const u = await signup('YU1AAA');
    const r = await bookBands(u.cookie, 40, ['40m', '20m'], ['SSB', 'CW']);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().bookings).toHaveLength(2 * 2 * 2); // 2 blocks x 2 bands x 2 modes
    expect(new Set(r.json().bookings.map((b: { band: string }) => b.band))).toEqual(new Set(['20m', '40m']));
    expect((await book(u.cookie, 60, 'FT8', { band: '40m' })).statusCode).toBe(201);
    expect(db.$client.prepare('SELECT COUNT(*) AS n FROM bookings').get()).toEqual({ n: 10 });
    // one confirmation mail lists both bands
    const m = mails('booking', emailOf('YU1AAA'))[0];
    expect(m.text).toMatch(/Bands: 20m, 40m/);
    expect(m.subject).toContain('20m+40m');
  });
  it('validates bands; there is no cap on bands x modes', async () => {
    const u = await signup('YU1AAA');
    expect((await bookBands(u.cookie, 40, [], ['SSB'])).json().error).toBe('invalid_band');
    expect((await bookBands(u.cookie, 40, ['99m'], ['SSB'])).json().error).toBe('invalid_band');
    const wide = await bookBands(u.cookie, 40, ['20m', '40m'], ['SSB', 'CW', 'FT8', 'FT4', 'RTTY', 'FM']);
    expect(wide.statusCode, wide.body).toBe(201);
    expect(wide.json().bookings).toHaveLength(2 * 12);
    expect(rowCount()).toBe(24);
  });
  it('the same operator may hold any bands and modes on one station, but not both callsigns', async () => {
    const u = await signup('YU1AAA');
    expect((await bookBands(u.cookie, 40, ['20m'], ['SSB'])).statusCode).toBe(201);
    expect((await bookBands(u.cookie, 40, ['40m'], ['CW'])).statusCode).toBe(201);
    const other = await bookBands(u.cookie, 40, ['20m'], ['SSB'], { station: 'YU26YOTA' });
    expect([other.statusCode, other.json().error]).toEqual([409, 'conflict_self']);
    expect(other.json().conflicts[0].bands).toEqual(['20m', '40m']);
  });
  it('another operator sees taken combinations as conflicts only for the exact band+mode, and the whole request is refused', async () => {
    const a = await signup('YU1AAA');
    const b = await signup('YU1BBB');
    await bookBands(a.cookie, 40, ['20m'], ['SSB']);
    const clash = await bookBands(b.cookie, 40, ['20m', '40m'], ['SSB', 'CW']);
    expect([clash.statusCode, clash.json().error]).toEqual([409, 'conflict_slot']);
    expect(clash.json().conflicts[0]).toMatchObject({ bands: ['20m'], modes: ['SSB'], callsign: 'YU1AAA' });
    expect(rowCount()).toBe(2); // nothing of B was written
    expect((await bookBands(b.cookie, 40, ['20m'], ['CW'])).statusCode).toBe(201);
    expect((await bookBands(b.cookie, 40, ['40m'], ['SSB'])).statusCode).toBe(201);
  });
  it('cancelling one row of a slot removes every band and mode of that slot; hours are counted once', async () => {
    const u = await signup('YU1AAA');
    const r = await bookBands(u.cookie, 40, ['20m', '40m'], ['SSB', 'CW'], { hours: 2 });
    const rows = r.json().bookings as { id: number; start: string }[];
    const one = rows.find((x) => x.start === iso(START + 40 * H))!;
    const out = await post('/api/bookings/cancel', { ids: [one.id] }, u.cookie);
    expect(out.statusCode).toBe(200);
    expect(out.json().ids).toHaveLength(4);
    expect(rowCount()).toBe(12);
    // the strike/log session is one 1.5 hour session however many rows
    await tickAt(START + 60 * H);
    expect(db.$client.prepare('SELECT start_ms, end_ms FROM operating_sessions').all()).toEqual([{ start_ms: START + 40.5 * H, end_ms: START + 42 * H }]);
  });
  it('feed and CSV show the band set in one entry per span / slot', async () => {
    const u = await signup('YU1AAA');
    await bookBands(u.cookie, 40, ['20m', '40m'], ['SSB', 'CW']);
    const ics = (await app.inject({ url: '/api/calendar/YT26YOTA.ics' })).body;
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('SUMMARY:YT26YOTA: YU1AAA 20m+40m SSB+CW');
    const adm = await signup('admin');
    const csv = (await app.inject({ url: '/api/admin/bookings.csv', headers: { cookie: adm.cookie } })).body.trim().split('\n');
    expect(csv).toHaveLength(3); // header + 2 slots
    expect(csv[1]).toContain(',20m+40m,SSB+CW,');
  });
  it('admin create/edit takes bands[] too', async () => {
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const body = { userId: u.id, station: 'YT26YOTA', bands: ['20m', '40m'], modes: ['SSB'], start: iso(START + 10 * H), end: iso(START + 11 * H), note: 'x' };
    const c = await post('/api/admin/bookings', body, adm.cookie);
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json().bookings).toHaveLength(4);
    const ids = c.json().bookings.map((b: { id: number }) => b.id);
    const e = await app.inject({ method: 'PUT', url: '/api/admin/bookings', payload: { ...body, bands: ['40m'], ids }, headers: { cookie: adm.cookie } });
    expect(e.statusCode, e.body).toBe(200);
    expect(e.json().bookings).toHaveLength(2);
    expect(rowCount()).toBe(2);
  });
  it('GET /api/config carries the band frequencies from event.json; plain string bands still load', async () => {
    const { loadConfig } = await import('../src/config');
    const real = loadConfig(join(process.cwd(), 'config', 'event.json'));
    expect(real.bands).toContain('20m');
    expect(real.bandMhz).toMatchObject({ '160m': '1.8', '80m': '3.5', '60m': '5.35', '40m': '7', '30m': '10.1', '20m': '14', '17m': '18.1', '15m': '21', '12m': '24.9', '10m': '28', '6m': '50', '2m': '144', '70cm': '430' });
    expect(real.bandMhz.Satellite).toBeUndefined();
    await app.close();
    await make({ config: validateConfig({ ...config, bands: ['20m', { name: '40m', mhz: '7' }] }) });
    const c = (await app.inject({ url: '/api/config' })).json();
    expect(c.bands).toEqual(['20m', '40m']);
    expect(c.bandMhz).toEqual({ '40m': '7' });
  });
});

describe('all bands x all modes for the longest booking', () => {
  it('books, lists, merges, edits, exports and cancels 48 h x every band x every mode, without 400/413', async () => {
    const { readFileSync } = await import('node:fs');
    const real = JSON.parse(readFileSync(join(process.cwd(), 'config', 'event.json'), 'utf8'));
    const bands = real.bands.map((b: string | { name: string }) => (typeof b === 'string' ? b : b.name));
    await app.close();
    ({ app, ctx } = await make({ config: validateConfig({ ...config, bands: real.bands, modes: real.modes }) }));
    const u = await signup('YU1AAA');
    const adm = await signup('admin');
    const rowsExpected = 96 * bands.length * real.modes.length;
    const r = await post('/api/bookings', { station: 'YT26YOTA', bands, modes: real.modes, start: iso(START + 40 * H), end: iso(START + 88 * H) }, u.cookie);
    expect(r.statusCode, r.body.slice(0, 200)).toBe(201);
    expect(r.json().bookings).toHaveLength(rowsExpected);
    expect(rowCount()).toBe(rowsExpected);
    // another operator: the same station is fully taken, the server names it without blowing up
    const b = await signup('YU1BBB');
    const clash = await post('/api/bookings', { station: 'YT26YOTA', bands: [bands[0]], modes: [real.modes[0]], start: iso(START + 40 * H), end: iso(START + 41 * H) }, b.cookie);
    expect(clash.statusCode).toBe(409);
    // one merged ICS entry and one CSV line per slot
    expect(((await app.inject({ url: '/api/calendar/YT26YOTA.ics' })).body.match(/BEGIN:VEVENT/g) ?? []).length).toBe(1);
    const csv = (await app.inject({ url: '/api/admin/bookings.csv', headers: { cookie: adm.cookie } })).body.trim().split('\n');
    expect(csv).toHaveLength(1 + 96);
    // admin edit with every id (big id list, body well over the usual 32 kB) trims to one band
    const ids = r.json().bookings.map((x: { id: number }) => x.id);
    const e = await app.inject({ method: 'PUT', url: '/api/admin/bookings', headers: { cookie: adm.cookie }, payload: { userId: u.id, station: 'YT26YOTA', bands: [bands[0]], modes: real.modes, start: iso(START + 40 * H), end: iso(START + 88 * H), note: '', ids } });
    expect(e.statusCode, e.body.slice(0, 200)).toBe(200);
    expect(rowCount()).toBe(96 * real.modes.length);
    // the owner cancels with ONE id per slot; every row of the slot goes
    const rest = e.json().bookings as { id: number; start: string }[];
    const perSlot = [...new Map(rest.map((x) => [x.start, x.id])).values()];
    clock = START; // far from the lock window
    const del = await post('/api/bookings/cancel', { ids: perSlot }, u.cookie);
    expect(del.statusCode, del.body.slice(0, 200)).toBe(200);
    expect(rowCount()).toBe(0);
  });
  it('cancelling with every row id of the maximum selection is accepted (id list far over 32 kB)', async () => {
    const { readFileSync } = await import('node:fs');
    const real = JSON.parse(readFileSync(join(process.cwd(), 'config', 'event.json'), 'utf8'));
    const bands = real.bands.map((b: string | { name: string }) => (typeof b === 'string' ? b : b.name));
    await app.close();
    ({ app, ctx } = await make({ config: validateConfig({ ...config, bands: real.bands, modes: real.modes }) }));
    const u = await signup('YU1AAA');
    const r = await post('/api/bookings', { station: 'YT26YOTA', bands, modes: real.modes, start: iso(START + 40 * H), end: iso(START + 88 * H) }, u.cookie);
    const ids = r.json().bookings.map((x: { id: number }) => x.id);
    expect(JSON.stringify({ ids }).length).toBeGreaterThan(32 * 1024);
    clock = START;
    const del = await post('/api/bookings/cancel', { ids }, u.cookie);
    expect(del.statusCode, del.body.slice(0, 200)).toBe(200);
    expect(rowCount()).toBe(0);
  });
});

describe('log mails: counter, session and admin copy', () => {
  const ADIF = Buffer.from('log\n<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>DL1AB <EOR>\n');
  const upload = (cookie: string, name: string) =>
    app.inject({ method: 'POST', url: `/api/logs?${new URLSearchParams({ station: 'YT26YOTA', filename: name, note: 'n' })}`, payload: ADIF, headers: { cookie, 'content-type': 'application/octet-stream' } });

  it('reminder, strike and ban mails say which session, what the counter is and how it resets (sr, hu, en)', async () => {
    const { logReminderEmail, strikeEmail, banEmail } = await import('../src/emails');
    const s = { operator: 'YU1AAA', station: 'YT26YOTA', startMs: Date.parse('2026-12-12T18:00:00Z'), endMs: Date.parse('2026-12-12T19:30:00Z'), bands: ['20m', '40m'], modes: ['CW', 'FT8'], mhz: { '20m': '14', '40m': '7' } };
    const en = logReminderEmail('a@b.rs', { ...s, stage: 1, deadlineMs: s.endMs + 48 * H, hoursLeft: 24, strikes: 2 }, 'https://x/send-log', 'en', 'https://x');
    expect(en.text).toContain('Bands: 20m (14 MHz), 40m (7 MHz)');
    expect(en.text).toContain('Modes: CW, FT8');
    expect(en.text.match(/YT26YOTA/g)).toHaveLength(1); // the session is named once
    expect(en.text).toContain('Sat 12 Dec 18:00-19:30 UTC');
    expect(en.text).toContain('You currently have 2 of 3 missed logs in a row. If you reach 3, you will be banned from booking on the website (you can still log in and send logs; the administrator can lift the ban).');
    expect(en.text).toContain('A log sent on time for a later session resets the count to 0.');
    expect(en.text).toContain('If this log is missed too, the count becomes 3 of 3.');
    expect(en.text).toContain('generated automatically'); // the footer stays
    const hu = logReminderEmail('a@b.rs', { ...s, stage: 1, deadlineMs: s.endMs + 48 * H, hoursLeft: 24, strikes: 1 }, 'https://x/send-log', 'hu', 'https://x');
    expect(hu.text).toMatch(/Jelenleg 1 \/ 3 egymást követő lekésett naplód van\./);
    expect(hu.text).toContain('Europe/Belgrade');
    const sr = strikeEmail('a@b.rs', { ...s, strikes: 2 }, 'https://x/send-log', 'sr-Latn', 'https://x');
    expect(sr.text).toContain('Trenutno imaš 2 od 3 propuštena dnevnika zaredom.');
    expect(sr.text).toContain('Vreme u Srbiji');
    const third = strikeEmail('a@b.rs', { ...s, strikes: 3 }, 'https://x/send-log', 'en', 'https://x');
    expect(third.text).toContain('booking is paused');
    expect(third.text).not.toMatch(/If you reach 3/);
    const ban = banEmail('a@b.rs', 'YU1AAA', 'https://x/send-log', 'en', 'https://x');
    expect(ban.text).toContain('3 log deadlines in a row were missed');
    expect(ban.text).not.toMatch(/If you reach 3|cancelled/);
    expect(banEmail('a@b.rs', 'YU1AAA', 'https://x/send-log', 'en', 'https://x', 4).text).toContain('4 blocks) have been cancelled');
  });
  it('the real reminder names the session with its bands and modes and the current count', async () => {
    const u = await signup('YU1AAA');
    await post('/api/bookings', { station: 'YT26YOTA', bands: ['20m', '40m'], modes: ['SSB', 'CW'], start: iso(START + 40 * H), end: iso(START + 41 * H) }, u.cookie);
    await tickAt(START + 41 * H + 25 * H);
    const m = mails('reminder', emailOf('YU1AAA'))[0];
    expect(m.text).toMatch(/Bands: 20m, 40m/);
    expect(m.text).toMatch(/Modes: SSB, CW/);
    expect(m.text).toContain('Thu 3 Dec 16:00-17:00 UTC');
    expect(m.text).toContain('You currently have 0 of 3 missed logs in a row.');
  });
  it('every upload mails ADMIN_EMAIL with the log attached, the session and the forward note (no dedupe)', async () => {
    const u = await signup('YU1AAA');
    await post('/api/bookings', { station: 'YT26YOTA', bands: ['20m'], modes: ['SSB'], start: iso(START + 40 * H), end: iso(START + 41 * H) }, u.cookie);
    clock = START + 42 * H;
    const names = ['a.adi', 'b.adi', 'c.adi'];
    for (const n of names) expect((await upload(u.cookie, n)).statusCode).toBe(201);
    const sent = mails('log', OWNER);
    expect(sent).toHaveLength(3);
    expect(sent.every((m) => m.to === OWNER && m.attachments?.length === 1)).toBe(true);
    expect(sent.map((m) => m.attachments![0].filename)).toEqual(names.map((n) => `YU1AAA_YT26YOTA_${n}`));
    expect(sent[0].text).toContain('YT26YOTA (20m / SSB)');
    expect(sent[0].text).toContain('UTC');
    expect(sent[0].text).toContain('YU1AAA');
    expect(sent[0].text).toContain('glavnim organizatorima YOTA');
    expect(sent[1].text).toContain('nijedan otvoren termin'); // the first upload already covered the session
    expect(JSON.stringify(sent)).not.toContain('@example.org\u0000'); // nothing odd
  });
});
