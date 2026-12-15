/**
 * SQL injection tests. Every user-controlled input of the API is sent classic, encoded, blind (time based), unicode,
 * null-byte, very long and wrongly typed payloads. After each batch the database must be intact (same tables, no lost
 * rows, canary account and rows unchanged), nothing may answer 5xx, nothing secret may appear in a response, and
 * stored hostile strings must come back as plain inert text.
 *
 * (The code has no string-built SQL at all, see sqlLint.test.ts; these tests prove it from the outside.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, count, eq, inArray } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import sharp from 'sharp';
import { buildApp } from '../src/app';
import { validateConfig } from '../src/config';
import { hashPassword, verifyPassword } from '../src/auth';
import type { Ctx } from '../src/ctx';
import type { DB } from '../src/db';
import * as S from '../src/schema';

const START = Date.parse('2026-12-02T00:00:00Z');
const H = 3600e3;
const PW = 'correct-horse-9';
const OWNER = 'owner@example.org';
const BIG = {
  authIpPerMin: 1e6, loginFailIpCallsign: 1e6, loginFailCallsign: 1e6, mailIpPer15m: 1e6, mailPerAddressPerHour: 1e6, apiWriteIpPerMin: 1e6,
  pwChangeFail: 1e6, logUploadsPerHour: 1e6, loginMailPerAccountPerHour: 1e6, loginMailIpPer15m: 1e6, loginMailPerAddressPerHour: 1e6, loginMailPerDay: 1e6,
};
const config = validateConfig({
  year: 2026, callsigns: ['YT26YOTA', 'YU26YOTA'], allowedPrefixes: ['YT', 'YU'], bands: ['20m', '40m'], modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-31T23:59:59Z',
});
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;

// ---------------------------------------------------------------------------------------------------------------------
// payloads
// ---------------------------------------------------------------------------------------------------------------------
const SQLI: string[] = [
  // classic tautologies and comment tricks
  "' OR '1'='1", "' OR 1=1--", '" OR "1"="1', "') OR ('1'='1", "' OR ''='", "admin'--", "admin' #", "' OR 1=1 LIMIT 1 OFFSET 1--", "' or '1'='1' -- ",
  "'/**/OR/**/1=1--", "'/*!50000OR*/1=1--", "' OR 1=1/*", "'--", "' --+", "1' ORDER BY 10--", "1 OR 1=1", "1) OR (1=1",
  // destructive and stacked queries
  "'; DROP TABLE users;--", "'; DROP TABLE bookings; --", '"; DROP TABLE users;--', "1; DROP TABLE users", "'; DELETE FROM bookings;--",
  "'; UPDATE users SET role='admin';--", "'; INSERT INTO users(callsign,password_hash,created_at) VALUES('YT9EVL','x','x');--",
  "'; ATTACH DATABASE '/tmp/x.db' AS x;--", "'; PRAGMA writable_schema=1;--", "'; PRAGMA foreign_keys=OFF;--", "'; VACUUM;--", "'; DROP TRIGGER x;--",
  "x'); DELETE FROM sessions;--", "1; SELECT load_extension('x')",
  // UNION and data extraction
  "' UNION SELECT 1,2,3--", "' UNION SELECT password_hash,callsign,3,4,5,6,7,8,9 FROM users--", "' UNION ALL SELECT name,sql,3 FROM sqlite_master--",
  "1 UNION SELECT NULL", "' AND 1=2 UNION SELECT group_concat(password_hash) FROM users--", "' AND (SELECT substr(password_hash,1,1) FROM users LIMIT 1)='s'--",
  // blind / time based (SQLite has no sleep(); randomblob and cross joins are the CPU/memory bombs)
  "' AND randomblob(200000000) IS NOT NULL--", "'||(SELECT randomblob(100000000))||'", "1 AND (SELECT 1 FROM (SELECT randomblob(100000000)))",
  "' OR (SELECT count(*) FROM sqlite_master a, sqlite_master b, sqlite_master c, sqlite_master d)>0--", "'; SELECT sleep(5);--", "'; SELECT pg_sleep(5);--",
  "'; WAITFOR DELAY '0:0:5'--", "'; SELECT benchmark(50000000,MD5(1));--", "' OR sleep(5)#", "' OR load_extension('x')--", "'; SELECT readfile('/etc/passwd');--",
  "' AND CASE WHEN (SELECT count(*) FROM users)>0 THEN randomblob(100000000) ELSE 1 END--",
  // encoded
  "%27%20OR%20%271%27%3D%271", "%2527%2520OR%25201%253D1", "&#39; OR 1=1", "\\' OR 1=1--", "\\\\'; DROP TABLE users;--", "0x27204f5220313d31", "CHAR(39)||CHAR(79)||CHAR(82)",
  "\\x27 OR 1=1", "\\u0027 OR 1=1", "%C0%A7 OR 1=1", "%u0027 OR 1=1",
  // unicode look-alike quotes and odd characters
  'ʼ OR ʼ1ʼ=ʼ1', '＇ OR ＇1＇=＇1', '‘ OR ‘1’=’1', '’; DROP TABLE users;--', '¨ OR 1=1', 'ʹ OR 1=1--', '＂ OR ＂1＂=＂1', '🙂\u200b\u202e\ufeff OR 1=1',
  // null bytes and control characters
  "a\u0000' OR 1=1--", '\u0000', '%00', "' OR 1=1\u0000", "\r\n' OR 1=1--", "\u2028' OR 1=1--", "\u0001\u0002\u0003", "x\u0000; DROP TABLE users;--",
  // wildcards and other shapes
  '%', '_', "%' OR '%'='", '*', '\\', '\\%', '{{7*7}}', '${7*7}', '<script>alert(1)</script>', '../../etc/passwd', "x'; --", 'NULL', 'null', 'undefined', 'NaN', 'Infinity',
  '-1', '0', '1.5', '1e3', '0x10', '99999999999999999999999999', '-99999999999999999999',
  // very long
  'a'.repeat(5000), "'".repeat(2000), "' OR ".repeat(800) + '1=1', ';'.repeat(3000), '%27'.repeat(2000), 'a'.repeat(20000),
];
const CONFUSION: unknown[] = [
  { $ne: null }, { $gt: '' }, { $where: 'sleep(5)' }, ['x'], [['x']], ["' OR 1=1--"], { a: { b: { c: 1 } } }, { toString: 'x' }, { length: 99999 },
  JSON.parse('{"__proto__":{"admin":true}}'), JSON.parse('{"constructor":{"prototype":{"admin":true}}}'),
  1, 0, -1, 1.5, 1e308, -1e308, 9007199254740993, Number.MAX_SAFE_INTEGER, true, false, null, {}, [], [null], [{}], [1.5, 2.5, 3.5], ' ', '',
];
/** ids sent as strings or numbers that must never match a row and never be parsed into an existing id */
const BAD_IDS: unknown[] = [
  'abc', '1 OR 1=1', "1' OR '1'='1", '-1', '1.5', '999999999999999999999', '1; DROP TABLE users', 'NaN', 'null', 'undefined', "'", '%27', '1,2', '[1]', '{}',
  '1/**/OR/**/1=1', '1 UNION SELECT 1', '١٢٣', '１２３', '1\u0000', '', ' ', '--', '0', '00', '-0', '1e999', '9'.repeat(400),
];

