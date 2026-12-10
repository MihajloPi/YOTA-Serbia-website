import { scryptSync, randomBytes, randomInt, timingSafeEqual, createHash, createHmac } from 'node:crypto';

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(key, expected);
}

/** Used to keep login timing similar for unknown callsigns. */
export const DUMMY_HASH = hashPassword('dummy-password-for-timing');

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string, secret: string): string {
  return createHash('sha256').update(secret).update(':').update(token).digest('hex');
}

/** 6-digit numeric code from the OS CSPRNG, zero padded. */
export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashCode(code: string, userId: number, purpose: string, secret: string): string {
  return createHmac('sha256', secret).update(`${purpose}:${userId}:${code}`).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * Serbian callsigns only: <allowed prefix><digit><1-4 letters>, e.g. YU1ABC, YT7XY.
 * Input must be pure ASCII before upper-casing (blocks Cyrillic/Unicode lookalikes and
 * case-mapping tricks such as dotless i). Only leading/trailing whitespace is trimmed;
 * "/P" style suffixes are deliberately NOT accepted (they would create a second identity).
 */
export function callsignRegex(prefixes: string[]): RegExp {
  const alt = prefixes.map((p) => p.toUpperCase().replace(/[^A-Z0-9]/g, '')).join('|');
  return new RegExp(`^(?:${alt})[0-9][A-Z]{1,4}$`);
}
export function normalizeCallsign(s: unknown, prefixes: string[]): string | null {
  if (typeof s !== 'string' || s.length > 40) return null;
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7F]/.test(s)) return null;
  const c = s.trim().toUpperCase();
  return callsignRegex(prefixes).test(c) ? c : null;
}

/** The one reserved account name that is not a callsign (case-insensitive). */
export const ADMIN_USERNAME = 'admin';
export function isAdminName(s: unknown): boolean {
  return typeof s === 'string' && s.length <= 40 && !/[^\x00-\x7F]/.test(s) && s.trim().toLowerCase() === ADMIN_USERNAME;
}
/** Account name: the reserved "admin", else a valid Serbian callsign (upper-cased), else null. */
export function normalizeUsername(s: unknown, prefixes: string[]): string | null {
  return isAdminName(s) ? ADMIN_USERNAME : normalizeCallsign(s, prefixes);
}
/** Why a callsign was refused: a well-formed callsign of another country, or not a callsign at all. */
export function callsignProblem(s: unknown, prefixes: string[]): 'foreign' | 'format' {
  if (typeof s !== 'string' || s.length > 40 || /[^\x00-\x7F]/.test(s)) return 'format';
  const c = s.trim().toUpperCase();
  if (!/^(?=.{3,8}$)[A-Z0-9]{1,2}[0-9][A-Z]{1,4}$/.test(c)) return 'format';
  return prefixes.some((p) => c.startsWith(p.toUpperCase())) ? 'format' : 'foreign';
}

/**
 * Token proving "I am the browser that registered (or I know the password)" for an unverified account.
 * Derived from the password hash, so a later re-registration (new password) invalidates every older token and
 * the owner's emailed code can never activate somebody else's password.
 */
export function pendingToken(userId: number, passwordHash: string, secret: string): string {
  return createHmac('sha256', secret).update(`pending:${userId}:${passwordHash}`).digest('base64url');
}
export function safeEqualStr(a: unknown, b: string): boolean {
  if (typeof a !== 'string' || a.length > 200) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Plain single-line user text: control/bidi/zero-width characters removed, whitespace collapsed. null = not a string or too long. */
/**
 * A first or last name: 1-50 characters of letters (any alphabet), spaces, hyphens and apostrophes.
 * Control characters, line breaks and anything URL-like are refused. Returns '' when missing, null when invalid.
 */
export function cleanName(v: unknown): string | null {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.length > 200 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v)) return null;
  const s = v.normalize('NFC').trim();
  if (s === '') return '';
  if ([...s].length > 50 || !/^[\p{L}\p{M} '\u2019-]+$/u.test(s) || !/\p{L}/u.test(s)) return null;
  return s;
}

export function cleanText(s: unknown, max: number): string | null {
  if (s === undefined || s === null) return '';
  if (typeof s !== 'string' || s.length > max * 4) return null;
  const out = s
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...out].length > max ? null : out;
}

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Trim + lower-case + strict ASCII validation; returns null when invalid. */
export function normalizeEmail(s: unknown): string | null {
  if (typeof s !== 'string' || s.length > 254) return null;
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7F]/.test(s)) return null;
  const e = s.trim().toLowerCase();
  return EMAIL_RE.test(e) && !e.includes('..') ? e : null;
}

