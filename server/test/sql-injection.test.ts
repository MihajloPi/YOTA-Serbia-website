/**
 * SQL injection audit, kept as a regression test.
 *
 * 1. Static guard: every SQL string handed to better-sqlite3 (prepare / exec / pragma) in server/src is a literal, or
 *    is built only from an allow-listed set of constant fragments. User input can then only reach the database as a
 *    bound `?` parameter. A new query that interpolates or concatenates a value fails this test.
 * 2. Live payloads: classic injection strings are sent to every user-controlled input (body, query string, route
 *    params, cookies) of every route. None may cause a server error, bypass authentication, change or drop data it
 *    should not, or leak other rows; text fields that legitimately accept quotes must store the payload verbatim.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import ts from 'typescript';
import sharp from 'sharp';
import { buildApp } from '../src/app';
import { validateConfig } from '../src/config';
import { DEFAULT_LIMITS } from '../src/limiter';
import type { Ctx } from '../src/ctx';

// ---------------------------------------------------------------------------------------------------------------
// 1. Static guard
// ---------------------------------------------------------------------------------------------------------------

const SRC = join(__dirname, '..', 'src');
const SQL_METHODS = new Set(['prepare', 'exec', 'pragma']);
/**
 * The only expressions allowed inside a SQL template literal. Each is a compile-time constant or a list of `?`
 * placeholders, never a value:
 *  - SELECT: the constant column list exported by routes/bookings.ts and defined in routes/logs.ts;
 *  - only:   reminders.ts, either '' or ' AND user_id = ?';
 *  - part.map(() => '?').join(','): one `?` per bound id of an IN (...) list;
 *  - i + 1:  db.ts, the migration counter written to PRAGMA user_version.
 */
const ALLOWED_INTERPOLATIONS = new Set(['SELECT', 'only', "part.map(() => '?').join(',')", 'i + 1']);
/** Non-literal SQL arguments that are allowed, by file. Each is checked below or is a constant. */
const ALLOWED_IDENTIFIER_ARGS: Record<string, string[]> = {
  'routes/bookings.ts': ['sql'], // built only from literal fragments: asserted below
  'db.ts': ['MIGRATIONS[i]'], // the constant migration scripts
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const isLiteral = (n: ts.Node) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
/** A string literal, or a template literal whose ${...} are all allow-listed constants. */
function isSafeSqlText(n: ts.Node, sf: ts.SourceFile): boolean {
  if (isLiteral(n)) return true;
  if (ts.isTemplateExpression(n)) return n.templateSpans.every((s) => ALLOWED_INTERPOLATIONS.has(s.expression.getText(sf)));
  if (ts.isParenthesizedExpression(n)) return isSafeSqlText(n.expression, sf);
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) return isSafeSqlText(n.left, sf) && isSafeSqlText(n.right, sf);
  return false;
}