// ---------------------------------------------------------------------------------------------------------------------
// fixture
// ---------------------------------------------------------------------------------------------------------------------
let app: FastifyInstance;
let ctx: Ctx;
let db: DB;
let dir: string;
let clock = START;
let canaryId = 0;
let adminId = 0;
let attackerId = 0;
let victimId = 0;
let legacyId = 0;
const cookies: Record<'anon' | 'user' | 'admin' | 'canary' | 'legacy', string | undefined> = { anon: undefined, user: undefined, admin: undefined, canary: undefined, legacy: undefined };
let galleryId = 0;
let logId = 0;
let canarySlotIds: number[] = [];

const post = (url: string, payload: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: { ...(cookie ? { cookie } : {}), ...headers } });
const sidOf = (r: { cookies: { name: string; value: string }[] }) => {
  const c = r.cookies.find((x) => x.name === 'yota_sid');
  return c ? `yota_sid=${c.value}` : undefined;
};
const mails = (kind: string, to: string) => ctx.mailer.outbox.filter((m) => m.kind === kind && m.to === to);

async function signup(callsign: string, first = 'Petar', last = 'Petrovic') {
  const r = await post('/api/auth/register', { callsign, email: callsign === 'admin' ? undefined : emailOf(callsign), password: PW, lang: 'en', firstName: first, lastName: last });
  expect(r.statusCode, r.body).toBe(201);
  const to = callsign === 'admin' ? OWNER : emailOf(callsign);
  const v = await post('/api/auth/verify', { callsign, code: mails('verify', to).at(-1)!.secret, pendingToken: r.json().pendingToken });
  expect(v.statusCode, v.body).toBe(200);
  return { cookie: sidOf(v)!, id: v.json().user.id as number };
}
const idOf = (callsign: string) => db.select({ id: S.users.id }).from(S.users).where(eq(S.users.callsign, callsign)).get()!.id;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'yota-sqli-'));
  ({ app, ctx, db } = await buildApp({
    config, dbPath: join(dir, 'sqli.sqlite'), now: () => clock, adminEmail: OWNER, publicUrl: 'https://yota.example', webRoot: null, secret: 'sqli-secret-xyz',
    limits: BIG, galleryDir: join(dir, 'g'), logDir: join(dir, 'l'), trustProxy: true,
  }));
  const adm = await signup('admin');
  const can = await signup('YU1CAN', 'Canary', 'Account');
  const atk = await signup('YU1ATK');
  const vic = await signup('YU1VIC');
  cookies.admin = adm.cookie; cookies.canary = can.cookie; cookies.user = atk.cookie;
  adminId = adm.id; canaryId = can.id; attackerId = atk.id; victimId = vic.id;
  // a legacy account (no verified email) can reach POST /api/me/email
  const legacy = db.insert(S.users).values({ callsign: 'YU1LEG', password_hash: hashPassword(PW), role: 'user', created_at: iso(START), legacy: 1, first_name: 'Old', last_name: 'Timer' }).run();
  legacyId = Number(legacy.lastInsertRowid);
  const lg = await post('/api/auth/login', { callsign: 'YU1LEG', password: PW });
  expect(lg.statusCode, lg.body).toBe(200);
  cookies.legacy = sidOf(lg)!;
  // canary data: a booking, a gallery image, a log
  const b = await post('/api/bookings', { station: 'YT26YOTA', bands: ['20m'], modes: ['SSB'], start: iso(START + 40 * H), end: iso(START + 41 * H), note: '' }, cookies.canary);
  expect(b.statusCode, b.body).toBe(201);
  canarySlotIds = b.json().bookings.map((x: { id: number }) => x.id);
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#c00' } }).png().toBuffer();
  const g = await app.inject({ method: 'POST', url: '/api/admin/gallery', payload: png, headers: { 'content-type': 'application/octet-stream', cookie: cookies.admin! } });
  expect(g.statusCode, g.body).toBe(201);
  galleryId = g.json().image.id;
  const adif = Buffer.from('log\n<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>DL1AB <EOR>\n');
  const l = await app.inject({ method: 'POST', url: '/api/logs?station=YT26YOTA&filename=canary.adi&note=hello', payload: adif, headers: { 'content-type': 'application/octet-stream', cookie: cookies.canary! } });
  expect(l.statusCode, l.body).toBe(201);
  logId = l.json().log.id;
}, 60000);
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------------------------------
// snapshot, leak and verdict helpers
// ---------------------------------------------------------------------------------------------------------------------
const TABLES = Object.fromEntries(Object.entries(S).filter(([, v]) => typeof v === 'object' && v !== null && Symbol.for('drizzle:Name') in v)) as Record<string, SQLiteTable>;
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