const COMMON = new Set(
  `password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword 12345678 123456789 1234567890 12341234
11111111 00000000 87654321 qwerty123 qwertyui qwertyuiop qwerty12 qwerty1234 1q2w3e4r 1q2w3e4r5t 1qaz2wsx zaq12wsx iloveyou
letmein1 letmein123 welcome1 welcome123 admin123 administrator abc12345 abcd1234 abcdefgh asdfghjk asdfgh123 asdf1234 zxcvbnm1
monkey123 dragon123 football1 baseball1 superman1 sunshine1 princess1 trustno1 master123 shadow123 michael1 changeme changeme123
lozinka lozinka1 lozinka123 sifra123 sifra1234 srbija123 beograd123 yotayota yota2026 yota12345 radioamater ham12345 test1234
123123123 112233445566 987654321 123454321 0123456789 qazwsxedc 1qazxsw2 q1w2e3r4 q1w2e3r4t5 asdasdasd qweqweqwe zxczxczxc
aaaaaaa1 abcabcabc a1b2c3d4 passpass pass1234 passport computer internet samsung1 whatever starwars pokemon1 liverpool chelsea1
iloveyou1 welcome2 letmein12 adminadmin rootroot toortoor default1 guest1234 secret123 qwertz123 qwertzuiop asdfghjkl yxcvbnm1`
    .split(/\s+/)
    .filter(Boolean),
);

const BASE_WORDS = new Set(
  `password passw pasword lozinka sifra qwerty qwertz asdfgh zxcvbn admin administrator welcome letmein iloveyou monkey dragon
football baseball sunshine princess master shadow superman trustno srbija serbia beograd belgrade novisad partizan zvezda
crvenazvezda yota yotayota yotaserbia yotasrbija radio hamradio radioamater christmas bozic jelka changeme secret test hello`
    .split(/\s+/)
    .filter(Boolean),
);

export type PasswordProblem = 'invalid_password' | 'password_too_short' | 'password_whitespace' | 'password_common' | 'password_weak';
/** Returns null when OK, otherwise a stable error code. Passwords are never trimmed/modified when stored. */
export function checkPassword(pw: unknown, context: { callsign?: string | null; email?: string | null } = {}): PasswordProblem | null {
  if (typeof pw !== 'string' || pw.length > 200) return 'invalid_password';
  if (pw.trim().length === 0) return 'password_whitespace';
  if (pw.trim().length < 8) return 'password_too_short';
  const low = pw.trim().toLowerCase();
  if (COMMON.has(low)) return 'password_common';
  // common word followed by digits/punctuation ("Lozinka2026!", "P@ssw0rd99"), or digits only
  const base = low.replace(/[\d!?.@#$%&*_+=-]+$/, '').replace(/@/g, 'a').replace(/0/g, 'o').replace(/\$/g, 's').replace(/[^a-z]/g, '');
  if (BASE_WORDS.has(base) || (/^\d+$/.test(low) && low.length < 12)) return 'password_common';
  if (new Set(low).size < 3) return 'password_weak';
  if (context.callsign && low === context.callsign.toLowerCase()) return 'password_weak';
  if (context.email && low === context.email.toLowerCase()) return 'password_weak';
  return null;
}

export const PASSWORD_MESSAGES: Record<PasswordProblem, string> = {
  invalid_password: 'Password must be 8-200 characters.',
  password_too_short: 'Password must be at least 8 characters (spaces at the ends do not count).',
  password_whitespace: 'Password cannot be only spaces.',
  password_common: 'That password is too common. Choose a less guessable one.',
  password_weak: 'That password is too weak. Use a mix of different characters.',
};
