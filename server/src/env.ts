import { normalizeEmail } from './auth';

/** Base URL used in email links and for the Secure cookie flag. Follows PORT when PUBLIC_URL is unset/empty. */
export function resolvePublicUrl(env: { PUBLIC_URL?: string; PORT?: string; NODE_ENV?: string }): { url: string; warning: string | null } {
  const port = Number(env.PORT || 3000);
  const raw = (env.PUBLIC_URL ?? '').trim();
  const url = (raw || `http://localhost:${port}`).replace(/\/+$/, '');
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
    host = u.hostname;
  } catch {
    throw new Error(`PUBLIC_URL "${raw}" is not a valid http(s) URL.`);
  }
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '0.0.0.0';
  return {
    url,
    warning:
      env.NODE_ENV === 'production' && local
        ? `PUBLIC_URL is ${url}: links in emails will point to localhost and will not work for users. Set PUBLIC_URL to the public https address.`
        : null,
  };
}

/** ADMIN_EMAIL: null when unset; throws when set but invalid. */
export function resolveAdminEmail(value: string | undefined): string | null {
  if (!value || !value.trim()) return null;
  const e = normalizeEmail(value);
  if (!e) throw new Error('ADMIN_EMAIL is not a valid email address.');
  return e;
}