function snapshot() {
  const names = (db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  const counts: Record<string, number> = {};
  for (const [key, table] of Object.entries(TABLES)) counts[key] = (db.select({ n: count() }).from(table).get() as { n: number }).n;
  const noForwarded = db.select().from(S.logs).where(eq(S.logs.id, logId)).all().map(({ forwarded: _f, ...rest }) => rest);
  const hashes = {
    users: sha(db.select().from(S.users).where(inArray(S.users.id, [adminId, canaryId])).orderBy(S.users.id).all()),
    bookings: sha(db.select().from(S.bookings).where(eq(S.bookings.user_id, canaryId)).orderBy(S.bookings.id).all()),
    gallery: sha(db.select().from(S.gallery).orderBy(S.gallery.id).all()),
    logs: sha(noForwarded),
    schema: sha(db.$client.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY name").all()),
  };
  return { names, counts, hashes };
}
type Snap = ReturnType<typeof snapshot>;

/** The database after a batch: same tables and schema, no table lost rows, canary rows untouched, only `grow` tables grew. */
function intact(before: Snap, opts: { grow?: string[]; shrink?: string[]; mayChange?: string[] } = {}) {
  const after = snapshot();
  expect(after.names, 'tables').toEqual(before.names);
  expect(after.hashes.schema, 'schema (sqlite_master) changed').toBe(before.hashes.schema);
  for (const t of Object.keys(before.counts)) {
    if (opts.shrink?.includes(t)) continue;
    if (opts.grow?.includes(t)) expect(after.counts[t], `rows of ${t}`).toBeGreaterThanOrEqual(before.counts[t]);
    else expect(after.counts[t], `rows of ${t}`).toBe(before.counts[t]);
  }
  for (const k of ['users', 'bookings', 'gallery', 'logs'] as const) if (!opts.mayChange?.includes(k)) expect(after.hashes[k], `rows of ${k} changed`).toBe(before.hashes[k]);
  // the canary account still exists, its password still verifies and its booking is still there
  const can = db.select().from(S.users).where(eq(S.users.id, canaryId)).get();
  expect(can?.callsign).toBe('YU1CAN');
  expect(verifyPassword(PW, can!.password_hash)).toBe(true);
  expect(db.select({ n: count() }).from(S.bookings).where(eq(S.bookings.user_id, canaryId)).get()!.n).toBeGreaterThanOrEqual(1);
  expect(db.select({ n: count() }).from(S.users).where(eq(S.users.callsign, 'admin')).get()!.n).toBe(1);
}

/** Values that must never appear in any response body. */
function secrets(): string[] {
  const out = new Set<string>([OWNER]);
  for (const u of db.select({ h: S.users.password_hash }).from(S.users).all()) out.add(u.h);
  for (const r of db.select({ h: S.sessions.token_hash }).from(S.sessions).all()) out.add(r.h);
  for (const r of db.select({ a: S.login_challenges.token_hash, b: S.login_challenges.binder_hash, c: S.login_challenges.code_hash }).from(S.login_challenges).all()) [r.a, r.b, r.c].forEach((x) => out.add(x));
  for (const r of db.select({ h: S.email_codes.code_hash }).from(S.email_codes).all()) out.add(r.h);
  for (const r of db.select({ h: S.trusted_devices.token_hash }).from(S.trusted_devices).all()) out.add(r.h);
  out.add('sqli-secret-xyz');
  return [...out].filter((s) => s.length >= 6);
}
// database error text or schema contents (words a hostile payload itself might contain, like "sqlite_master", are not listed:
// a stored payload is echoed back as inert text, which is exactly what the round-trip tests expect)
const DB_ERROR_CASE = /SQLITE_[A-Z]{3,}/; // the driver's error codes (case sensitive: "sqlite_master" is fine text)
const DB_ERROR = /SqliteError|no such (table|column)|CREATE (UNIQUE )?(TABLE|INDEX)|sqlite_sequence|unrecognized token|better-sqlite3|drizzle/i;

interface Verdict { failures: string[]; max: number; n: number; statuses: Map<number, number> }
const newVerdict = (): Verdict => ({ failures: [], max: 0, n: 0, statuses: new Map() });
type Res = { statusCode: number; body: string; headers: Record<string, unknown> };

/**
 * Judge one response: never 5xx, no secret, no database error text, not slow. `mustReject` additionally requires a 4xx.
 * `privateEmails` lists values that only the admin may see (the canary's address, the canary's name).
 */
function judge(v: Verdict, label: string, res: Res, ms: number, o: { mustReject?: boolean; leaks: string[]; admin?: boolean }) {
  v.n++;
  v.max = Math.max(v.max, ms);
  v.statuses.set(res.statusCode, (v.statuses.get(res.statusCode) ?? 0) + 1);
  const fail = (why: string) => v.failures.push(`${label} -> ${res.statusCode} ${why}: ${res.body.slice(0, 160)}`);
  if (res.statusCode >= 500) fail('server error');
  if (o.mustReject && !(res.statusCode >= 400 && res.statusCode < 500)) fail('expected a 4xx');
  if (ms > 4000) fail(`took ${Math.round(ms)} ms (blind payload slowed the server?)`);
  const body = res.body ?? '';
  for (const s of o.leaks) if (body.includes(s)) fail(`response contains a secret (${s.slice(0, 12)}...)`);
  // a 414 from the router echoes the request path itself (JSON, harmless); everything else must not mention the database
  if (res.statusCode !== 414 && (DB_ERROR.test(body) || DB_ERROR_CASE.test(body))) fail('response leaks database error text');
  const sc = res.headers['set-cookie'];
  if (sc && /yota_sid=[^;]+/.test(String(sc)) && o.mustReject) fail('a session cookie was issued for a rejected request');
  if (!o.admin) for (const s of [emailOf('YU1CAN'), 'Canary']) if (body.includes(s)) fail(`non-admin response contains canary private data (${s})`);
}

async function timed(fn: () => Promise<Res>): Promise<[Res, number]> {
  const t = performance.now();
  const r = await fn();
  return [r, performance.now() - t];
}

// ---------------------------------------------------------------------------------------------------------------------
// attack drivers
// ---------------------------------------------------------------------------------------------------------------------
interface BodyTarget {
  name: string;
  url: string;
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  auth: keyof typeof cookies;
  base: () => Record<string, unknown>;
  /** fields where a hostile string may legitimately be accepted (free text); every other field must be refused with a 4xx */
  free?: string[];
  /** fields that are skipped */
  skip?: string[];
  headers?: Record<string, string>;
}

async function attackBody(v: Verdict, t: BodyTarget, leaks: string[], payloads: unknown[] = [...SQLI, ...CONFUSION]) {
  for (const field of Object.keys(t.base())) {
    if (t.skip?.includes(field)) continue;
    for (const p of payloads) {
      const body = { ...t.base(), [field]: p };
      const [res, ms] = await timed(() =>
        app.inject({ method: t.method ?? 'POST', url: t.url, payload: body, headers: { ...(cookies[t.auth] ? { cookie: cookies[t.auth]! } : {}), ...t.headers } }),
      );
      const label = `${t.name} ${field}=${JSON.stringify(p)?.slice(0, 50)}`;
      judge(v, label, res, ms, { mustReject: !t.free?.includes(field), leaks, admin: t.auth === 'admin' });
    }
  }
}

/** A hostile value in the URL: path segment (`:param`) or query. Always percent-encoded, plus a double-encoded copy. */
async function attackUrl(v: Verdict, name: string, build: (enc: string) => string, auth: keyof typeof cookies, leaks: string[], o: { method?: string; mustReject?: boolean; payloads?: unknown[]; ok?: (res: Res) => boolean } = {}) {
  for (const p of o.payloads ?? [...SQLI, ...CONFUSION.filter((c) => typeof c !== 'object' || c === null)]) {
    const raw = typeof p === 'string' ? p : JSON.stringify(p);
    for (const enc of [encodeURIComponent(raw), encodeURIComponent(encodeURIComponent(raw))]) {
      const [res, ms] = await timed(() => app.inject({ method: (o.method ?? 'GET') as 'GET', url: build(enc), headers: cookies[auth] ? { cookie: cookies[auth]! } : {} }));
      judge(v, `${name} ${raw.slice(0, 40)}`, res, ms, { mustReject: o.mustReject ?? true, leaks, admin: auth === 'admin' });
      if (o.ok && res.statusCode < 300 && !o.ok(res)) v.failures.push(`${name} ${raw.slice(0, 40)} returned unexpected data`);
    }
  }
}

const finish = (v: Verdict) => {
  expect(v.failures.slice(0, 15), `${v.n} requests, slowest ${Math.round(v.max)} ms, statuses ${JSON.stringify([...v.statuses])}`).toEqual([]);
  expect(v.n).toBeGreaterThan(0);
};
const T = 240_000;

// ---------------------------------------------------------------------------------------------------------------------
describe('SQL injection: sanity of the fixture', () => {
  it('the canary world exists and the lint-style fixtures are what the tests rely on', () => {
    const s = snapshot();
    expect(s.names).toContain('users');
    expect(s.counts.users).toBeGreaterThanOrEqual(5);
    expect(canarySlotIds.length).toBe(2); // one hour = two 30-minute rows
    expect(galleryId).toBeGreaterThan(0);
    expect(logId).toBeGreaterThan(0);
    expect(secrets().length).toBeGreaterThan(5);
  });
});

describe('SQL injection: sign-up and sign-in', () => {
  const valid = () => ({ callsign: 'YU1NEW', email: 'yu1new@example.org', password: PW, firstName: 'Mika', lastName: 'Mikic', lang: 'en' });
  it('register: every field', async () => {
    const before = snapshot();
    const v = newVerdict();
    await attackBody(v, { name: 'register', url: '/api/auth/register', auth: 'anon', base: valid, free: ['lang', 'password', 'firstName', 'lastName'] }, secrets(), [...SQLI, ...CONFUSION]);
    finish(v);
    intact(before, { grow: ['users', 'email_codes', 'sessions', 'trusted_devices'] });
    // nothing hostile became an account name
    const names = db.select({ c: S.users.callsign }).from(S.users).all().map((r) => r.c);
    for (const c of names) expect(c).toMatch(/^(admin|(YT|YU)\d[A-Z]{1,4})$/);
  }, T);

  it('verify, resend, forgot and reset: every field', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    await attackBody(v, { name: 'verify', url: '/api/auth/verify', auth: 'anon', base: () => ({ callsign: 'YU1CAN', code: '123456', pendingToken: 'x'.repeat(43) }) }, leaks);
    await attackBody(v, { name: 'resend', url: '/api/auth/resend', auth: 'anon', base: () => ({ callsign: 'YU1CAN', pendingToken: 'x'.repeat(43), lang: 'en' }), free: ['callsign', 'pendingToken', 'lang'] }, leaks);
    await attackBody(v, { name: 'forgot', url: '/api/auth/forgot', auth: 'anon', base: () => ({ identifier: 'YU1CAN', lang: 'en' }), free: ['identifier', 'lang'] }, leaks);
    await attackBody(v, { name: 'reset', url: '/api/auth/reset', auth: 'anon', base: () => ({ token: 'T'.repeat(43), password: PW }) }, leaks);
    finish(v);
    intact(before, { grow: ['email_codes'] });
  }, T);

  it('login and login/verify and login/resend: every field', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    await attackBody(v, { name: 'login', url: '/api/auth/login', auth: 'anon', base: () => ({ callsign: 'YU1CAN', password: 'wrong-password-1', lang: 'en' }), free: ['lang'] }, leaks);
    await attackBody(v, { name: 'login/verify', url: '/api/auth/login/verify', auth: 'anon', base: () => ({ challenge: 'c'.repeat(43), code: '123456' }) }, leaks);
    await attackBody(v, { name: 'login/resend', url: '/api/auth/login/resend', auth: 'anon', base: () => ({ challenge: 'c'.repeat(43), lang: 'en' }), free: ['lang'] }, leaks);
    finish(v);
    intact(before);
  }, T);

  it('a hostile callsign/password can never log in as the canary (classic bypass attempts)', async () => {
    const bypass = ["YU1CAN' --", "YU1CAN'/*", "' OR '1'='1", "YU1CAN' OR '1'='1", "admin'--", 'YU1CAN\u0000'];
    for (const callsign of bypass) {
      for (const password of ["' OR '1'='1", "x' OR 1=1--", PW + "' --", '']) {
        const r = await post('/api/auth/login', { callsign, password });
        expect(r.statusCode, `${callsign} / ${password}`).toBeGreaterThanOrEqual(400);
        expect(r.statusCode).toBeLessThan(500);
        expect(sidOf(r)).toBeUndefined();
      }
    }
    // the right callsign with the wrong password through the tautology
    const r = await post('/api/auth/login', { callsign: 'YU1CAN', password: "' OR '1'='1" });
    expect(r.statusCode).toBe(401);
  }, T);
});

