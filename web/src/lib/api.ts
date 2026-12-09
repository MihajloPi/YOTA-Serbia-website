export interface EventConfig {
  year: number; callsigns: string[]; bands: string[]; modes: string[]; startUtc: string; endUtc: string; now: string;
}
export interface Booking { id: number; station: string; callsign: string; band: string; mode: string; start: string; end: string }
export interface User { id: number; callsign: string; role: 'user' | 'admin' }
export interface AdminUser { id: number; callsign: string; email: string | null; role: string; createdAt: string; blocks: number }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public slot?: string) { super(message); }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? `Request failed (${res.status})`, data.slot);
  return data as T;
}

export const api = {
  config: () => call<EventConfig>('GET', '/api/config'),
  me: () => call<{ user: User | null }>('GET', '/api/me'),
  login: (callsign: string, password: string) => call<{ user: User }>('POST', '/api/auth/login', { callsign, password }),
  register: (callsign: string, password: string, email?: string) =>
    call<{ user: User }>('POST', '/api/auth/register', { callsign, password, email: email || undefined }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  changePassword: (current: string, next: string) => call('POST', '/api/me/password', { current, next }),
  bookings: () => call<{ bookings: Booking[] }>('GET', '/api/bookings'),
  book: (p: { station: string; band: string; mode: string; start: string; end: string }) =>
    call<{ bookings: Booking[] }>('POST', '/api/bookings', p),
  cancel: (ids: number[]) => call<{ ids: number[] }>('POST', '/api/bookings/cancel', { ids }),
  adminUsers: () => call<{ users: AdminUser[] }>('GET', '/api/admin/users'),
  adminDeleteUser: (id: number) => call('DELETE', `/api/admin/users/${id}`),
  adminResetPassword: (id: number, password: string) => call('POST', `/api/admin/users/${id}/password`, { password }),
};
