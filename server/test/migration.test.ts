/**
 * The live site runs a v5 database with real data. Every later migration must be non-destructive:
 * this builds a v5 database (bookings, logs, sessions, strikes, a ban ...), migrates a COPY of it and checks that
 * every row survived, the original file was not touched and the new rules work on the old data.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { validateConfig } from '../src/config';
import { MIGRATIONS } from '../src/db';
import { hashPassword, hashToken } from '../src/auth';
import { runReminders } from '../src/reminders';
import type { Ctx } from '../src/ctx';

const config = validateConfig({
  year: 2026, callsigns: ['YT26YOTA', 'YU26YOTA'], allowedPrefixes: ['YT', 'YU'], bands: ['20m', '40m'], modes: ['SSB', 'CW', 'FT8'],
  startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-31T23:59:59Z',
});
const NOW = Date.parse('2026-12-09T12:10:00Z');
const SECRET = 's3cret';
const PW = 'correct-horse-9';
const BIG = { authIpPerMin: 1e5, loginFailIpCallsign: 1e5, loginFailCallsign: 1e5, mailIpPer15m: 1e5, mailPerAddressPerHour: 1e5, apiWriteIpPerMin: 1e5 };
const TABLES = ['users', 'sessions', 'bookings', 'email_codes', 'gallery', 'logs', 'app_meta', 'operating_sessions', 'log_receipts', 'start_reminders'];
const ms = (iso: string) => Date.parse(iso);

let dir: string;
let v5: string;
let copy: string;
let app: FastifyInstance | null = null;

/** A database exactly as version 5 of the application would have left it. */
function seedV5(path: string) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  MIGRATIONS.slice(0, 5).forEach((sql, i) => {
    db.exec(sql);
    db.pragma(`user_version = ${i + 1}`);
  });
  const hash = hashPassword(PW);
  const user = db.prepare(
    "INSERT INTO users(id, callsign, password_hash, email, role, created_at, email_verified, legacy, lang, banned, first_name, last_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  user.run(1, 'admin', hash, null, 'admin', '2026-11-20T10:00:00.000Z', 1, 0, 'sr-Latn', 0, '', '');
  user.run(2, 'YU1AAA', hash, 'yu1aaa@example.org', 'user', '2026-12-01T10:00:00.000Z', 1, 0, 'hu', 0, 'Petar', 'Petrović');
  user.run(3, 'YU1BBB', hash, 'yu1bbb@example.org', 'user', '2026-12-01T11:00:00.000Z', 1, 0, 'en', 1, 'Ana', 'Ilić');
  user.run(4, 'YU1OLD', hash, null, 'user', '2026-11-01T11:00:00.000Z', 0, 1, 'sr-Latn', 0, '', '');
  const exp = NOW + 20 * 24 * 3600_000;
  const sess = db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)');
  sess.run(hashToken('tok-admin', SECRET), 1, exp);
  sess.run(hashToken('tok-aaa', SECRET), 2, exp);
  const book = db.prepare(
    'INSERT INTO bookings(event_year, station_callsign, user_id, band, mode, slot_start_utc, created_at, note, by_admin) VALUES (?,?,?,?,?,?,?,?,?)',
  );
  const slots = (user: number, station: string, band: string, mode: string, from: string, n: number, note = '', byAdmin = 0) => {
    for (let i = 0; i < n; i++) book.run(2026, station, user, band, mode, new Date(ms(from) + i * 1800_000).toISOString().replace('.000Z', 'Z'), '2026-12-01T12:00:00.000Z', note, byAdmin);
  };
  slots(2, 'YT26YOTA', '20m', 'SSB', '2026-12-05T10:00:00Z', 4, 'portable');      // AAA, past, satisfied by a log
  slots(2, 'YT26YOTA', '20m', 'SSB', '2026-12-12T10:00:00Z', 4);                  // AAA, future
  slots(2, 'YU26YOTA', '40m', 'CW', '2026-12-13T08:00:00Z', 2);                   // AAA, future, other station
  slots(3, 'YT26YOTA', '40m', 'CW', '2026-12-02T10:00:00Z', 2);                   // BBB: three struck sessions
  slots(3, 'YT26YOTA', '40m', 'CW', '2026-12-03T10:00:00Z', 2);
  slots(3, 'YT26YOTA', '40m', 'CW', '2026-12-04T10:00:00Z', 2, '', 1);
  slots(4, 'YU26YOTA', '20m', 'SSB', '2026-12-20T10:00:00Z', 1);                  // legacy user
  db.prepare('INSERT INTO logs(user_id, station_callsign, note, filename, file, size, qso_count, forwarded, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(
    2, 'YT26YOTA', 'my log', 'a.adi', 'f'.repeat(32), 123, 4, 1, '2026-12-05T13:00:00.000Z',
  );
  db.prepare('INSERT INTO log_receipts(user_id, station_callsign, created_at) VALUES (?,?,?)').run(2, 'YT26YOTA', '2026-12-05T13:00:00.000Z');
  db.prepare('INSERT INTO gallery(file, thumb, width, height, sender, card_date, note, created_at) VALUES (?,?,?,?,?,?,?,?)').run('g'.repeat(32) + '.jpg', 'g'.repeat(32) + '_t.webp', 100, 80, 'DL1X', '2026-12-04', 'nice', '2026-12-06T10:00:00.000Z');
  db.prepare("INSERT INTO app_meta(key, value) VALUES ('reminders_since', ?)").run(String(ms('2026-12-01T00:00:00Z')));
  const ops = db.prepare('INSERT INTO operating_sessions(user_id, event_year, station_callsign, start_ms, end_ms, deadline_ms, stage, status, cleared) VALUES (?,?,?,?,?,?,?,?,?)');
  ops.run(2, 2026, 'YT26YOTA', ms('2026-12-05T10:00:00Z'), ms('2026-12-05T12:00:00Z'), ms('2026-12-07T12:00:00Z'), 1, 'satisfied', 0);
  ops.run(3, 2026, 'YT26YOTA', ms('2026-12-02T10:00:00Z'), ms('2026-12-02T11:00:00Z'), ms('2026-12-04T11:00:00Z'), 3, 'struck', 0);
  ops.run(3, 2026, 'YT26YOTA', ms('2026-12-03T10:00:00Z'), ms('2026-12-03T11:00:00Z'), ms('2026-12-05T11:00:00Z'), 3, 'struck', 0);
  ops.run(3, 2026, 'YT26YOTA', ms('2026-12-04T10:00:00Z'), ms('2026-12-04T11:00:00Z'), ms('2026-12-06T11:00:00Z'), 3, 'struck', 0);
  db.prepare('INSERT INTO start_reminders(user_id, station_callsign, start_ms) VALUES (?,?,?)').run(2, 'YT26YOTA', ms('2026-12-12T10:00:00Z'));
  db.prepare("INSERT INTO email_codes(user_id, purpose, code_hash, email, expires_at, attempts, created_at) VALUES (?,?,?,?,?,?,?)").run(2, 'reset', 'a'.repeat(64), 'yu1aaa@example.org', NOW + 1000, 0, NOW);
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
}