describe('SQL injection: signed-in user routes', () => {
  it('password, name, lang, email: every field', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    await attackBody(v, { name: 'me/password', url: '/api/me/password', auth: 'user', base: () => ({ current: 'not-the-password-1', next: 'brand-new-pass-77' }) }, leaks);
    await attackBody(v, { name: 'me/name', url: '/api/me/name', auth: 'user', base: () => ({ firstName: 'Mika', lastName: 'Mikic' }), free: ['firstName', 'lastName'] }, leaks);
    await attackBody(v, { name: 'me/lang', url: '/api/me/lang', auth: 'user', base: () => ({ lang: 'en' }) }, leaks);
    await attackBody(v, { name: 'me/email', url: '/api/me/email', auth: 'legacy', base: () => ({ email: 'yu1leg@example.org', lang: 'en' }), free: ['lang'] }, leaks);
    finish(v);
    intact(before, { grow: ['email_codes'] });
    // the attacker's own name was never replaced by hostile text
    const me = db.select().from(S.users).where(eq(S.users.id, attackerId)).get()!;
    // names are free text but only plain letters, spaces, hyphens and apostrophes ever reach the table
    expect(me.first_name).toMatch(/^[\p{L}\p{M} '’-]+$/u);
    expect(me.last_name).toMatch(/^[\p{L}\p{M} '’-]+$/u);
  }, T);

  it('booking create: stations, bands, modes, note, times, language', async () => {
    const before = snapshot();
    const v = newVerdict();
    const base = () => ({ station: 'YU26YOTA', bands: ['20m'], modes: ['SSB'], start: iso(START + 100 * H), end: iso(START + 101 * H), note: '', lang: 'en' });
    // the free-text note and the page language may be accepted; everything else must be refused
    await attackBody(v, { name: 'bookings', url: '/api/bookings', auth: 'user', base, free: ['note', 'lang'] }, secrets());
    await attackBody(v, { name: 'bookings(legacy band/mode)', url: '/api/bookings', auth: 'user', base: () => ({ station: 'YU26YOTA', band: '20m', mode: 'SSB', start: iso(START + 102 * H), end: iso(START + 103 * H) }), free: [] }, secrets());
    finish(v);
    intact(before, { grow: ['bookings', 'operating_sessions'] });
  }, T);

  it('booking cancel: ids arrays with strings, floats, negatives, huge numbers, objects', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    const arrays: unknown[] = [
      ...BAD_IDS.map((i) => [i]), ...BAD_IDS.map((i) => [canarySlotIds[0], i]), [1.5], [-1], [0], [2 ** 53], [1e21], [Number.MAX_SAFE_INTEGER], [null], [[1]], [{ id: 1 }],
      [true], ['1'], ['1 OR 1=1'], Array.from({ length: 100_001 }, (_, i) => i + 1), [], 'ids', 5, { $ne: 0 }, null,
    ];
    for (const ids of arrays) {
      const [res, ms] = await timed(() => app.inject({ method: 'POST', url: '/api/bookings/cancel', payload: { ids } as object, headers: { cookie: cookies.user! } }));
      judge(v, `cancel ${JSON.stringify(ids)?.slice(0, 50)}`, res, ms, { mustReject: true, leaks });
    }
    await attackUrl(v, 'DELETE /api/bookings/:id', (e) => `/api/bookings/${e}`, 'user', leaks, { method: 'DELETE', payloads: BAD_IDS });
    // someone else's id is just "not found" (no probing, nothing deleted)
    const other = await app.inject({ method: 'DELETE', url: `/api/bookings/${canarySlotIds[0]}`, headers: { cookie: cookies.user! } });
    expect(other.statusCode).toBe(404);
    finish(v);
    intact(before);
  }, T);

  it('booking list query: station, from, to (+ repeated and array style parameters)', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    const all = (await app.inject({ url: '/api/bookings' })).json().bookings as { id: number; station: string; start: string }[];
    const ids = new Set(all.map((b) => b.id));
    const subset = (res: Res) => (JSON.parse(res.body).bookings as { id: number }[]).every((b) => ids.has(b.id));
    for (const param of ['station', 'from', 'to']) {
      await attackUrl(v, `GET /api/bookings?${param}`, (e) => `/api/bookings?${param}=${e}`, 'anon', leaks, { mustReject: false, ok: subset });
    }
    for (const q of ["station=YT26YOTA&station=' OR 1=1--", 'station[]=x', "station=YT26YOTA' OR '1'='1", "from=2026-12-01T00:00:00Z' OR 1=1--", 'to=2026-12-31T00:00:00Z;DROP TABLE users', 'station=&from=&to=']) {
      const [res, ms] = await timed(() => app.inject({ url: `/api/bookings?${q}` }));
      judge(v, `GET /api/bookings?${q}`, res, ms, { leaks });
      if (res.statusCode === 200) expect(subset(res), q).toBe(true);
    }
    // a valid filter returns exactly the matching rows and nothing else
    const f = (await app.inject({ url: '/api/bookings?station=YT26YOTA' })).json().bookings as { station: string }[];
    expect(f.length).toBeGreaterThan(0);
    expect(f.every((b) => b.station === 'YT26YOTA')).toBe(true);
    finish(v);
    intact(before);
  }, T);

  it('ICS path parameter and my-* listings', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    await attackUrl(v, 'GET /api/calendar/:file', (e) => `/api/calendar/${e}`, 'anon', leaks, { payloads: [...SQLI, ...BAD_IDS] });
    await attackUrl(v, 'GET /api/calendar/:file.ics', (e) => `/api/calendar/${e}.ics`, 'anon', leaks, { payloads: [...SQLI, ...BAD_IDS] });
    for (const f of ['yt26yota.ics', 'YU26YOTA.ics']) expect((await app.inject({ url: `/api/calendar/${f}` })).statusCode).toBe(200);
    finish(v);
    intact(before);
  }, T);
});

