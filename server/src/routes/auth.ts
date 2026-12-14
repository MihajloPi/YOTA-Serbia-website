import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type Ctx, COOKIE, currentUser, requireUser } from '../ctx';
import {
  ADMIN_USERNAME,
  callsignProblem,
  normalizeUsername,
  pendingToken,
  safeEqualStr,
  DUMMY_HASH,
  PASSWORD_MESSAGES,
  checkPassword,
  cleanName,
  hashCode,
  hashPassword,
  hashToken,
  newCode,
  newToken,
  normalizeCallsign,
  normalizeEmail,
  safeEqualHex,
  verifyPassword,
} from '../auth';
import { LANGS, asLang, type Lang } from '../format';
import { loginCodeEmail, resetEmail, verificationEmail } from '../emails';

const SESSION_MS = 30 * 24 * 3600 * 1000;
export const CODE_TTL_MS = 15 * 60 * 1000;
export const RESET_TTL_MS = 30 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
export const PENDING_TTL_MS = 24 * 3600 * 1000;
export const LOGIN_CODE_TTL_MS = 10 * 60 * 1000;
/** A login challenge (and its resends) never lives longer than this. */
export const LOGIN_CHALLENGE_MAX_MS = 30 * 60 * 1000;
/** Binds a login challenge to the browser that started it (httpOnly, not readable by scripts). */
export const LOGIN_COOKIE = 'yota_lc';
/** Remembered browser: a random 256-bit token, 90 days, only its hash is stored. Never offered for the admin account. */
export const TRUSTED_COOKIE = 'yota_td';
export const TRUSTED_MS = 90 * 24 * 3600 * 1000;
export const MAX_TRUSTED_DEVICES = 10;

/** A coarse, harmless description of a browser ("Firefox on Windows") for the devices table. */
export function uaLabel(ua: unknown): string {
  const s = typeof ua === 'string' ? ua : '';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad|iOS/.test(s) ? 'iOS' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

interface ChallengeRow {
  id: number;
  user_id: number;
  token_hash: string;
  binder_hash: string;
  code_hash: string;
  email: string;
  created_at: number;
  code_sent_at: number;
  expires_at: number;
  attempts: number;
}
/** "m***@gmail.com": enough to recognise the mailbox, not enough to learn it. */
const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, '$1***$2');

interface UserRow {
  id: number;
  callsign: string;
  password_hash: string;
  email: string | null;
  email_verified: number;
  legacy: number;
  role: 'user' | 'admin';
  lang: string;
  banned: number;
  first_name: string;
  last_name: string;
}

/** The admin account has no email of its own: its mail goes to ADMIN_EMAIL, which is never revealed to clients. */
const publicUser = (u: UserRow) => ({
  id: u.id,
  callsign: u.callsign,
  role: u.role,
  email: u.email,
  emailVerified: u.email_verified === 1,
  lang: asLang(u.lang),
  banned: u.banned === 1,
  firstName: u.first_name,
  lastName: u.last_name,
});

function readNames(b: Record<string, unknown>): { first: string; last: string } | { error: string; message: string } {
  const first = cleanName(b.firstName);
  const last = cleanName(b.lastName);
  if (first === null || last === null)
    return { error: 'invalid_name', message: 'Names are 1-50 characters: letters, spaces, hyphens and apostrophes.' };
  if (!first || !last) return { error: 'name_required', message: 'First and last name are required.' };
  return { first, last };
}