const dump = (path: string) => {
  const db = new Database(path, { readonly: true });
  const out: Record<string, unknown[]> = {};
  for (const t of TABLES) out[t] = db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all();
  db.close();
  return out;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yota-mig-'));
  v5 = join(dir, 'v5.sqlite');
  copy = join(dir, 'copy.sqlite');
  seedV5(v5);
  copyFileSync(v5, copy);
});
afterEach(async () => {
  await app?.close();
  app = null;
  rmSync(dir, { recursive: true, force: true });
});

async function open(): Promise<{ app: FastifyInstance; ctx: Ctx }> {
  const r = await buildApp({ config, dbPath: copy, now: () => NOW, adminEmail: 'owner@example.org', webRoot: null, secret: SECRET, limits: BIG, galleryDir: join(dir, 'g'), logDir: join(dir, 'l') });
  app = r.app;
  return r;
}

describe('migration v7 -> v8 (trusted devices)', () => {
  it('adds the table and keeps an open login challenge and every other row', async () => {
    const db = new Database(copy);
    db.pragma('foreign_keys = ON');
    MIGRATIONS.slice(5, 7).forEach((sql, i) => { db.exec(sql); db.pragma(`user_version = ${6 + i}`); });
    db.prepare('INSERT INTO login_challenges(user_id, token_hash, binder_hash, code_hash, email, created_at, code_sent_at, expires_at, attempts) VALUES (2,?,?,?,?,?,?,?,0)').run('t', 'b', 'c', 'yu1aaa@example.org', NOW, NOW, NOW + 600_000);
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    const before = dump(copy);
    const { app: a } = await open();
    await a.close();
    app = null;
    const probe = new Database(copy, { readonly: true });
    expect(probe.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    expect(probe.prepare('SELECT COUNT(*) AS n FROM login_challenges').get()).toEqual({ n: 1 });
    expect(probe.prepare('SELECT COUNT(*) AS n FROM trusted_devices').get()).toEqual({ n: 0 });
    probe.close();
    for (const t of TABLES) expect(dump(copy)[t], t).toEqual(before[t]);
  });
});

describe('migration v5 -> latest on a copy of real-looking data', () => {
  it('keeps every row of every table, leaves the original file alone and is idempotent', async () => {
    const before = dump(copy);
    expect(before.bookings.length).toBeGreaterThan(15);
    const { app: a } = await open();
    await a.close();
    app = null;
    const probe = new Database(copy, { readonly: true });
    expect(probe.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
    expect(probe.pragma('user_version', { simple: true })).toBeGreaterThanOrEqual(7);
    const indexes = (probe.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as { name: string }[]).map((i) => i.name);
    expect(indexes).not.toContain('uq_bookings_user_slot'); // v6 relaxed this rule
    expect(indexes).toContain('uq_bookings_resource'); // the hard backstop stays
    expect((probe.prepare("SELECT name FROM sqlite_master WHERE name IN ('login_challenges','trusted_devices')").all() as unknown[]).length).toBe(2);
    probe.close();
    const after = dump(copy);
    for (const t of TABLES) expect(after[t], t).toEqual(before[t]);
    const orig = new Database(v5, { readonly: true });
    expect(orig.pragma('user_version', { simple: true })).toBe(5);
    orig.close();
    // a second start changes nothing and does not fail
    const again = await open();
    await again.app.close();
    app = null;
    expect(dump(copy)).toEqual(after);
  });

  it('old sessions, public data, strikes and the ban are intact and the old data follows the new rules', async () => {
    const { app: a, ctx } = await open();
    const aaa = { cookie: 'yota_sid=tok-aaa' };
    const admin = { cookie: 'yota_sid=tok-admin' };
    // the 30-day sessions issued before the upgrade still work
    expect((await a.inject({ url: '/api/me', headers: aaa })).json().user).toMatchObject({ callsign: 'YU1AAA', firstName: 'Petar', lang: 'hu' });
    const all = (await a.inject({ url: '/api/bookings' })).json().bookings as { callsign: string; station: string; mode: string; note: string }[];
    expect(all).toHaveLength(4 + 4 + 2 + 2 + 2 + 2 + 1);
    expect(all.filter((b) => b.note === 'portable')).toHaveLength(4);
    const users = (await a.inject({ url: '/api/admin/users', headers: admin })).json().users as { callsign: string; banned: boolean; strikes: number; blocks: number }[];
    expect(users.find((u) => u.callsign === 'YU1BBB')).toMatchObject({ banned: true, strikes: 3, blocks: 6 });
    expect(users.find((u) => u.callsign === 'YU1AAA')).toMatchObject({ banned: false, strikes: 0, blocks: 10 });
    // the reminder scheduler leaves the settled sessions alone: no new strikes, no ban emails, no reminders
    await runReminders(ctx);
    expect(ctx.mailer.outbox.filter((m) => ['reminder', 'strike', 'ban', 'ban-admin'].includes(m.kind ?? ''))).toHaveLength(0);
    expect(ctx.db.$client.prepare('SELECT status, cleared, stage FROM operating_sessions ORDER BY id').all()).toEqual([
      { status: 'satisfied', cleared: 0, stage: 1 }, { status: 'struck', cleared: 0, stage: 3 }, { status: 'struck', cleared: 0, stage: 3 }, { status: 'struck', cleared: 0, stage: 3 },
    ]);
    // new rule on old data: another MODE in a slot AAA already holds on the same station and band is accepted ...
    const base = { station: 'YT26YOTA', band: '20m', start: '2026-12-12T10:00:00Z', end: '2026-12-12T11:00:00Z' };
    const more = await a.inject({ method: 'POST', url: '/api/bookings', headers: aaa, payload: { ...base, modes: ['CW', 'FT8'] } });
    expect(more.statusCode, more.body).toBe(201);
    expect(more.json().bookings).toHaveLength(4); // 2 blocks x 2 modes
    // ... the same mode again or the other station at that time is still refused; another band on the same station is fine now
    expect((await a.inject({ method: 'POST', url: '/api/bookings', headers: aaa, payload: { ...base, mode: 'SSB' } })).json().error).toBe('conflict_slot');
    expect((await a.inject({ method: 'POST', url: '/api/bookings', headers: aaa, payload: { ...base, band: '40m', mode: 'FT8' } })).statusCode).toBe(201);
    expect((await a.inject({ method: 'POST', url: '/api/bookings', headers: aaa, payload: { ...base, station: 'YU26YOTA', mode: 'FT8' } })).json().error).toBe('conflict_self');
    // the banned user cannot book; the legacy user (no verified email) still logs in with the password alone
    const bbb = await a.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1BBB', password: PW } });
    expect(bbb.json().needsCode).toBe(true);
    const old = await a.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1OLD', password: PW } });
    expect(old.json().user).toMatchObject({ callsign: 'YU1OLD', emailVerified: false });
    expect(old.cookies.some((c) => c.name === 'yota_sid')).toBe(true);
  });
});