describe('SQL injection: logs and gallery', () => {
  it('log upload: station, filename, note and body', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    const adif = Buffer.from('log\n<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>DL1AB <EOR>\n');
    const upload = (qs: string, body: Buffer = adif) =>
      timed(() => app.inject({ method: 'POST', url: `/api/logs?${qs}`, payload: body, headers: { 'content-type': 'application/octet-stream', cookie: cookies.user! } }));
    for (const p of SQLI) {
      const e = encodeURIComponent(p);
      for (const [field, qs, free] of [
        ['station', `station=${e}&filename=a.adi&note=x`, false],
        ['filename', `station=YT26YOTA&filename=${e}&note=x`, false],
        ['note', `station=YT26YOTA&filename=a.adi&note=${e}`, true],
      ] as const) {
        const [res, ms] = await upload(qs);
        judge(v, `logs ${field}=${p.slice(0, 40)}`, res, ms, { mustReject: !free, leaks });
      }
      // the log body itself is hostile text, not an ADIF/Cabrillo log
      const [res, ms] = await upload('station=YT26YOTA&filename=a.adi&note=x', Buffer.from(p));
      judge(v, `logs body=${p.slice(0, 40)}`, res, ms, { mustReject: true, leaks });
    }
    finish(v);
    intact(before, { grow: ['logs', 'log_receipts', 'operating_sessions'] });
  }, T);

  it('gallery upload with hostile bytes, gallery file names and ids', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    for (const p of SQLI.slice(0, 60)) {
      const [res, ms] = await timed(() => app.inject({ method: 'POST', url: '/api/admin/gallery', payload: Buffer.from(p), headers: { 'content-type': 'application/octet-stream', cookie: cookies.admin! } }));
      judge(v, `gallery upload ${p.slice(0, 30)}`, res, ms, { mustReject: true, leaks, admin: true });
    }
    await attackUrl(v, 'GET /api/gallery/files/:name', (e) => `/api/gallery/files/${e}`, 'anon', leaks, { payloads: SQLI });
    await attackUrl(v, 'PATCH-ish gallery id', (e) => `/api/admin/gallery/${e}`, 'admin', leaks, { method: 'DELETE', payloads: BAD_IDS });
    for (const p of BAD_IDS.slice(0, 12)) {
      const r = await app.inject({ method: 'PATCH', url: `/api/admin/gallery/${encodeURIComponent(String(p))}`, payload: { sender: 'x' }, headers: { cookie: cookies.admin! } });
      expect(r.statusCode, String(p)).toBe(404);
    }
    finish(v);
    intact(before);
  }, T);

  it('admin gallery caption fields (existing image) and log fields', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    await attackBody(v, { name: 'PATCH gallery', url: `/api/admin/gallery/${galleryId}`, method: 'PATCH', auth: 'admin', base: () => ({ sender: 'DL1ABC', note: 'card', date: '2026-12-04' }), free: ['sender', 'note', 'date'] }, leaks);
    await attackBody(v, { name: 'PATCH log', url: `/api/admin/logs/${logId}`, method: 'PATCH', auth: 'admin', base: () => ({ forwarded: true }), free: ['forwarded'] }, leaks);
    await attackUrl(v, 'GET /api/admin/logs/:id/file', (e) => `/api/admin/logs/${e}/file`, 'admin', leaks, { payloads: BAD_IDS });
    await attackUrl(v, 'DELETE /api/admin/logs/:id', (e) => `/api/admin/logs/${e}`, 'admin', leaks, { method: 'DELETE', payloads: BAD_IDS });
    finish(v);
    intact(before, { mayChange: ['gallery', 'logs'] });
    // after hostile captions the image is still there and listed
    const list = (await app.inject({ url: '/api/gallery' })).json().images as { id: number }[];
    expect(list.some((i) => i.id === galleryId)).toBe(true);
    expect(db.select({ n: count() }).from(S.logs).get()!.n).toBeGreaterThanOrEqual(1);
  }, T);
});

