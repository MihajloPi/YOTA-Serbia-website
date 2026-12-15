/** Round 5 QA fixes: pair-accurate spans, page-language emails, year-scoped strikes, robustness, email wording. */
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
  dir = mkdtempSync(join(tmpdir(), 'yota-r5-'));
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

import { request } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mergeBlocks, groupPairs, type ExistingBooking } from '../src/bookingRules';
import { buildIcs } from '../src/ics';
import { bookingEmail, banEmail } from '../src/emails';
import { comboShort, countLabel } from '../src/format';
import { strikeCount } from '../src/reminders';

const t = (h: string) => Date.parse(`2026-12-10T${h}:00Z`);
/** ICS text as a calendar app reads it: unfolded and unescaped. */
const plain = (ics: string) => ics.replace(/\r\n /g, '').replace(/\\([,;])/g, '$1');
const row = (id: number, band: string, mode: string, slot: string): ExistingBooking => ({ id, station: 'YT26YOTA', userId: 1, userCallsign: 'YU1AAA', band, mode, slotStartMs: t(slot) });

describe('spans are built from the exact (band, mode) pairs', () => {
  it('overlapping bookings of one operator are not a cross product', () => {
    // 20m CW 11:00-13:00 and 40m SSB 11:30-12:30
    const rows: ExistingBooking[] = [];
    let id = 1;
    for (const s of ['11:00', '11:30', '12:00', '12:30']) rows.push(row(id++, '20m', 'CW', s));
    for (const s of ['11:30', '12:00']) rows.push(row(id++, '40m', 'SSB', s));
    const m = mergeBlocks(rows, ['SSB', 'CW'], ['20m', '40m']);
    expect(m.map((b) => [b.startMs, b.endMs, b.pairs.map((p) => `${p.band}/${p.mode}`).join(',')])).toEqual([
      [t('11:00'), t('11:30'), '20m/CW'],
      [t('11:30'), t('12:30'), '20m/CW,40m/SSB'],
      [t('12:30'), t('13:00'), '20m/CW'],
    ]);
    expect(groupPairs(m[1].pairs, ['20m', '40m'], ['SSB', 'CW'])).toEqual([{ bands: ['20m'], modes: ['CW'] }, { bands: ['40m'], modes: ['SSB'] }]);
    const ics = buildIcs('YT26YOTA', 2026, m, t('09:00'), { '20m': '14', '40m': '7' }, ['20m', '40m'], ['SSB', 'CW']);
    expect(ics).toContain('SUMMARY:YT26YOTA: YU1AAA 20m CW\\, 40m SSB');
    expect(plain(ics)).toContain('Bands and modes: 20m (14 MHz): CW; 40m (7 MHz): SSB.');
    expect(ics).not.toContain('40m+20m');
  });
  it('slots with identical pair sets merge; a full cross product reads as bands x modes', () => {
    const rows: ExistingBooking[] = [];
    let id = 1;
    for (const s of ['10:00', '10:30']) for (const b of ['20m', '40m']) for (const md of ['SSB', 'CW']) rows.push(row(id++, b, md, s));
    const m = mergeBlocks(rows, ['SSB', 'CW'], ['20m', '40m']);
    expect(m).toHaveLength(1);
    expect(groupPairs(m[0].pairs, ['20m', '40m'], ['SSB', 'CW'])).toEqual([{ bands: ['20m', '40m'], modes: ['SSB', 'CW'] }]);
    const ics = buildIcs('YT26YOTA', 2026, m, t('09:00'), { '20m': '14' }, ['20m', '40m'], ['SSB', 'CW']).replace(/\r\n /g, '').replace(/\\,/g, ',');
    expect(plain(ics)).toContain('Bands: 20m (14 MHz), 40m; Modes: SSB, CW.');
  });
  it('many combinations get a short summary and a separate description with MHz', () => {
    const bands = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m', '70cm', 'Satellite'];
    const modes = ['SSB', 'CW', 'FT8', 'FT4', 'RTTY', 'FM', 'DMR', 'Other'];
    const rows: ExistingBooking[] = [];
    let id = 1;
    for (const b of bands) for (const md of modes) rows.push(row(id++, b, md, '10:00'));
    const ics = buildIcs('YT26YOTA', 2026, mergeBlocks(rows, modes, bands), t('09:00'), { '160m': '1.8' }, bands, modes);
    expect(ics).toContain('SUMMARY:YT26YOTA: YU1AAA 14 bands\\, 8 modes');
    expect(ics.replace(/\r\n /g, '')).toContain('Bands: 160m (1.8 MHz)');
    expect(comboShort('sr-Latn', [{ bands, modes }])).toBe('14 opsega, 8 modova');
    expect(['sr-Latn', 'hu', 'en'].map((l) => countLabel(l as never, 'mode', 5))).toEqual(['5 modova', '5 üzemmód', '5 modes']);
    expect(countLabel('sr-Latn', 'mode', 22)).toBe('22 moda');
    expect(countLabel('sr-Latn', 'mode', 21)).toBe('21 mod');
    expect(countLabel('sr-Latn', 'mode', 11)).toBe('11 modova');
  });
});