describe('static guard: no SQL is built from values', () => {
  const files = sourceFiles(SRC);

  it('finds the query sites (sanity check for the scanner)', () => {
    let count = 0;
    for (const f of files) {
      const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'prepare') count++;
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(count).toBeGreaterThan(100);
  });

  it('every prepare/exec/pragma argument is a literal or an allow-listed constant fragment', () => {
    const unsafe: string[] = [];
    for (const f of files) {
      const rel = relative(SRC, f).split('\\').join('/');
      const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && SQL_METHODS.has(n.expression.name.text)) {
          const method = n.expression.name.text;
          // `exec` is SQL only on the database handle (RegExp#exec is not)
          const isSql = method !== 'exec' || /\bdb$/.test(n.expression.expression.getText(sf));
          const arg = n.arguments[0];
          if (isSql && arg) {
            const text = arg.getText(sf);
            const ok = isSafeSqlText(arg, sf) || (ALLOWED_IDENTIFIER_ARGS[rel] ?? []).includes(text);
            if (!ok) unsafe.push(`${rel}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}  ${method}(${text.slice(0, 80)})`);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(unsafe, `SQL built from non-constant text:\n${unsafe.join('\n')}`).toEqual([]);
  });

  it('the dynamic filter SQL in GET /api/bookings is only ever extended with literal fragments', () => {
    const f = join(SRC, 'routes', 'bookings.ts');
    const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
    const bad: string[] = [];
    const visit = (n: ts.Node) => {
      // sql = ... / sql += ... / let sql = ...
      if (ts.isBinaryExpression(n) && ts.isIdentifier(n.left) && n.left.text === 'sql' &&
        (n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken || n.operatorToken.kind === ts.SyntaxKind.EqualsToken) &&
        !isSafeSqlText(n.right, sf))
        bad.push(n.getText(sf));
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'sql' && n.initializer && !isSafeSqlText(n.initializer, sf))
        bad.push(n.getText(sf));
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(bad).toEqual([]);
  });

  it('the scanner really rejects unsafe patterns', () => {
    const check = (code: string) => {
      const sf = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true);
      let verdict: boolean | null = null;
      const visit = (n: ts.Node) => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'prepare') verdict = isSafeSqlText(n.arguments[0], sf);
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return verdict;
    };
    expect(check("db.prepare('SELECT * FROM users WHERE id = ?')")).toBe(true);
    expect(check('db.prepare(`${SELECT} WHERE b.id = ?`)')).toBe(true);
    expect(check('db.prepare(`SELECT * FROM users WHERE callsign = \'${callsign}\'`)')).toBe(false);
    expect(check("db.prepare('SELECT * FROM users WHERE callsign = \\'' + callsign + '\\'')")).toBe(false);
    expect(check('db.prepare(query)')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 2. Live payloads against every input
// ---------------------------------------------------------------------------------------------------------------

const PAYLOADS = [
  "' OR '1'='1",
  "' OR 1=1 --",
  "admin'--",
  "admin' /*",
  "'; DROP TABLE users; --",
  "1; DELETE FROM bookings",
  '1 OR 1=1',
  '" OR ""="',
  "') UNION SELECT id, callsign, password_hash, email, role, created_at, 1, 1 FROM users --",
  "%' OR '%'='",
  "1' AND (SELECT COUNT(*) FROM sqlite_master) > 0 --",
  "YU1AAA' OR callsign LIKE '%",
];
/** Valid email addresses (RFC allows ' = in the local part) that are also SQL payloads: accepted, so must be stored as data. */
const EMAIL_PAYLOADS = ["x'or'1'='1@example.org", "a'--@example.org", "o'reilly'or'x'='x@example.org"];
/** Valid names (letters, spaces, apostrophes) that are also SQL fragments. */
const NAME_PAYLOADS = ["Ana' OR 'Ana", "O'Brien' OR 'x"];

const config = validateConfig({
  year: 2026, callsigns: ['YT26YOTA', 'YU26YOTA'], allowedPrefixes: ['YT', 'YU'], bands: ['20m', '40m'], modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z', endUtc: '2026-12-31T23:59:59Z',
});
const NOW = Date.parse('2026-12-09T12:10:00Z');
const PW = 'correct-horse-9';
const OWNER = 'owner@example.org';
const NO_LIMITS = Object.fromEntries(Object.keys(DEFAULT_LIMITS).map((k) => [k, 1e6]));
const ADIF = Buffer.from('<ADIF_VER:5>3.1.4 <EOH>\n<CALL:5>DL1AB <EOR>\n');

let app: FastifyInstance;
let ctx: Ctx;
let dir: string;
let adm: string;
let victim: { id: number; cookie: string };
let attacker: { id: number; cookie: string };
let victimBookingIds: number[];
let imageId: number;
let logId: number;

const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;
const mails = (to?: string, kind?: string) => ctx.mailer.outbox.filter((m) => (!to || m.to === to) && (!kind || m.kind === kind));
const cookieOf = (r: LightMyRequestResponse, name = 'yota_sid') => {
  const c = r.cookies.find((x) => x.name === name);
  return c ? `${c.name}=${c.value}` : '';
};
const post = (url: string, payload: unknown, cookie?: string) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers: cookie ? { cookie } : {} });
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, cookie?: string, payload?: unknown) =>
  app.inject({ method, url, headers: cookie ? { cookie } : {}, ...(payload === undefined ? {} : { payload: payload as object }) });

async function signup(callsign: string, email = emailOf(callsign)) {
  const r = await post('/api/auth/register', { callsign, email, password: PW, firstName: 'Petar', lastName: 'Petrović' });
  expect(r.statusCode, r.body).toBe(201);
  const v = await post('/api/auth/verify', { callsign, code: mails(callsign === 'admin' ? OWNER : email, 'verify').at(-1)!.secret, pendingToken: r.json().pendingToken });
  expect(v.statusCode, v.body).toBe(200);
  return { id: v.json().user.id as number, cookie: cookieOf(v) };
}

/** Everything an injection could touch: table list, row counts, and every security-relevant column of users. */
function snapshot() {
  const tables = (ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
  const counts = Object.fromEntries(tables.map((t) => [t, (ctx.db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
  const users = ctx.db.prepare('SELECT id, callsign, password_hash, email, email_verified, role, banned, first_name, last_name, lang FROM users ORDER BY id').all();
  const bookings = ctx.db.prepare('SELECT id, user_id, station_callsign, band, mode, slot_start_utc, note FROM bookings ORDER BY id').all();
  return { tables, counts, users, bookings };
}

/** No 5xx, no database error text, no other user's secrets in the response. */
function expectHandled(r: LightMyRequestResponse, label: string) {
  expect(r.statusCode, `${label} -> ${r.statusCode} ${r.body}`).toBeLessThan(500);
  expect(r.body, label).not.toMatch(/SQLITE_[A-Z]+|SqliteError|syntax error|no such (table|column)|unrecognized token|incomplete input/);
  // no stored password hash (or any part of one) is ever echoed, e.g. through a UNION
  expect(r.body, label).not.toContain('scrypt$');
  for (const { password_hash } of ctx.db.prepare('SELECT password_hash FROM users').all() as { password_hash: string }[])
    expect(r.body, label).not.toContain(password_hash.split('$')[2]);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'yota-sqli-'));
  ({ app, ctx } = await buildApp({
    config, dbPath: ':memory:', now: () => NOW, adminEmail: OWNER, webRoot: null, devOutbox: true, secret: 's3cret',
    limits: NO_LIMITS, galleryDir: join(dir, 'gallery'), logDir: join(dir, 'logs'),
  }));
  adm = (await signup('admin')).cookie;
  victim = await signup('YU1AAA');
  attacker = await signup('YT1BBB');
  const b = await post('/api/bookings', { station: 'YT26YOTA', band: '20m', mode: 'SSB', start: '2026-12-20T10:00:00Z', end: '2026-12-20T11:00:00Z' }, victim.cookie);
  expect(b.statusCode, b.body).toBe(201);
  victimBookingIds = b.json().bookings.map((x: { id: number }) => x.id);
  const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#06c' } }).jpeg().toBuffer();
  const img = await app.inject({ method: 'POST', url: '/api/admin/gallery', payload: jpeg, headers: { cookie: adm, 'content-type': 'application/octet-stream' } });
  expect(img.statusCode, img.body).toBe(201);
  imageId = img.json().image.id;
  const log = await app.inject({ method: 'POST', url: '/api/logs?station=YT26YOTA&filename=a.adi', payload: ADIF, headers: { cookie: attacker.cookie, 'content-type': 'application/octet-stream' } });
  expect(log.statusCode, log.body).toBe(201);
  logId = log.json().log.id;
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('login', () => {
  it('payloads in callsign and password never log anyone in and change nothing', async () => {
    const before = snapshot();
    for (const p of PAYLOADS) {
      for (const body of [
        { callsign: p, password: p },
        { callsign: p, password: PW },
        { callsign: 'admin', password: p },
        { callsign: 'YU1AAA', password: p },
        { callsign: `YU1AAA${p}`, password: 'x' },
      ]) {
        const r = await post('/api/auth/login', body);
        expectHandled(r, `login ${JSON.stringify(body)}`);
        expect(r.statusCode, JSON.stringify(body)).not.toBe(200);
        expect(cookieOf(r)).toBe('');
        expect(cookieOf(r, 'yota_lc')).toBe('');
      }
    }
    expect(mails(undefined, 'login')).toHaveLength(0); // no password check passed
    expect(snapshot()).toEqual(before);
  });

  it('payloads in the emailed-code step (challenge, code, binder cookie) never create a session', async () => {
    const start = await post('/api/auth/login', { callsign: 'YU1AAA', password: PW });
    expect(start.json().needsCode).toBe(true);
    const binder = cookieOf(start, 'yota_lc');
    const before = snapshot().users;
    for (const p of PAYLOADS) {
      for (const [body, cookie] of [
        [{ challenge: p, code: '123456' }, binder],
        [{ challenge: start.json().challenge, code: p }, binder],
        [{ challenge: start.json().challenge, code: '000000' }, `yota_lc=${encodeURIComponent(p)}`],
      ] as const) {
        const r = await post('/api/auth/login/verify', body, cookie);
        expectHandled(r, `login/verify ${JSON.stringify(body)}`);
        expect(cookieOf(r)).toBe('');
      }
      const rs = await post('/api/auth/login/resend', { challenge: p }, binder);
      expectHandled(rs, 'login/resend');
      expect(rs.statusCode).toBe(400);
    }
    expect(snapshot().users).toEqual(before);
  });

  it('payloads in the session and trusted-device cookies are just unknown tokens', async () => {
    for (const p of PAYLOADS) {
      for (const name of ['yota_sid', 'yota_td']) {
        const r = await req('GET', '/api/me', `${name}=${encodeURIComponent(p)}`);
        expectHandled(r, `${name} cookie`);
        expect(r.json().user).toBeNull();
        expect((await req('GET', '/api/my/bookings', `${name}=${encodeURIComponent(p)}`)).statusCode).toBe(401);
        expect((await req('GET', '/api/admin/users', `${name}=${encodeURIComponent(p)}`)).statusCode).toBe(401);
      }
      // trusted-device cookie on a real password login: still asks for the e-mailed code
      const r = await post('/api/auth/login', { callsign: 'YU1AAA', password: PW }, `yota_td=${encodeURIComponent(p)}`);
      expect(r.json().needsCode).toBe(true);
    }
  });
});

describe('sign-up and e-mail verification', () => {
  it('payload callsigns are refused; nothing is created or overwritten', async () => {
    const before = snapshot();
    for (const p of PAYLOADS) {
      const r = await post('/api/auth/register', { callsign: p, email: 'new@example.org', password: PW, firstName: 'A', lastName: 'B' });
      expectHandled(r, 'register callsign');
      expect(r.statusCode).toBe(400);
      // an existing callsign with a payload appended does not hit the existing account either
      const r2 = await post('/api/auth/register', { callsign: `YU1AAA${p}`, email: 'new@example.org', password: PW });
      expectHandled(r2, 'register callsign suffix');
      expect(r2.statusCode).toBe(400);
    }
    expect(snapshot()).toEqual(before);
  });

  it('payload emails and names that are valid input are stored verbatim, as data', async () => {
    const before = snapshot().users;
    for (const [i, email] of EMAIL_PAYLOADS.entries()) {
      const name = NAME_PAYLOADS[i % NAME_PAYLOADS.length];
      const cs = `YU1Q${'ABC'[i]}`;
      const r = await post('/api/auth/register', { callsign: cs, email, password: PW, firstName: name, lastName: name });
      expectHandled(r, `register ${email}`);
      expect(r.statusCode, r.body).toBe(201);
      const row = ctx.db.prepare('SELECT email, first_name, last_name FROM users WHERE callsign = ?').get(cs);
      expect(row).toEqual({ email, first_name: name, last_name: name });
    }
    // the existing accounts are untouched (no WHERE clause was widened)
    const after = snapshot().users as { id: number }[];
    expect(after.filter((u) => before.some((b) => (b as { id: number }).id === u.id))).toEqual(before);
  });

  it('payloads in the verify/resend code, callsign and pending token verify nobody', async () => {
    const r = await post('/api/auth/register', { callsign: 'YU1PEN', email: 'pending@example.org', password: PW, firstName: 'Ana', lastName: 'Anić' });
    expect(r.statusCode, r.body).toBe(201);
    const token = r.json().pendingToken;
    for (const p of PAYLOADS) {
      for (const body of [
        { callsign: 'YU1PEN', code: p, pendingToken: token },
        { callsign: p, code: '123456', pendingToken: token },
        { callsign: 'YU1PEN', code: '123456', pendingToken: p },
      ]) {
        const v = await post('/api/auth/verify', body);
        expectHandled(v, `verify ${JSON.stringify(body)}`);
        expect(cookieOf(v)).toBe('');
      }
      expectHandled(await post('/api/auth/resend', { callsign: p, pendingToken: p }), 'resend');
      expectHandled(await post('/api/auth/resend', { callsign: 'YU1PEN', pendingToken: p }), 'resend token');
    }
    expect((ctx.db.prepare('SELECT email_verified FROM users WHERE callsign = ?').get('YU1PEN') as { email_verified: number }).email_verified).toBe(0);
    expect((ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE email_verified = 1').get() as { n: number }).n).toBe(3);
  });
});

describe('password reset', () => {
  it('payloads in the identifier send no reset mail to anyone', async () => {
    const before = snapshot();
    for (const p of [...PAYLOADS, ...EMAIL_PAYLOADS]) {
      const r = await post('/api/auth/forgot', { identifier: p });
      expectHandled(r, `forgot ${p}`);
      expect(r.statusCode).toBe(200); // same answer whether or not an account exists
    }
    expect(mails(undefined, 'reset')).toHaveLength(0);
    expect(snapshot()).toEqual(before);
  });

  it('payload reset tokens change no password', async () => {
    // a real pending reset exists, so a WHERE that matched "any row" would succeed
    await post('/api/auth/forgot', { identifier: 'YU1AAA' });
    expect(mails(emailOf('YU1AAA'), 'reset')).toHaveLength(1);
    const before = snapshot().users;
    for (const p of PAYLOADS) {
      for (const token of [p, p.padEnd(40, 'x'), `${'a'.repeat(30)}' OR '1'='1`]) {
        const r = await post('/api/auth/reset', { token, password: 'brand-new-pass-1' });
        expectHandled(r, `reset ${token}`);
        expect(r.statusCode).toBe(400);
      }
    }
    expect(snapshot().users).toEqual(before);
  });

  it('a payload as the new password is just a password', async () => {
    await post('/api/auth/forgot', { identifier: 'YU1AAA' });
    const token = mails(emailOf('YU1AAA'), 'reset').at(-1)!.secret!;
    const pw = "'; DROP TABLE users; -- x9";
    const r = await post('/api/auth/reset', { token, password: pw });
    expect(r.statusCode, r.body).toBe(200);
    expect(snapshot().tables).toContain('users');
    const login = await post('/api/auth/login', { callsign: 'YU1AAA', password: pw });
    expect(login.json().needsCode).toBe(true);
  });
});

describe('account settings', () => {
  it('payloads in password change, email, name and language affect only the signed-in user, as data', async () => {
    const others = () => (snapshot().users as { id: number }[]).filter((u) => u.id !== attacker.id);
    const before = others();
    for (const p of PAYLOADS) {
      expectHandled(await post('/api/me/password', { current: p, next: 'whatever-pass-1' }, attacker.cookie), 'me/password current');
      expectHandled(await post('/api/me/email', { email: p }, attacker.cookie), 'me/email');
      expectHandled(await post('/api/me/lang', { lang: p }, attacker.cookie), 'me/lang');
      const n = await post('/api/me/name', { firstName: p, lastName: p }, attacker.cookie);
      expectHandled(n, 'me/name');
    }
    for (const email of EMAIL_PAYLOADS) {
      const r = await post('/api/me/email', { email }, attacker.cookie);
      expectHandled(r, `me/email ${email}`);
    }
    for (const name of NAME_PAYLOADS) {
      const r = await post('/api/me/name', { firstName: name, lastName: name }, attacker.cookie);
      expect(r.statusCode, r.body).toBe(200);
      expect(ctx.db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(attacker.id)).toEqual({ first_name: name, last_name: name });
    }
    const pw = "x' OR '1'='1 -- 99";
    expect((await post('/api/me/password', { current: PW, next: pw }, attacker.cookie)).statusCode).toBe(200);
    expect(others()).toEqual(before);
    expect(snapshot().tables).toContain('users');
  });
});

describe('booking, search and filter', () => {
  it('payloads in the public calendar filter (station, from, to) are refused and leak nothing', async () => {
    for (const p of PAYLOADS) {
      const queries: Record<string, string>[] = [{ station: p }, { from: p }, { to: p }, { station: 'YT26YOTA', from: '2026-12-01T00:00:00Z', to: p }];
      for (const q of queries) {
        const r = await req('GET', `/api/bookings?${new URLSearchParams(q)}`);
        expectHandled(r, `GET /api/bookings ${JSON.stringify(q)}`);
        expect(r.statusCode).toBe(400);
      }
    }
    // the unfiltered list never exposes private columns
    const all = await req('GET', '/api/bookings');
    expect(all.body).not.toMatch(/email|first_name|Petrović/);
  });

  it('payloads in every booking field are refused; nothing is booked', async () => {
    const before = snapshot();
    const base = { station: 'YU26YOTA', band: '40m', mode: 'CW', start: '2026-12-21T10:00:00Z', end: '2026-12-21T10:30:00Z' };
    for (const p of PAYLOADS) {
      for (const k of ['station', 'band', 'mode', 'start', 'end'] as const) {
        for (const body of [{ ...base, [k]: p }, { ...base, band: undefined, mode: undefined, bands: [p], modes: [p] }]) {
          const r = await post('/api/bookings', body, attacker.cookie);
          expectHandled(r, `POST /api/bookings ${k}`);
          expect(r.statusCode).toBe(400);
        }
      }
    }
    expect(snapshot()).toEqual(before);
  });

  it('payloads as booking ids never cancel someone else\'s booking', async () => {
    const before = snapshot();
    for (const p of PAYLOADS) {
      const d = await req('DELETE', `/api/bookings/${encodeURIComponent(p)}`, attacker.cookie);
      expectHandled(d, `DELETE /api/bookings/${p}`);
      expect([400, 404]).toContain(d.statusCode);
      const c = await post('/api/bookings/cancel', { ids: [p] }, attacker.cookie);
      expectHandled(c, 'cancel ids');
      expect(c.statusCode).toBe(400);
      const c2 = await post('/api/bookings/cancel', { ids: p }, attacker.cookie);
      expect(c2.statusCode).toBe(400);
    }
    // a real id belonging to the victim is still refused for the attacker
    expect((await post('/api/bookings/cancel', { ids: victimBookingIds }, attacker.cookie)).statusCode).toBe(404);
    expect(snapshot()).toEqual(before);
  });

  it('payloads as the ICS feed name return 404', async () => {
    for (const p of PAYLOADS) {
      const r = await req('GET', `/api/calendar/${encodeURIComponent(`${p}.ics`)}`);
      expectHandled(r, 'calendar');
      expect(r.statusCode).toBe(404);
      const r2 = await req('GET', `/api/calendar/${encodeURIComponent(`YT26YOTA${p}.ics`)}`);
      expect(r2.statusCode).toBe(404);
    }
  });
});

describe('admin pages', () => {
  it('payload ids on user moderation routes touch no user', async () => {
    const before = snapshot();
    for (const p of PAYLOADS) {
      const id = encodeURIComponent(p);
      for (const [method, url, body] of [
        ['DELETE', `/api/admin/users/${id}`, undefined],
        ['POST', `/api/admin/users/${id}/unban`, {}],
        ['POST', `/api/admin/users/${id}/remove-strike`, {}],
        ['POST', `/api/admin/users/${id}/password`, { password: 'reset-by-admin-1' }],
      ] as const) {
        const r = await req(method, url, adm, body);
        expectHandled(r, `${method} ${url}`);
        expect([400, 404]).toContain(r.statusCode);
      }
    }
    expect(snapshot()).toEqual(before);
  });

  it('payloads in admin booking create/edit fields are refused, notes are stored verbatim', async () => {
    const before = snapshot();
    const base = { userId: victim.id, station: 'YU26YOTA', band: '40m', mode: 'CW', start: '2026-12-22T10:00:00Z', end: '2026-12-22T10:30:00Z' };
    for (const p of PAYLOADS) {
      for (const k of ['userId', 'station', 'band', 'mode', 'start', 'end'] as const) {
        const r = await req('POST', '/api/admin/bookings', adm, { ...base, [k]: p });
        expectHandled(r, `admin create ${k}`);
        expect(r.statusCode).toBe(400);
      }
      const put = await req('PUT', '/api/admin/bookings', adm, { ...base, ids: [p] });
      expectHandled(put, 'admin replace ids');
      expect(put.statusCode).toBe(400);
      const noteIds = await post('/api/admin/bookings/note', { ids: [p], note: 'x' }, adm);
      expect(noteIds.statusCode).toBe(400);
    }
    expect(snapshot()).toEqual(before);
    // a note is free text: payloads are stored exactly, on the chosen rows only
    for (const p of PAYLOADS) {
      const r = await post('/api/admin/bookings/note', { ids: [victimBookingIds[0]], note: p }, adm);
      expect(r.statusCode, r.body).toBe(200);
      expect(ctx.db.prepare('SELECT note FROM bookings WHERE id = ?').get(victimBookingIds[0])).toEqual({ note: p });
      expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE note = ?').get(p)).toEqual({ n: 1 });
    }
    const created = await req('POST', '/api/admin/bookings', adm, { ...base, note: PAYLOADS[3] });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().bookings[0].note).toBe(PAYLOADS[3]);
    expect(snapshot().tables).toEqual(before.tables);
  });

  it('payload ids on gallery and log admin routes find nothing; captions are stored verbatim', async () => {
    const before = snapshot();
    for (const p of PAYLOADS) {
      const id = encodeURIComponent(p);
      for (const [method, url, body] of [
        ['PATCH', `/api/admin/gallery/${id}`, { sender: 'x' }],
        ['DELETE', `/api/admin/gallery/${id}`, undefined],
        ['GET', `/api/admin/logs/${id}/file`, undefined],
        ['PATCH', `/api/admin/logs/${id}`, { forwarded: true }],
        ['DELETE', `/api/admin/logs/${id}`, undefined],
      ] as const) {
        const r = await req(method, url, adm, body);
        expectHandled(r, `${method} ${url}`);
        expect(r.statusCode, `${method} ${url}`).toBe(404);
      }
      const f = await req('GET', `/api/gallery/files/${id}`);
      expectHandled(f, 'gallery file');
      expect(f.statusCode).toBe(404);
    }
    expect(snapshot()).toEqual(before);
    for (const p of PAYLOADS.filter((x) => x.length <= 20)) {
      const r = await req('PATCH', `/api/admin/gallery/${imageId}`, adm, { sender: p, note: p });
      expect(r.statusCode, r.body).toBe(200);
      expect(ctx.db.prepare('SELECT sender, note FROM gallery WHERE id = ?').get(imageId)).toEqual({ sender: p, note: p });
    }
    const bad = await req('PATCH', `/api/admin/gallery/${imageId}`, adm, { date: PAYLOADS[0] });
    expect(bad.statusCode).toBe(400);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM gallery').get()).toEqual({ n: 1 });
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM logs').get()).toEqual({ n: 1 });
  });

  it('a non-admin with payload cookies or ids cannot reach admin data', async () => {
    for (const p of PAYLOADS) {
      expect((await req('GET', `/api/admin/users?id=${encodeURIComponent(p)}`, attacker.cookie)).statusCode).toBe(403);
      expect((await req('GET', `/api/admin/logs/${logId}/file`, `yota_sid=${encodeURIComponent(p)}`)).statusCode).toBe(401);
    }
  });
});

describe('log upload', () => {
  it('payloads in station are refused; note and filename are stored as data', async () => {
    const send = (q: Record<string, string>) =>
      app.inject({ method: 'POST', url: `/api/logs?${new URLSearchParams(q)}`, payload: ADIF, headers: { cookie: attacker.cookie, 'content-type': 'application/octet-stream' } });
    const before = snapshot();
    for (const p of PAYLOADS) {
      const r = await send({ station: p, filename: 'a.adi' });
      expectHandled(r, 'log station');
      expect(r.statusCode).toBe(400);
    }
    expect(snapshot()).toEqual(before);
    for (const p of PAYLOADS) {
      const r = await send({ station: 'YT26YOTA', filename: `${p}.adi`, note: p });
      expectHandled(r, 'log note/filename');
      if (r.statusCode === 201) {
        const row = ctx.db.prepare('SELECT note, filename, user_id FROM logs WHERE id = ?').get(r.json().log.id) as { note: string; filename: string; user_id: number };
        expect(row.note).toBe(p);
        expect(row.user_id).toBe(attacker.id);
        expect(row.filename.endsWith('.adi')).toBe(true);
      } else expect(r.statusCode).toBe(415);
    }
    // the attacker's list holds only the attacker's logs
    const mine = (await req('GET', '/api/my/logs', attacker.cookie)).json().logs as { callsign: string }[];
    expect(mine.every((l) => l.callsign === 'YT1BBB')).toBe(true);
    expect(snapshot().users).toEqual(before.users);
  });
});