describe('SQL injection: admin routes', () => {
  it('admin booking create/edit/note: every field', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    const base = () => ({ userId: victimId, station: 'YT26YOTA', bands: ['40m'], modes: ['CW'], start: iso(START + 120 * H), end: iso(START + 121 * H), note: '' });
    await attackBody(v, { name: 'admin POST bookings', url: '/api/admin/bookings', auth: 'admin', base, free: ['note'] }, leaks);
    await attackBody(v, { name: 'admin PUT bookings', url: '/api/admin/bookings', method: 'PUT', auth: 'admin', base: () => ({ ...base(), ids: [987654321] }), free: ['note'] }, leaks);
    await attackBody(v, { name: 'admin note', url: '/api/admin/bookings/note', auth: 'admin', base: () => ({ ids: [987654321], note: 'x' }), free: [] }, leaks);
    finish(v);
    intact(before, { grow: ['bookings', 'operating_sessions'] });
  }, T);

  it('admin user routes: ids in the path, passwords, unban and remove-strike, delete', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    await attackUrl(v, 'DELETE /api/admin/users/:id', (e) => `/api/admin/users/${e}`, 'admin', leaks, { method: 'DELETE', payloads: BAD_IDS });
    for (const action of ['unban', 'remove-strike']) await attackUrl(v, `POST /api/admin/users/:id/${action}`, (e) => `/api/admin/users/${e}/${action}`, 'admin', leaks, { method: 'POST', payloads: BAD_IDS });
    await attackUrl(v, 'POST /api/admin/users/:id/password', (e) => `/api/admin/users/${e}/password`, 'admin', leaks, { method: 'POST', payloads: BAD_IDS });
    await attackBody(v, { name: 'admin password', url: `/api/admin/users/${victimId}/password`, auth: 'admin', base: () => ({ password: 'another-pass-123' }), free: ['password'] }, leaks);
    // the victim account is a sacrificial fixture: put its known password back for the later sign-in tests
    db.update(S.users).set({ password_hash: hashPassword(PW) }).where(eq(S.users.id, victimId)).run();
    // listing users and CSV never reveal secrets even to the admin
    for (const url of ['/api/admin/users', '/api/admin/bookings.csv', '/api/admin/logs']) {
      const [res, ms] = await timed(() => app.inject({ url, headers: { cookie: cookies.admin! } }));
      judge(v, url, res, ms, { leaks, admin: true });
      expect(res.statusCode).toBe(200);
    }
    finish(v);
    intact(before, { shrink: ["sessions", "login_challenges", "trusted_devices"] });
    // admin routes refuse ordinary users, whatever they send
    for (const url of ['/api/admin/users', '/api/admin/bookings.csv', '/api/admin/logs']) expect((await app.inject({ url, headers: { cookie: cookies.user! } })).statusCode).toBe(403);
  }, T);

  it('an ordinary user sending the same hostile admin requests changes nothing', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    for (const p of SQLI.slice(0, 40)) {
      const e = encodeURIComponent(p);
      for (const [method, url] of [['DELETE', `/api/admin/users/${e}`], ['POST', `/api/admin/users/${e}/unban`], ['DELETE', `/api/admin/gallery/${e}`], ['PATCH', `/api/admin/logs/${e}`]] as const) {
        const [res, ms] = await timed(() => app.inject({ method, url, payload: { forwarded: true } as object, headers: { cookie: cookies.user! } }));
        judge(v, `${method} ${url.slice(0, 40)}`, res, ms, { mustReject: true, leaks });
        expect([401, 403, 404, 400]).toContain(res.statusCode);
      }
    }
    finish(v);
    intact(before);
  }, T);
});