describe('email wording', () => {
  const base = { callsign: 'YU1AAA', station: 'YT26YOTA', bands: ['20m'], modes: ['SSB'], lockHours: 12 };
  it('the lock sentence appears only for blocks inside the lock', () => {
    const now = t('08:00');
    const none = bookingEmail('a@b.rs', { ...base, startMs: now + 20 * H, endMs: now + 21 * H, nowMs: now }, 'https://x/my-slots', 'en', 'https://x');
    expect(none.text).toContain('You can cancel or shorten this booking until 12 hours before each block starts');
    const all = bookingEmail('a@b.rs', { ...base, startMs: now + 2 * H, endMs: now + 3 * H, nowMs: now }, 'https://x/my-slots', 'en', 'https://x');
    expect(all.text).toContain('you cannot cancel or shorten it yourself');
    const part = bookingEmail('a@b.rs', { ...base, startMs: now + 10 * H, endMs: now + 14 * H, nowMs: now }, 'https://x/my-slots', 'en', 'https://x');
    expect(part.text).toContain('Blocks that start before Thu 10 Dec 20:00 UTC can no longer be cancelled or shortened');
    expect(part.text).not.toContain('you cannot cancel or shorten it yourself');
    const sr = bookingEmail('a@b.rs', { ...base, startMs: now + 10 * H, endMs: now + 14 * H, nowMs: now }, 'https://x/my-slots', 'sr-Latn', 'https://x');
    expect(sr.text).toContain('počinju pre');
  });
  it('a many-combination booking has a short subject and separate lists', () => {
    const bands = ['160m', '80m', '60m', '40m'];
    const modes = ['SSB', 'CW', 'FT8', 'FT4', 'RTTY'];
    const m = bookingEmail('a@b.rs', { ...base, bands, modes, mhz: { '160m': '1.8' }, startMs: t('10:00'), endMs: t('11:00') }, 'https://x/my-slots', 'sr-Latn', 'https://x');
    expect(m.subject).toBe('Potvrda termina: YT26YOTA (4 opsega, 5 modova)');
    expect(m.text).toContain('Opsezi: 160m (1.8 MHz), 80m, 60m, 40m');
    expect(m.text).toContain('Modovi: SSB, CW, FT8, FT4, RTTY');
  });
  it('the ban mail says what is true: no "if you reach 3", cancelled blocks only when there were some', () => {
    for (const lang of ['sr-Latn', 'hu', 'en'] as const) {
      const none = banEmail('a@b.rs', 'YU1AAA', 'https://x/send-log', lang, 'https://x', 0);
      const some = banEmail('a@b.rs', 'YU1AAA', 'https://x/send-log', lang, 'https://x', 3);
      expect(none.text).not.toMatch(/If you reach 3|Kad stigneš do 3|eléri a 3-at/);
      expect(none.text).not.toMatch(/\(3 blocks\)|\(3\)/);
      expect(some.text).toMatch(/\(3[ )]/);
      expect(some.text.length).toBeGreaterThan(none.text.length);
    }
    expect(banEmail('a@b.rs', 'YU1AAA', 'https://x/send-log', 'en', 'https://x', 0).text).not.toContain('cancelled');
  });
});