export function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, limiters } = ctx;

  function tooMany(reply: FastifyReply, secs: number) {
    return reply
      .code(429)
      .header('Retry-After', String(secs))
      .send({ error: 'rate_limited', message: `Too many attempts. Try again in ${secs} s.`, retryAfter: secs });
  }
  function bad(reply: FastifyReply, status: number, error: string, message: string, extra: object = {}) {
    return reply.code(status).send({ error, message, ...extra });
  }
  const mailAddressOf = (u: { callsign: string; email: string | null }) => (u.callsign === ADMIN_USERNAME ? ctx.adminEmail : u.email);
  const tokenFor = (u: { id: number; password_hash: string }) => pendingToken(u.id, u.password_hash, ctx.secret);
  const byName = (name: string) => db.prepare('SELECT * FROM users WHERE callsign = ?').get(name) as UserRow | undefined;
  function badCallsign(reply: FastifyReply, input: unknown) {
    const p = ctx.cfg.allowedPrefixes;
    const reason = callsignProblem(input, p);
    return bad(
      reply,
      400,
      'invalid_callsign',
      reason === 'foreign'
        ? `Only Serbian callsigns are accepted (prefix ${p.join(' or ')}); this one is from another country.`
        : `That is not a valid Serbian callsign: prefix ${p.join(' or ')}, one digit and 1-4 letters, e.g. ${p[0]}1ABC.`,
      { reason },
    );
  }

  function startSession(reply: FastifyReply, userId: number) {
    const token = newToken();
    db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?,?,?)').run(
      hashToken(token, ctx.secret),
      userId,
      ctx.now() + SESSION_MS,
    );
    reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: ctx.secureCookie, path: '/', maxAge: SESSION_MS / 1000 });
  }

  function setTrustedCookie(reply: FastifyReply, token: string) {
    reply.setCookie(TRUSTED_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: ctx.secureCookie, path: '/', maxAge: TRUSTED_MS / 1000 });
  }
  function rememberBrowser(req: FastifyRequest, reply: FastifyReply, userId: number) {
    const token = newToken();
    const now = ctx.now();
    db.transaction(() => {
      db.prepare('INSERT INTO trusted_devices(user_id, token_hash, created_at, last_used_at, expires_at, label) VALUES (?,?,?,?,?,?)').run(
        userId, hashToken(token, ctx.secret), now, now, now + TRUSTED_MS, uaLabel(req.headers['user-agent']),
      );
      db.prepare('DELETE FROM trusted_devices WHERE user_id = ? AND id NOT IN (SELECT id FROM trusted_devices WHERE user_id = ? ORDER BY id DESC LIMIT ?)').run(userId, userId, MAX_TRUSTED_DEVICES);
    })();
    setTrustedCookie(reply, token);
  }
  /** Is this browser remembered for THIS user? (a cookie of another user or an expired one never matches) */
  function trustedBrowser(req: FastifyRequest, reply: FastifyReply, userId: number): boolean {
    const token = req.cookies[TRUSTED_COOKIE];
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) return false;
    const now = ctx.now();
    const row = db.prepare('SELECT id FROM trusted_devices WHERE token_hash = ? AND user_id = ? AND expires_at > ?').get(hashToken(token, ctx.secret), userId, now) as { id: number } | undefined;
    if (!row) return false;
    db.prepare('UPDATE trusted_devices SET last_used_at = ?, expires_at = ? WHERE id = ?').run(now, now + TRUSTED_MS, row.id);
    setTrustedCookie(reply, token); // slides the 90 days
    return true;
  }

  /** Unverified, never-legacy accounts older than 24h are removed; expired codes too. */
  function purgeStale() {
    const cutoff = new Date(ctx.now() - PENDING_TTL_MS).toISOString();
    db.prepare('DELETE FROM users WHERE legacy = 0 AND email_verified = 0 AND created_at < ?').run(cutoff);
    db.prepare('DELETE FROM email_codes WHERE expires_at < ?').run(ctx.now() - 3600 * 1000);
    db.prepare('DELETE FROM login_challenges WHERE created_at < ?').run(ctx.now() - LOGIN_CHALLENGE_MAX_MS);
    db.prepare('DELETE FROM trusted_devices WHERE expires_at < ?').run(ctx.now());
  }

  /**
   * Create + email a fresh 6-digit code (replaces older ones). Returns why nothing was sent, or 'sent'.
   * `force` skips the resend cooldown (used when a pending registration is replaced).
   */
  function sendVerifyCode(u: { id: number; callsign: string; email: string; lang: string; firstName?: string }, force = false): 'sent' | 'cooldown' | 'limited' {
    const last = db
      .prepare("SELECT created_at FROM email_codes WHERE user_id = ? AND purpose = 'verify' ORDER BY id DESC LIMIT 1")
      .get(u.id) as { created_at: number } | undefined;
    if (!force && last && ctx.now() - last.created_at < RESEND_COOLDOWN_MS) return 'cooldown';
    if (limiters.mailAddress.hit(u.email) > 0) return 'limited';
    const code = newCode();
    db.transaction(() => {
      db.prepare("DELETE FROM email_codes WHERE user_id = ? AND purpose = 'verify'").run(u.id);
      db.prepare('INSERT INTO email_codes(user_id, purpose, code_hash, email, expires_at, attempts, created_at) VALUES (?,?,?,?,?,0,?)').run(
        u.id,
        'verify',
        hashCode(code, u.id, 'verify', ctx.secret),
        u.email,
        ctx.now() + CODE_TTL_MS,
        ctx.now(),
      );
    })();
    ctx.mailer.enqueue(verificationEmail(u.email, { callsign: u.callsign, firstName: u.firstName }, code, asLang(u.lang), ctx.publicUrl));
    return 'sent';
  }

  app.post('/api/auth/register', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const callsign = normalizeUsername(b.callsign, ctx.cfg.allowedPrefixes);
    if (!callsign) return badCallsign(reply, b.callsign);
    const isAdmin = callsign === ADMIN_USERNAME;
    // a set-up admin account is "taken" like any other callsign: refused before anything is validated, mailed or staged
    if (isAdmin) {
      const set = byName(callsign);
      if (set && (set.email_verified === 1 || set.legacy === 1)) return bad(reply, 409, 'callsign_taken', 'That callsign is already registered.');
    }
    let email: string;
    if (isAdmin) {
      // any client-supplied address is ignored: the code only ever goes to ADMIN_EMAIL
      if (!ctx.adminEmail) return bad(reply, 403, 'admin_disabled', 'The admin account cannot be set up: ADMIN_EMAIL is not configured on the server.');
      email = ctx.adminEmail;
    } else {
      if (b.email === undefined || b.email === null || (typeof b.email === 'string' && b.email.trim() === ''))
        return bad(reply, 400, 'email_required', 'Email address is required.');
      const e = normalizeEmail(b.email);
      if (!e) return bad(reply, 400, 'invalid_email', 'Invalid email address.');
      email = e;
    }
    const names = isAdmin ? { first: '', last: '' } : readNames(b);
    if ('error' in names) return bad(reply, 400, names.error, names.message);
    const pwProblem = checkPassword(b.password, { callsign, email });
    if (pwProblem) return bad(reply, 400, pwProblem, PASSWORD_MESSAGES[pwProblem]);
    const lang = asLang(b.lang);
    const mailWait = limiters.mailIp.hit(req.ip);
    if (mailWait) return tooMany(reply, mailWait);

    purgeStale();
    const existing = byName(callsign);
    if (existing && (existing.email_verified === 1 || existing.legacy === 1))
      return bad(reply, 409, 'callsign_taken', 'That callsign is already registered.');
    const owner = isAdmin ? undefined : (db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined);
    if (owner && owner.id !== existing?.id && (owner.email_verified === 1 || owner.legacy === 1))
      return bad(reply, 409, 'email_taken', 'That email address is already registered.');
    // checked BEFORE anything changes: a throttled request must not invalidate the pending owner's code/token
    const addressWait = limiters.mailAddress.blockedFor(email);
    if (addressWait) return tooMany(reply, addressWait);

    const role = isAdmin ? 'admin' : 'user';
    const stored = isAdmin ? null : email;
    const nowIso = new Date(ctx.now()).toISOString();
    const hash = hashPassword(b.password as string);
    // exactly one pending row per callsign and per email
    const id = db.transaction(() => {
      if (owner && owner.id !== existing?.id) db.prepare('DELETE FROM users WHERE id = ?').run(owner.id); // stale pending entry
      if (existing) {
        db.prepare('UPDATE users SET password_hash=?, email=?, lang=?, role=?, created_at=?, first_name=?, last_name=?, email_verified=0 WHERE id=?').run(
          hash, stored, lang, role, nowIso, names.first, names.last, existing.id,
        );
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
        return existing.id;
      }
      return Number(
        db.prepare('INSERT INTO users(callsign, password_hash, email, role, created_at, lang, first_name, last_name) VALUES (?,?,?,?,?,?,?,?)')
          .run(callsign, hash, stored, role, nowIso, lang, names.first, names.last).lastInsertRowid,
      );
    })();
    if (sendVerifyCode({ id, callsign, email, lang, firstName: names.first }, true) === 'limited') return tooMany(reply, 3600);
    return reply.code(201).send({
      needsVerification: true,
      callsign,
      email: isAdmin ? '' : email,
      pendingToken: tokenFor({ id, password_hash: hash }),
      resendAfter: RESEND_COOLDOWN_MS / 1000,
    });
  });

  /** The caller must be the registering browser (pending token) or already logged in to that account. */
  function mayVerify(req: FastifyRequest, user: UserRow | undefined, token: unknown): user is UserRow {
    if (!user) return false;
    return safeEqualStr(token, tokenFor(user)) || currentUser(ctx, req)?.id === user.id;
  }

  app.post('/api/auth/verify', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const callsign = normalizeUsername(b.callsign, ctx.cfg.allowedPrefixes);
    const code = typeof b.code === 'string' ? b.code.replace(/\s/g, '') : '';
    const invalid = () => bad(reply, 400, 'invalid_code', 'That code is not correct.');
    if (!callsign || !/^\d{6}$/.test(code)) return invalid();
    const user = byName(callsign);
    // a wrong/old token never touches the code or its attempt counter
    if (!mayVerify(req, user, b.pendingToken)) return invalid();
    const address = mailAddressOf(user);
    const row = db
      .prepare("SELECT * FROM email_codes WHERE user_id = ? AND purpose = 'verify' ORDER BY id DESC LIMIT 1")
      .get(user.id) as { id: number; code_hash: string; email: string; expires_at: number; attempts: number } | undefined;
    if (!row) return invalid();
    if (row.expires_at <= ctx.now() || row.email !== address) {
      db.prepare('DELETE FROM email_codes WHERE id = ?').run(row.id);
      return bad(reply, 400, 'code_expired', 'That code has expired. Request a new one.');
    }
    if (row.attempts >= MAX_CODE_ATTEMPTS)
      return bad(reply, 400, 'code_locked', 'Too many wrong attempts. Request a new code.');
    if (!safeEqualHex(hashCode(code, user.id, 'verify', ctx.secret), row.code_hash)) {
      db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
      const left = MAX_CODE_ATTEMPTS - row.attempts - 1;
      if (left <= 0) return bad(reply, 400, 'code_locked', 'Too many wrong attempts. Request a new code.');
      return bad(reply, 400, 'invalid_code', 'That code is not correct.', { attemptsLeft: left });
    }
    db.transaction(() => {
      db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);
      db.prepare("DELETE FROM email_codes WHERE user_id = ? AND purpose = 'verify'").run(user.id);
    })();
    startSession(reply, user.id);
    // the browser that just proved its mailbox is remembered like after a login code (never for the admin account)
    if (user.callsign !== ADMIN_USERNAME) rememberBrowser(req, reply, user.id);
    return { user: publicUser({ ...user, email_verified: 1 }) };
  });

  // Always answers {ok:true}: never reveals whether the account exists or is pending.
  app.post('/api/auth/resend', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const mailWait = limiters.mailIp.hit(req.ip);
    if (mailWait) return tooMany(reply, mailWait);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const callsign = normalizeUsername(b.callsign, ctx.cfg.allowedPrefixes);
    const u = callsign ? byName(callsign) : undefined;
    if (u && u.email_verified === 0 && mayVerify(req, u, b.pendingToken)) {
      const address = mailAddressOf(u);
      if (address) sendVerifyCode({ id: u.id, callsign: u.callsign, email: address, lang: uiLang(b.lang) ?? u.lang, firstName: u.first_name });
    }
    return { ok: true, resendAfter: RESEND_COOLDOWN_MS / 1000 };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const callsign = normalizeUsername(b.callsign, ctx.cfg.allowedPrefixes);
    if (!callsign) return badCallsign(reply, b.callsign);
    const k1 = `${req.ip}|${callsign}`;
    const wait = Math.max(limiters.loginIpCallsign.blockedFor(k1), limiters.loginCallsign.blockedFor(callsign));
    if (wait) return tooMany(reply, wait);
    const row = byName(callsign);
    const pw = typeof b.password === 'string' ? b.password : '';
    const ok = verifyPassword(pw, row?.password_hash ?? DUMMY_HASH) && !!row;
    if (!ok || !row) {
      limiters.loginIpCallsign.fail(k1);
      limiters.loginCallsign.fail(callsign);
      return bad(reply, 401, 'bad_credentials', 'Wrong callsign or password.');
    }
    limiters.loginIpCallsign.reset(k1);
    if (row.email_verified === 0 && row.legacy === 0) {
      const address = mailAddressOf(row);
      if (address) sendVerifyCode({ id: row.id, callsign: row.callsign, email: address, lang: uiLang(b.lang) ?? row.lang, firstName: row.first_name });
      return bad(reply, 403, 'email_unverified', 'Confirm your email address first: enter the code we sent you.', {
        needsVerification: true,
        callsign: row.callsign,
        pendingToken: tokenFor(row),
        resendAfter: RESEND_COOLDOWN_MS / 1000,
      });
    }
    // Legacy accounts without a verified address have nowhere to send a code: restricted password-only login until they add one.
    if (row.email_verified === 0) {
      startSession(reply, row.id);
      return { user: publicUser(row) };
    }
    // a browser that already completed the emailed code skips it (never for the admin account)
    if (row.callsign !== ADMIN_USERNAME && trustedBrowser(req, reply, row.id)) {
      startSession(reply, row.id);
      return { user: publicUser(row) };
    }
    const address = mailAddressOf(row);
    if (!address) return bad(reply, 403, 'admin_disabled', 'The admin account needs ADMIN_EMAIL to be configured on the server.');
    return sendLoginCode(req, reply, row, address, uiLang(b.lang));
  });

  /**
   * Caps for login mails. Order matters: the global daily guard first (so a flood can never use up the mailbox quota that
   * verification and reset mails need), then per account, per IP and per address. Returns the reply when refused.
   */
  function loginMailGate(req: FastifyRequest, reply: FastifyReply, row: UserRow, address: string) {
    const day = limiters.loginMailDay.blockedFor('all');
    if (day)
      return reply
        .code(503)
        .header('Retry-After', String(day))
        .send({ error: 'login_mail_busy', message: 'Too many sign-in emails were sent today. Try again later.', retryAfter: day });
    const wait = Math.max(
      limiters.loginMailAccount.blockedFor(row.callsign),
      limiters.loginMailIp.blockedFor(req.ip),
      limiters.loginMailAddress.blockedFor(address),
    );
    if (wait) return tooMany(reply, wait);
    limiters.loginMailAccount.hit(row.callsign);
    limiters.loginMailIp.hit(req.ip);
    limiters.loginMailAddress.hit(address);
    limiters.loginMailDay.hit('all');
    return null;
  }
  /** The language the visitor has selected in the UI right now (validated), else the account's. */
  const uiLang = (v: unknown): Lang | null => (LANGS.includes(v as Lang) ? (v as Lang) : null);
  function mailLoginCode(row: UserRow, address: string, code: string, chosen: Lang | null) {
    const lang = chosen ?? asLang(row.lang);
    ctx.mailer.enqueue(
      loginCodeEmail(address, { callsign: row.callsign, firstName: row.first_name }, code, LOGIN_CODE_TTL_MS / 60000, `${ctx.publicUrl.replace(/\/+$/, '')}/login?forgot=1`, lang, ctx.publicUrl),
    );
  }

  /** After a correct password: create a challenge, mail the code, hand the browser its token. No session yet. */
  function sendLoginCode(req: FastifyRequest, reply: FastifyReply, row: UserRow, address: string, chosen: Lang | null) {
    const refused = loginMailGate(req, reply, row, address);
    if (refused) return refused;
    const token = newToken();
    const binder = newToken();
    const code = newCode();
    const tokenHash = hashToken(token, ctx.secret);
    const now = ctx.now();
    db.transaction(() => {
      db.prepare(
        'INSERT INTO login_challenges(user_id, token_hash, binder_hash, code_hash, email, created_at, code_sent_at, expires_at, attempts) VALUES (?,?,?,?,?,?,?,?,0)',
      ).run(row.id, tokenHash, hashToken(binder, ctx.secret), hashCode(code, row.id, `login:${tokenHash}`, ctx.secret), address, now, now, now + LOGIN_CODE_TTL_MS);
      // a few parallel sign-ins (phone + computer) are fine; older ones are dropped
      db.prepare('DELETE FROM login_challenges WHERE user_id = ? AND id NOT IN (SELECT id FROM login_challenges WHERE user_id = ? ORDER BY id DESC LIMIT 3)').run(row.id, row.id);
    })();
    reply.setCookie(LOGIN_COOKIE, binder, { httpOnly: true, sameSite: 'strict', secure: ctx.secureCookie, path: '/api/auth/login', maxAge: LOGIN_CHALLENGE_MAX_MS / 1000 });
    mailLoginCode(row, address, code, chosen);
    return reply.send({
      needsCode: true,
      challenge: token,
      email: row.callsign === ADMIN_USERNAME ? '' : maskEmail(address),
      resendAfter: RESEND_COOLDOWN_MS / 1000,
      codeMinutes: LOGIN_CODE_TTL_MS / 60000,
    });
  }

  /** The challenge of this browser (token from the page + binder cookie), or null. A wrong token never touches any counter. */
  function challengeOf(req: FastifyRequest, token: unknown): ChallengeRow | 'replaced' | null {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const row = db.prepare('SELECT * FROM login_challenges WHERE token_hash = ?').get(hashToken(token, ctx.secret)) as ChallengeRow | undefined;
    if (!row) return null;
    const binder = req.cookies[LOGIN_COOKIE];
    // a second sign-in in this browser (another tab) replaced the binder cookie: the first tab's code is superseded
    if (!binder || !safeEqualHex(hashToken(binder, ctx.secret), row.binder_hash)) return 'replaced';
    return row;
  }
  const replacedMsg = 'This code was replaced by a newer one (another sign-in started in this browser).';

  app.post('/api/auth/login/verify', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const code = typeof b.code === 'string' ? b.code.replace(/\s/g, '') : '';
    const row = challengeOf(req, b.challenge);
    if (row === 'replaced') return bad(reply, 400, 'code_replaced', replacedMsg);
    if (!row) return bad(reply, 400, 'invalid_challenge', 'This sign-in attempt is not valid any more. Sign in again.');
    if (!/^\d{6}$/.test(code)) return bad(reply, 400, 'invalid_code', 'That code is not correct.', { attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - row.attempts) });
    const now = ctx.now();
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as UserRow | undefined;
    if (!user || row.created_at + LOGIN_CHALLENGE_MAX_MS <= now || mailAddressOf(user) !== row.email) {
      db.prepare('DELETE FROM login_challenges WHERE id = ?').run(row.id);
      return bad(reply, 400, 'code_expired', 'That code has expired. Sign in again.');
    }
    // only the code is stale: the challenge stays so a new code can be requested (resend) within the 30 minute cap
    if (row.expires_at <= now) return bad(reply, 400, 'code_expired', 'That code has expired. Ask for a new code.');
    if (row.attempts >= MAX_CODE_ATTEMPTS) return bad(reply, 400, 'code_locked', 'Too many wrong attempts. Sign in again.');
    if (!safeEqualHex(hashCode(code, user.id, `login:${row.token_hash}`, ctx.secret), row.code_hash)) {
      db.prepare('UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?').run(row.id);
      const left = MAX_CODE_ATTEMPTS - row.attempts - 1;
      if (left <= 0) return bad(reply, 400, 'code_locked', 'Too many wrong attempts. Sign in again.');
      return bad(reply, 400, 'invalid_code', 'That code is not correct.', { attemptsLeft: left });
    }
    // single use: whoever deletes the row first wins; a parallel or replayed request finds nothing
    if (db.prepare('DELETE FROM login_challenges WHERE id = ?').run(row.id).changes !== 1)
      return bad(reply, 400, 'invalid_challenge', 'This sign-in attempt is not valid any more. Sign in again.');
    db.prepare('DELETE FROM login_challenges WHERE user_id = ?').run(user.id);
    reply.clearCookie(LOGIN_COOKIE, { path: '/api/auth/login' });
    startSession(reply, user.id);
    if (user.callsign !== ADMIN_USERNAME) rememberBrowser(req, reply, user.id);
    return { user: publicUser(user) };
  });

  // A fresh code for the same challenge, at most once a minute (and within the mail caps).
  app.post('/api/auth/login/resend', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const row = challengeOf(req, (req.body as { challenge?: unknown } | null)?.challenge);
    if (row === 'replaced') return bad(reply, 400, 'code_replaced', replacedMsg);
    if (!row) return bad(reply, 400, 'invalid_challenge', 'This sign-in attempt is not valid any more. Sign in again.');
    const now = ctx.now();
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as UserRow | undefined;
    if (!user || row.created_at + LOGIN_CHALLENGE_MAX_MS <= now || mailAddressOf(user) !== row.email) {
      db.prepare('DELETE FROM login_challenges WHERE id = ?').run(row.id);
      return bad(reply, 400, 'invalid_challenge', 'This sign-in attempt is not valid any more. Sign in again.');
    }
    const cooling = row.code_sent_at + RESEND_COOLDOWN_MS - now;
    if (cooling > 0) return { ok: true, sent: false, resendAfter: Math.ceil(cooling / 1000) };
    const refused = loginMailGate(req, reply, user, row.email);
    if (refused) return refused;
    const code = newCode();
    db.prepare('UPDATE login_challenges SET code_hash = ?, code_sent_at = ?, expires_at = ?, attempts = 0 WHERE id = ?').run(
      hashCode(code, user.id, `login:${row.token_hash}`, ctx.secret), now, Math.min(now + LOGIN_CODE_TTL_MS, row.created_at + LOGIN_CHALLENGE_MAX_MS), row.id,
    );
    mailLoginCode(user, row.email, code, uiLang((req.body as { lang?: unknown } | null)?.lang));
    return { ok: true, sent: true, resendAfter: RESEND_COOLDOWN_MS / 1000 };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token, ctx.secret));
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post('/api/auth/forgot', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const mailWait = limiters.mailIp.hit(req.ip);
    if (mailWait) return tooMany(reply, mailWait);
    const id = (req.body as { identifier?: unknown } | null)?.identifier;
    const pageLang = uiLang((req.body as { lang?: unknown } | null)?.lang);
    let u: UserRow | undefined;
    if (typeof id === 'string') {
      const email = id.includes('@') ? normalizeEmail(id) : null;
      const cs = id.includes('@') ? null : normalizeUsername(id, ctx.cfg.allowedPrefixes);
      if (email) u = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
      else if (cs) u = byName(cs);
    }
    // Pending (never verified, non-legacy) accounts do not exist for this purpose.
    const to = u ? mailAddressOf(u) : null;
    if (u && to && (u.email_verified === 1 || u.legacy === 1)) {
      const last = db
        .prepare("SELECT created_at FROM email_codes WHERE user_id = ? AND purpose = 'reset' ORDER BY id DESC LIMIT 1")
        .get(u.id) as { created_at: number } | undefined;
      const cooling = last && ctx.now() - last.created_at < RESEND_COOLDOWN_MS;
      if (!cooling && ctx.limiters.mailAddress.hit(to) === 0) {
        const token = newToken();
        db.transaction(() => {
          db.prepare("DELETE FROM email_codes WHERE user_id = ? AND purpose = 'reset'").run(u!.id);
          db.prepare('INSERT INTO email_codes(user_id, purpose, code_hash, email, expires_at, attempts, created_at) VALUES (?,?,?,?,?,0,?)').run(
            u!.id, 'reset', hashToken(token, ctx.secret), to, ctx.now() + RESET_TTL_MS, ctx.now(),
          );
        })();
        const link = `${ctx.publicUrl.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
        ctx.mailer.enqueue(resetEmail(to, { callsign: u.callsign, firstName: u.first_name }, link, pageLang ?? asLang(u.lang), ctx.publicUrl));
      }
    }
    return { ok: true };
  });

  app.post('/api/auth/reset', async (req, reply) => {
    const ipWait = limiters.authIp.hit(req.ip);
    if (ipWait) return tooMany(reply, ipWait);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const invalid = () => bad(reply, 400, 'invalid_token', 'This reset link is invalid or has expired.');
    if (typeof b.token !== 'string' || b.token.length < 20 || b.token.length > 100) return invalid();
    const row = db
      .prepare("SELECT * FROM email_codes WHERE purpose = 'reset' AND code_hash = ?")
      .get(hashToken(b.token, ctx.secret)) as { id: number; user_id: number; email: string; expires_at: number } | undefined;
    if (!row) return invalid();
    if (row.expires_at <= ctx.now()) {
      db.prepare('DELETE FROM email_codes WHERE id = ?').run(row.id);
      return invalid();
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as UserRow | undefined;
    if (!user || mailAddressOf(user) !== row.email) return invalid();
    const problem = checkPassword(b.password, { callsign: user.callsign, email: row.email });
    if (problem) return bad(reply, 400, problem, PASSWORD_MESSAGES[problem]);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, email_verified = 1 WHERE id = ?').run(hashPassword(b.password as string), user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM email_codes WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM login_challenges WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').run(user.id);
    })();
    return { ok: true };
  });

  app.get('/api/me', async (req) => ({ user: currentUser(ctx, req) }));

  app.post('/api/me/password', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const key = String(u.id);
    const wait = limiters.pwChange.blockedFor(key);
    if (wait) return tooMany(reply, wait);
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id) as { password_hash: string };
    if (typeof b.current !== 'string' || !verifyPassword(b.current, row.password_hash)) {
      limiters.pwChange.fail(key);
      return bad(reply, 403, 'wrong_current_password', 'The current password is wrong.');
    }
    limiters.pwChange.reset(key);
    const problem = checkPassword(b.next, { callsign: u.callsign, email: u.email });
    if (problem) return bad(reply, 400, problem, PASSWORD_MESSAGES[problem]);
    const keep = hashToken(req.cookies[COOKIE] ?? '', ctx.secret);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.next as string), u.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, keep);
      db.prepare('DELETE FROM login_challenges WHERE user_id = ?').run(u.id);
      db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').run(u.id);
    })();
    return { ok: true };
  });

  // Legacy accounts (no verified email): add an email and get a code.
  app.post('/api/me/email', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    if (u.emailVerified || u.role === 'admin') return bad(reply, 409, 'email_already_verified', 'Your email is already verified.');
    const email = normalizeEmail((req.body as { email?: unknown } | null)?.email);
    if (!email) return bad(reply, 400, 'invalid_email', 'Invalid email address.');
    const wait = limiters.mailIp.hit(req.ip);
    if (wait) return tooMany(reply, wait);
    const owner = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
    if (owner && owner.id !== u.id) return bad(reply, 409, 'email_taken', 'That email address is already registered.');
    if (u.email !== email) db.prepare("UPDATE users SET email = ? WHERE id = ?").run(email, u.id);
    const r = sendVerifyCode({ id: u.id, callsign: u.callsign, email, lang: uiLang((req.body as { lang?: unknown } | null)?.lang) ?? u.lang, firstName: u.firstName }, u.email !== email);
    if (r === 'limited') return tooMany(reply, 3600);
    return { ok: true, resendAfter: RESEND_COOLDOWN_MS / 1000, email };
  });

  app.post('/api/me/name', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    if (u.role === 'admin') return bad(reply, 403, 'forbidden', 'The admin account has no name.');
    const names = readNames((req.body ?? {}) as Record<string, unknown>);
    if ('error' in names) return bad(reply, 400, names.error, names.message);
    db.prepare('UPDATE users SET first_name = ?, last_name = ? WHERE id = ?').run(names.first, names.last, u.id);
    return { ok: true, firstName: names.first, lastName: names.last };
  });

  /** "Sign out of all devices": every session and every remembered browser of this account, this one included. */
  app.post('/api/me/sign-out-everywhere', async (req, reply) => {
    const u = currentUser(ctx, req);
    if (!u) return bad(reply, 401, 'unauthorized', 'Please log in.');
    db.transaction(() => {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').run(u.id);
      db.prepare('DELETE FROM login_challenges WHERE user_id = ?').run(u.id);
    })();
    reply.clearCookie(COOKIE, { path: '/' });
    reply.clearCookie(TRUSTED_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.post('/api/me/lang', async (req, reply) => {
    const u = requireUser(ctx, req, reply);
    if (!u) return reply;
    const lang = (req.body as { lang?: unknown } | null)?.lang;
    if (!LANGS.includes(lang as Lang)) return bad(reply, 400, 'invalid_lang', 'Unsupported language.');
    db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(lang as Lang, u.id);
    return { ok: true, lang };
  });
  return { purgeStale };
}