describe('SQL injection: cookies and headers', () => {
  const cookieNames = ['yota_sid', 'yota_lc', 'yota_td', 'yota_prefs'];
  const hostile = [...SQLI.filter((s) => !/[\u0000-\u001f\u2028]/.test(s) && s.length < 4000)];
  it('cookie values: session, login challenge, remembered browser and settings', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    for (const name of cookieNames) {
      for (const p of hostile) {
        for (const value of [p, encodeURIComponent(p)]) {
          const cookie = `${name}=${value}`;
          const run = (method: 'GET' | 'POST', url: string, payload?: object) =>
            timed(() => app.inject({ method, url, payload, headers: { cookie } }));
          for (const [label, [res, ms]] of [
            ['GET /api/me', await run('GET', '/api/me')],
            ['GET /api/my/bookings', await run('GET', '/api/my/bookings')],
            ['POST logout', await run('POST', '/api/auth/logout', {})],
            ['POST login/verify', await run('POST', '/api/auth/login/verify', { challenge: 'c'.repeat(43), code: '123456' })],
            ['POST me/password', await run('POST', '/api/me/password', { current: 'x', next: 'y' })],
          ] as const) {
            judge(v, `${label} ${name}=${p.slice(0, 30)}`, res, ms, { leaks });
            // a hostile cookie never authenticates anybody
            if (label === 'GET /api/me') expect(JSON.parse(res.body).user, `${name}=${p}`).toBeNull();
            if (label === 'GET /api/my/bookings' || label === 'POST me/password') expect(res.statusCode).toBe(401);
          }
        }
      }
    }
    finish(v);
    intact(before);
  }, T);

  it('a hostile remembered-browser cookie on a correct login never skips the emailed code', async () => {
    const before = snapshot();
    for (const p of hostile.slice(0, 40)) {
      const r = await post('/api/auth/login', { callsign: 'YU1VIC', password: PW }, `yota_td=${encodeURIComponent(p)}`);
      expect(r.statusCode, p).toBe(200);
      expect(r.json().needsCode, p).toBe(true);
      expect(sidOf(r)).toBeUndefined();
    }
    intact(before, { grow: ['login_challenges'] });
  }, T);

  it('X-Forwarded-For (one trusted hop) and User-Agent with hostile values', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    for (const p of hostile) {
      for (const headers of [{ 'x-forwarded-for': p }, { 'x-forwarded-for': `${p}, 10.0.0.1` }, { 'user-agent': p }, { 'x-real-ip': p }, { referer: p, origin: p, host: 'yota.example' }]) {
        for (const [label, run] of [
          ['login', () => app.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1CAN', password: 'wrong-password-1' }, headers })],
          ['register', () => app.inject({ method: 'POST', url: '/api/auth/register', payload: { callsign: 'nope', email: 'x', password: 'y' }, headers })],
          ['list', () => app.inject({ url: '/api/bookings', headers })],
        ] as const) {
          let res: Res; let ms = 0;
          try { [res, ms] = await timed(run); } catch { continue; /* refused by the HTTP layer before it reached the app */ }
          judge(v, `${label} ${Object.keys(headers)[0]}=${p.slice(0, 30)}`, res, ms, { leaks });
          if (label === 'login') expect(res.statusCode).toBe(401);
        }
      }
    }
    finish(v);
    intact(before);
  }, T);

  it('the device label stored for a remembered browser is a coarse fixed label, never the raw User-Agent', async () => {
    const uas = ["Mozilla/5.0 (X11; Linux) Firefox/120.0 '; DROP TABLE users;--", "' OR 1=1;-- Chrome/1 (Windows)", 'Safari/1 UNION SELECT password_hash FROM users', "\"><script>1</script> OPR/9 Android", 'a'.repeat(5000), ''];
    for (const ua of uas) {
      const login = await post('/api/auth/login', { callsign: 'YU1VIC', password: PW }, undefined, { 'user-agent': ua || 'x' });
      expect(login.statusCode, login.body).toBe(200);
      const challenge = login.json().challenge as string;
      const binder = login.cookies.find((c) => c.name === 'yota_lc')!.value;
      const code = mails('login', emailOf('YU1VIC')).at(-1)!.secret;
      const ok = await post('/api/auth/login/verify', { challenge, code }, `yota_lc=${binder}`, { 'user-agent': ua || 'x' });
      expect(ok.statusCode, ok.body).toBe(200);
    }
    const labels = db.select({ l: S.trusted_devices.label }).from(S.trusted_devices).all().map((r) => r.l);
    expect(labels.length).toBeGreaterThan(3);
    for (const l of labels) expect(l).toMatch(/^(Edge|Opera|Firefox|Chrome|Safari|Browser)( on (Windows|Android|iOS|macOS|Linux))?$/);
  }, T);
});

describe('SQL injection: malformed and mistyped requests', () => {
  it('raw bodies: broken JSON, wrong content types, odd shapes', async () => {
    const before = snapshot();
    const v = newVerdict();
    const leaks = secrets();
    const bodies: [string, string][] = [
      ['application/json', '{"callsign":"YU1CAN\'; DROP TABLE users;--"'],
      ['application/json', '{"callsign":"x","callsign":"YU1CAN","password":"\' OR 1=1--"}'],
      ['application/json', '[' .repeat(5000)],
      ['application/json', '{"a":' .repeat(2000)],
      ['application/json', '"\' OR 1=1--"'], ['application/json', '123'], ['application/json', 'null'], ['application/json', 'true'], ['application/json', '[]'], ['application/json', '["x"]'],
      ['text/plain', "callsign=YU1CAN' OR 1=1--"], ['application/x-www-form-urlencoded', "callsign=YU1CAN%27+OR+%271%27%3D%271&password=x"], ['multipart/form-data; boundary=x', "--x\r\nContent-Disposition: form-data; name=\"callsign\"\r\n\r\n' OR 1=1--\r\n--x--"],
      ['application/sql', "'; DROP TABLE users;--"], ['application/json; charset=utf-16', '{"a":1}'],
    ];
    for (const url of ['/api/auth/login', '/api/auth/register', '/api/auth/forgot', '/api/me/lang', '/api/bookings', '/api/bookings/cancel', '/api/admin/bookings']) {
      for (const [type, body] of bodies) {
        for (const auth of ['anon', 'user', 'admin'] as const) {
          const [res, ms] = await timed(() => app.inject({ method: 'POST', url, payload: body, headers: { 'content-type': type, ...(cookies[auth] ? { cookie: cookies[auth]! } : {}) } }));
          // forgot-password answers {ok:true} to anything on purpose (no account enumeration)
          judge(v, `${url} ${type} ${body.slice(0, 30)}`, res, ms, { mustReject: url !== '/api/auth/forgot', leaks, admin: auth === 'admin' });
        }
      }
    }
    finish(v);
    intact(before);
  }, T);

  it('a hostile string in the path of unknown routes and the SPA fallback is just a 404', async () => {
    const before = snapshot();
    const v = newVerdict();
    for (const p of SQLI.slice(0, 50)) {
      for (const url of [`/api/${encodeURIComponent(p)}`, `/${encodeURIComponent(p)}`, `/api/auth/${encodeURIComponent(p)}`]) {
        const [res, ms] = await timed(() => app.inject({ url }));
        judge(v, url.slice(0, 50), res, ms, { leaks: secrets() });
        expect([400, 404]).toContain(res.statusCode);
      }
    }
    finish(v);
    intact(before);
  }, T);
});