describe('email language follows the page that triggered the mail', () => {
  const lang = (id: number) => (db.$client.prepare('SELECT lang FROM users WHERE id = ?').get(id) as { lang: string }).lang;
  it('booking, forgot password and resend use the request lang, else the account language; login never rewrites the account', async () => {
    const u = await signup('YU1AAA', 'hu');
    const body = { station: 'YT26YOTA', bands: ['20m'], modes: ['CW'], start: iso(START + 40 * H), end: iso(START + 41 * H) };
    await post('/api/bookings', { ...body, lang: 'en' }, u.cookie);
    expect(mails('booking').at(-1)!.subject).toMatch(/^Booking confirmed/);
    await post('/api/bookings', { ...body, band: undefined, bands: ['40m'], lang: 'xx', start: iso(START + 42 * H), end: iso(START + 43 * H) }, u.cookie);
    expect(mails('booking').at(-1)!.subject).toMatch(/^Időpont/); // invalid lang: account language
    await post('/api/auth/forgot', { identifier: 'YU1AAA', lang: 'sr-Latn' });
    expect(mails('reset').at(-1)!.subject).toMatch(/Link za promenu/);
    clock += 61_000;
    await post('/api/auth/forgot', { identifier: 'YU1AAA' });
    expect(mails('reset').at(-1)!.subject).toMatch(/Jelszó/);
    await post('/api/auth/login', { callsign: 'YU1AAA', password: PW, lang: 'en' });
    expect(lang(u.id)).toBe('hu'); // a page-language request never rewrites the stored language
  });
  it('an unverified account asking for a new code gets it in the page language', async () => {
    const r = await post('/api/auth/register', { callsign: 'YU1BBB', email: emailOf('YU1BBB'), password: PW, lang: 'hu', firstName: 'A', lastName: 'B' });
    clock += 61_000;
    await post('/api/auth/resend', { callsign: 'YU1BBB', pendingToken: r.json().pendingToken, lang: 'en' });
    expect(mails('verify', emailOf('YU1BBB')).at(-1)!.subject).toMatch(/^Your YOTA account confirmation code/);
  });
  it('the explicit account-area change still works', async () => {
    const u = await signup('YU1AAA', 'en');
    expect((await post('/api/me/lang', { lang: 'hu' }, u.cookie)).statusCode).toBe(200);
    expect(lang(u.id)).toBe('hu');
  });
});

describe('login code states', () => {
  it('a second sign-in in the same browser replaces the first code: code_replaced, not "expired"', async () => {
    await signup('YU1AAA');
    const first = await post('/api/auth/login', { callsign: 'YU1AAA', password: PW });
    const second = await post('/api/auth/login', { callsign: 'YU1AAA', password: PW });
    const binder2 = second.cookies.find((c) => c.name === 'yota_lc')!.value;
    const code1 = mails('login').at(0)!.secret!;
    const r = await post('/api/auth/login/verify', { challenge: first.json().challenge, code: code1 }, `yota_lc=${binder2}`);
    expect(r.json().error).toBe('code_replaced');
  });
  it('sign-up verification remembers the browser', async () => {
    const r = await post('/api/auth/register', { callsign: 'YU1CCC', email: emailOf('YU1CCC'), password: PW, lang: 'en', firstName: 'A', lastName: 'B' });
    const v = await post('/api/auth/verify', { callsign: 'YU1CCC', code: mails('verify', emailOf('YU1CCC')).at(-1)!.secret, pendingToken: r.json().pendingToken });
    expect(v.cookies.some((c) => c.name === 'yota_td')).toBe(true);
    const td = v.cookies.find((c) => c.name === 'yota_td')!;
    const again = await post('/api/auth/login', { callsign: 'YU1CCC', password: PW }, `yota_td=${td.value}`);
    expect(again.json().user?.callsign).toBe('YU1CCC'); // no code asked
  });
});

