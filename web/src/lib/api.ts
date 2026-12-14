export interface EventConfig {
  year: number; callsigns: string[]; allowedPrefixes: string[]; bands: string[]; /** frequency text per band, e.g. {"20m": "14"} */ bandMhz?: Record<string, string>; modes: string[]; startUtc: string; endUtc: string; cancelLockHours: number; now: string;
}
export interface Booking { id: number; station: string; callsign: string; band: string; mode: string; start: string; end: string; note: string }
export interface GalleryImage { id: number; url: string; thumbUrl: string; width: number; height: number; sender: string; date: string; note: string }
export interface Caption { sender: string; date: string; note: string }
export interface BookingInput { userId: number; station: string; bands: string[]; modes: string[]; start: string; end: string; note: string }
export interface LogStatus { banned: boolean; strikes: number; limit: number; pending: { station: string; start: string; end: string; deadline: string }[] }
export type LangCode = 'sr-Latn' | 'hu' | 'en';
export interface LogEntry { firstName?: string; lastName?: string; id: number; callsign: string; station: string; note: string; filename: string; size: number; qsos: number; forwarded: boolean; createdAt: string }
export interface LoginChallenge { needsCode: true; challenge: string; email: string; resendAfter: number; codeMinutes: number }
export type LoginResult = { user: User } | LoginChallenge;
export interface User { id: number; callsign: string; role: 'user' | 'admin'; email: string | null; emailVerified: boolean; lang: LangCode; banned?: boolean; firstName: string; lastName: string }
export interface AdminUser { id: number; callsign: string; email: string | null; emailVerified: boolean; role: string; createdAt: string; blocks: number; banned: boolean; strikes: number; firstName: string; lastName: string }

/** Every server error is { error, code, message, ...extra }. Clients translate by `code`; `message` is an English fallback. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data: Record<string, unknown> = {}) { super(message); }
  get retryAfter(): number | undefined { return typeof this.data.retryAfter === 'number' ? this.data.retryAfter : undefined; }
}

/** Fired when a request is refused because the session no longer exists. */
export const AUTH_LOST = 'yota:auth-lost';

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const raw = typeof Blob !== 'undefined' && body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : undefined,
      body: body === undefined ? undefined : raw ? (body as Blob) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'Network error. Check your connection.');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401 && !url.startsWith('/api/auth/')) window.dispatchEvent(new Event(AUTH_LOST));
  if (!res.ok) throw new ApiError(res.status, String(data.code ?? data.error ?? 'error'), String(data.message ?? `Request failed (${res.status})`), data);
  return data as T;
}

export interface Pending { needsVerification: true; callsign: string; email: string; resendAfter: number; pendingToken: string }

export const api = {
  config: () => call<EventConfig>('GET', '/api/config'),
  me: () => call<{ user: User | null }>('GET', '/api/me'),
  login: (callsign: string, password: string, lang?: LangCode) => call<LoginResult>('POST', '/api/auth/login', { callsign, password, lang }),
  loginVerify: (challenge: string, code: string) => call<{ user: User }>('POST', '/api/auth/login/verify', { challenge, code }),
  loginResend: (challenge: string, lang?: LangCode) => call<{ ok: true; sent: boolean; resendAfter: number }>('POST', '/api/auth/login/resend', { challenge, lang }),
  register: (callsign: string, email: string, password: string, lang: LangCode, firstName: string, lastName: string) =>
    call<Pending>('POST', '/api/auth/register', { callsign, email, password, lang, firstName, lastName }),
  setName: (firstName: string, lastName: string) => call<{ firstName: string; lastName: string }>('POST', '/api/me/name', { firstName, lastName }),
  verify: (callsign: string, code: string, pendingToken?: string) => call<{ user: User }>('POST', '/api/auth/verify', { callsign, code, pendingToken }),
  resend: (callsign: string, pendingToken?: string, lang?: LangCode) => call<{ ok: true; resendAfter: number }>('POST', '/api/auth/resend', { callsign, pendingToken, lang }),
  forgot: (identifier: string, lang?: LangCode) => call<{ ok: true }>('POST', '/api/auth/forgot', { identifier, lang }),
  resetPassword: (token: string, password: string) => call<{ ok: true }>('POST', '/api/auth/reset', { token, password }),
  setEmail: (email: string, lang?: LangCode) => call<{ ok: true; resendAfter: number; email: string }>('POST', '/api/me/email', { email, lang }),
  setLang: (lang: LangCode) => call('POST', '/api/me/lang', { lang }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  signOutEverywhere: () => call<{ ok: true }>('POST', '/api/me/sign-out-everywhere'),
  changePassword: (current: string, next: string) => call('POST', '/api/me/password', { current, next }),
  bookings: () => call<{ bookings: Booking[] }>('GET', '/api/bookings'),
  book: (p: { station: string; bands: string[]; modes: string[]; start: string; end: string; lang?: LangCode }) =>
    call<{ bookings: Booking[] }>('POST', '/api/bookings', p),
  cancel: (ids: number[]) => call<{ ids: number[] }>('POST', '/api/bookings/cancel', { ids }),
  adminUsers: () => call<{ users: AdminUser[] }>('GET', '/api/admin/users'),
  adminDeleteUser: (id: number) => call('DELETE', `/api/admin/users/${id}`),
  adminResetPassword: (id: number, password: string) => call('POST', `/api/admin/users/${id}/password`, { password }),
  adminCreateBooking: (p: BookingInput) => call<{ bookings: Booking[]; removedIds: number[] }>('POST', '/api/admin/bookings', p),
  adminUpdateBooking: (ids: number[], p: BookingInput) => call<{ bookings: Booking[]; removedIds: number[] }>('PUT', '/api/admin/bookings', { ids, ...p }),
  adminSetNote: (ids: number[], note: string) => call<{ bookings: Booking[] }>('POST', '/api/admin/bookings/note', { ids, note }),
  logUpload: (file: Blob, p: { station: string; filename: string; note: string }) =>
    call<{ log: LogEntry }>('POST', `/api/logs?${new URLSearchParams(p)}`, file),
  logStatus: () => call<LogStatus>('GET', '/api/my/log-status'),
  adminUnban: (id: number) => call('POST', `/api/admin/users/${id}/unban`),
  adminRemoveStrike: (id: number) => call('POST', `/api/admin/users/${id}/remove-strike`),
  myLogs: () => call<{ logs: LogEntry[] }>('GET', '/api/my/logs'),
  adminLogs: () => call<{ logs: LogEntry[] }>('GET', '/api/admin/logs'),
  adminForwardLog: (id: number, forwarded: boolean) => call('PATCH', `/api/admin/logs/${id}`, { forwarded }),
  adminDeleteLog: (id: number) => call('DELETE', `/api/admin/logs/${id}`),
  gallery: () => call<{ images: GalleryImage[] }>('GET', '/api/gallery'),
  galleryUpload: (file: Blob) => call<{ image: GalleryImage }>('POST', '/api/admin/gallery', file),
  galleryCaption: (id: number, c: Caption) => call<{ image: GalleryImage }>('PATCH', `/api/admin/gallery/${id}`, c),
  galleryDelete: (id: number) => call('DELETE', `/api/admin/gallery/${id}`),
};