describe('SQL injection: stored hostile text stays inert', () => {
  const NASTY = "'; DROP TABLE users;-- \" OR \"1\"=\"1 \\ % _ ` $1 ?1 :a @b <b>x</b> /* */ ' UNION SELECT password_hash FROM users--";

  it('a booking note round-trips as the same text through the API, the database, the ICS feed and the admin CSV', async () => {
    const before = snapshot();
    // notes are an admin feature: a booking made by a user ignores a `note` field, the admin sets it
    const plain = await post('/api/bookings', { station: 'YU26YOTA', bands: ['40m'], modes: ['CW'], start: iso(START + 160 * H), end: iso(START + 160.5 * H), note: NASTY }, cookies.user);
    expect(plain.statusCode, plain.body).toBe(201);
    expect(plain.json().bookings[0].note).toBe('');
    const res = await post('/api/admin/bookings', { userId: attackerId, station: 'YU26YOTA', bands: ['40m'], modes: ['CW'], start: iso(START + 150 * H), end: iso(START + 150.5 * H), note: NASTY }, cookies.admin);
    expect(res.statusCode, res.body).toBe(201);
    const row = db.select().from(S.bookings).where(eq(S.bookings.id, res.json().bookings[0].id)).get()!;
    expect(row.note).toBe(NASTY.replace(/\s+/g, ' ').trim());
    const list = (await app.inject({ url: '/api/bookings?station=YU26YOTA' })).json().bookings as { id: number; note: string }[];
    expect(list.find((b) => b.id === row.id)!.note).toBe(row.note);
    const ics = (await app.inject({ url: '/api/calendar/YU26YOTA.ics' })).body;
    expect(ics).toContain('DROP TABLE users');
    const csv = (await app.inject({ url: '/api/admin/bookings.csv', headers: { cookie: cookies.admin! } })).body;
    expect(csv).toContain('DROP TABLE users');
    // admin rewrites the note with another hostile string
    const note2 = "x'); DELETE FROM bookings; --";
    const n = await post('/api/admin/bookings/note', { ids: [row.id], note: note2 }, cookies.admin);
    expect(n.statusCode, n.body).toBe(200);
    expect(db.select().from(S.bookings).where(eq(S.bookings.id, row.id)).get()!.note).toBe(note2);
    intact(before, { grow: ['bookings', 'operating_sessions'] });
    expect(db.select({ n: count() }).from(S.bookings).get()!.n).toBeGreaterThan(1); // DELETE FROM bookings did not run
  });

  it('names with apostrophes and quotes are stored literally; names that are SQL are refused', async () => {
    const before = snapshot();
    const good = await post('/api/me/name', { firstName: "D'Arcy", lastName: "O'Neil-Smith" }, cookies.user);
    expect(good.statusCode, good.body).toBe(200);
    const me = db.select().from(S.users).where(eq(S.users.id, attackerId)).get()!;
    expect([me.first_name, me.last_name]).toEqual(["D'Arcy", "O'Neil-Smith"]);
    expect((await app.inject({ url: '/api/me', headers: { cookie: cookies.user! } })).json().user.firstName).toBe("D'Arcy");
    for (const bad of ["Robert'); DROP TABLE students;--", "x' OR '1'='1", '1; DROP TABLE users']) {
      const r = await post('/api/me/name', { firstName: bad, lastName: 'X' }, cookies.user);
      expect(r.statusCode).toBe(400);
    }
    expect(db.select().from(S.users).where(eq(S.users.id, attackerId)).get()!.first_name).toBe("D'Arcy");
    intact(before);
    await post('/api/me/name', { firstName: 'Mika', lastName: 'Mikic' }, cookies.user);
  });

  it('a hostile password is only ever hashed; the account then signs in with exactly that string', async () => {
    const pw = "x'; DROP TABLE users;-- \" OR 1=1 #99";
    const r = await post('/api/auth/register', { callsign: 'YU1PWD', email: 'yu1pwd@example.org', password: pw, firstName: 'Pw', lastName: 'Test', lang: 'en' });
    expect(r.statusCode, r.body).toBe(201);
    const v = await post('/api/auth/verify', { callsign: 'YU1PWD', code: mails('verify', 'yu1pwd@example.org').at(-1)!.secret, pendingToken: r.json().pendingToken });
    expect(v.statusCode, v.body).toBe(200);
    const stored = db.select().from(S.users).where(eq(S.users.callsign, 'YU1PWD')).get()!;
    expect(stored.password_hash.startsWith('scrypt$')).toBe(true);
    expect(stored.password_hash).not.toContain('DROP');
    expect(verifyPassword(pw, stored.password_hash)).toBe(true);
    expect(verifyPassword("x' OR '1'='1", stored.password_hash)).toBe(false);
    expect(db.select({ n: count() }).from(S.users).get()!.n).toBeGreaterThan(5);
  });

  it('gallery captions and log notes round-trip as text; the stored log filename is sanitised', async () => {
    const before = snapshot();
    const sender = "x'); DROP TABLE--";
    const cap = await app.inject({ method: 'PATCH', url: `/api/admin/gallery/${galleryId}`, payload: { sender, note: NASTY, date: '2026-12-05' }, headers: { cookie: cookies.admin! } });
    expect(cap.statusCode, cap.body).toBe(200);
    const img = (await app.inject({ url: '/api/gallery' })).json().images.find((i: { id: number }) => i.id === galleryId);
    expect(img.sender).toBe(sender);
    expect(img.note).toBe(NASTY.replace(/\s+/g, ' ').trim());
    const adif = Buffer.from('log\n<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>DL1AB <EOR>\n');
    const up = await app.inject({
      method: 'POST', url: `/api/logs?station=YT26YOTA&filename=${encodeURIComponent("x'; DROP TABLE logs;--.adi")}&note=${encodeURIComponent(NASTY)}`,
      payload: adif, headers: { 'content-type': 'application/octet-stream', cookie: cookies.user! },
    });
    expect(up.statusCode, up.body).toBe(201);
    const mine = (await app.inject({ url: '/api/my/logs', headers: { cookie: cookies.user! } })).json().logs as { filename: string; note: string }[];
    const last = mine.at(-1) ?? mine[0];
    const hit = mine.find((l) => l.note === NASTY.replace(/\s+/g, ' ').trim())!;
    expect(hit, JSON.stringify(last)).toBeTruthy();
    expect(hit.filename).toMatch(/^[A-Za-z0-9_-]+\.adi$/);
    expect(hit.filename).not.toContain("'");
    const adminLogs = (await app.inject({ url: '/api/admin/logs', headers: { cookie: cookies.admin! } })).json().logs as { note: string }[];
    expect(adminLogs.some((l) => l.note === hit.note)).toBe(true);
    intact(before, { grow: ['logs', 'log_receipts', 'operating_sessions'], mayChange: ['gallery', 'logs'] });
  });
});

describe('SQL injection: it still works afterwards', () => {
  it('every table is still there and the canary can still sign in and see their booking', async () => {
    const s = snapshot();
    for (const t of ['users', 'sessions', 'bookings', 'email_codes', 'gallery', 'logs', 'app_meta', 'operating_sessions', 'log_receipts', 'start_reminders', 'login_challenges', 'trusted_devices']) expect(s.names).toContain(t);
    const login = await post('/api/auth/login', { callsign: 'YU1CAN', password: PW });
    expect(login.statusCode, login.body).toBe(200);
    expect(login.json().needsCode).toBe(true);
    const mine = await app.inject({ url: '/api/my/bookings', headers: { cookie: cookies.canary! } });
    expect(mine.json().bookings.map((b: { id: number }) => b.id)).toEqual(canarySlotIds);
    const mineRows = db.select({ n: count() }).from(S.bookings).where(and(eq(S.bookings.user_id, canaryId), eq(S.bookings.station_callsign, 'YT26YOTA'))).get()!.n;
    expect(mineRows).toBe(2); // the canary's one-hour booking is two 30-minute rows
  });
});