describe('strikes and bans belong to the event year', () => {
  it('a new year starts with a clean slate, old rows are kept', async () => {
    const u = await signup('YU1AAA');
    const ins = db.$client.prepare("INSERT INTO operating_sessions(user_id, event_year, station_callsign, start_ms, end_ms, deadline_ms, stage, status, cleared) VALUES (?,?,?,?,?,?,3,'struck',0)");
    for (let i = 0; i < 3; i++) ins.run(u.id, 2026, 'YT26YOTA', START + i * 10 * H, START + i * 10 * H + H, START + i * 10 * H + 49 * H);
    db.$client.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(u.id);
    expect(strikeCount(ctx, u.id)).toBe(3);
    const dbPath = (db.$client.name as string);
    await app.close();
    const cfg2027 = validateConfig({ ...config, year: 2027, startUtc: '2027-12-01T00:00:00Z', endUtc: '2027-12-31T23:59:59Z' });
    ({ app, ctx, db } = await buildApp({ config: cfg2027, dbPath, now: () => clock, adminEmail: OWNER, publicUrl: SITE, webRoot: null, secret: 's', limits: BIG, galleryDir: join(dir, 'g'), logDir: join(dir, 'l') }));
    expect(strikeCount(ctx, u.id)).toBe(0);
    expect((db.$client.prepare('SELECT banned FROM users WHERE id = ?').get(u.id) as { banned: number }).banned).toBe(0);
    expect((db.$client.prepare('SELECT COUNT(*) AS n FROM operating_sessions').get() as { n: number }).n).toBe(3); // old data kept
    await runReminders(ctx);
    expect((db.$client.prepare('SELECT banned FROM users WHERE id = ?').get(u.id) as { banned: number }).banned).toBe(0);
  });
});

describe('robustness', () => {
  it('oversize JSON on any route is a clean JSON 413 over a real socket; /api and /%61pi are JSON 404, not the SPA', async () => {
    const web = join(dir, 'web');
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>spa</title>');
    await app.close();
    await make({ webRoot: web });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const send = (path: string, body: Buffer | null, method = 'POST') =>
      new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, path, method, headers: body ? { 'content-type': 'application/json', 'content-length': body.length } : {} }, (res) => {
          let data = '';
          res.on('data', (c) => (data += c));
          res.on('end', () => resolve({ status: res.statusCode!, type: String(res.headers['content-type']), body: data }));
        });
        req.on('error', reject);
        if (body) req.end(body); else req.end();
      });
    const big = Buffer.alloc(3 * 1024 * 1024, 'a');
    for (const path of ['/api/auth/login', '/api/bookings', '/api/nothing-here']) {
      const r = await send(path, big);
      expect([r.status, JSON.parse(r.body).error], path).toEqual([413, 'payload_too_large']);
    }
    for (const path of ['/api', '/%61pi/nothing-here', '/%61pi', '/api/x']) {
      const r = await send(path, null, 'GET');
      expect([r.status, r.type.startsWith('application/json')], path).toEqual([404, true]);
    }
    expect((await send('/calendar', null, 'GET')).body).toContain('spa'); // real SPA routes still work
  });
  it('GET /api/bookings with an unknown station is a 400', async () => {
    expect((await app.inject({ url: '/api/bookings?station=NOPE' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/bookings?station=yt26yota' })).statusCode).toBe(200);
  });
});
