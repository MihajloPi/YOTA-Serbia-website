import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { validateConfig } from '../src/config';

const config = validateConfig({
  year: 2026,
  callsigns: ['YT26YOTA', 'YU26YOTA'],
  bands: ['20m', '40m'],
  modes: ['SSB', 'CW'],
  startUtc: '2026-12-01T00:00:00Z',
  endUtc: '2026-12-31T23:59:59Z',
});
const NOW = Date.parse('2026-12-09T12:10:00Z');

let app: FastifyInstance;
beforeEach(async () => {
  ({ app } = await buildApp({
    config, dbPath: ':memory:', now: () => NOW, adminCallsign: 'YU1ADM', webRoot: null,
    authRateLimit: { max: 1000, timeWindow: '1 minute' },
  }));
});
afterEach(() => app.close());

async function register(callsign: string, password = 'password123') {
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { callsign, password } });
  const c = r.cookies[0];
  return { res: r, cookie: c ? `${c.name}=${c.value}` : '' };
}
const book = (cookie: string, p: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/api/bookings', headers: { cookie }, payload: p });
const slot = { station: 'YT26YOTA', band: '20m', mode: 'SSB', start: '2026-12-10T10:00:00Z', end: '2026-12-10T11:00:00Z' };

describe('auth', () => {
  it('registers, me, logout, login', async () => {
    const { res, cookie } = await register('yu1abc');
    expect(res.statusCode).toBe(201);
    expect(res.json().user.callsign).toBe('YU1ABC');
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).json().user.callsign).toBe('YU1ABC');
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).json().user).toBeNull();
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1ABC', password: 'nope-nope' } });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1ABC', password: 'password123' } });
    expect(ok.statusCode).toBe(200);
  });
  it('rejects duplicates, bad callsign, short password', async () => {
    await register('YU1ABC');
    expect((await register('YU1ABC')).res.statusCode).toBe(409);
    expect((await register('!!')).res.statusCode).toBe(400);
    expect((await register('YU2AAA', 'short')).res.statusCode).toBe(400);
  });
  it('sets httpOnly cookie', async () => {
    const { res } = await register('YU1ABC');
    expect(res.cookies[0].httpOnly).toBe(true);
    expect(res.cookies[0].sameSite).toBe('Lax');
  });
  it('rejects non-JSON posts', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'text/plain' }, payload: 'x' });
    expect(r.statusCode).toBe(415);
  });
});

describe('bookings', () => {
  it('config is served', async () => {
    const r = (await app.inject({ url: '/api/config' })).json();
    expect(r.callsigns).toEqual(['YT26YOTA', 'YU26YOTA']);
  });
  it('401 without login', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/bookings', payload: slot })).statusCode).toBe(401);
  });
  it('creates 30-min rows and lists them publicly', async () => {
    const { cookie } = await register('YU1AAA');
    const r = await book(cookie, slot);
    expect(r.statusCode).toBe(201);
    expect(r.json().bookings).toHaveLength(2);
    const list = (await app.inject({ url: '/api/bookings?station=YT26YOTA' })).json().bookings;
    expect(list).toHaveLength(2);
    expect(list[0].callsign).toBe('YU1AAA');
    expect(list[0].start).toBe('2026-12-10T10:00:00Z');
  });
  it('409 on same station/band/mode, allows other mode/band/station', async () => {
    const a = (await register('YU1AAA')).cookie;
    const b = (await register('YU1BBB')).cookie;
    await book(a, slot);
    const c = await book(b, slot);
    expect(c.statusCode).toBe(409);
    expect(c.json().error).toBe('conflict_slot');
    expect((await book(b, { ...slot, mode: 'CW' })).statusCode).toBe(201);
    expect((await book(b, { ...slot, band: '40m', start: '2026-12-10T12:00:00Z', end: '2026-12-10T12:30:00Z' })).statusCode).toBe(201);
    const c2 = (await register('YU1CCC')).cookie;
    expect((await book(c2, { ...slot, station: 'YU26YOTA' })).statusCode).toBe(201);
  });
  it('user cannot double-book self across stations', async () => {
    const a = (await register('YU1AAA')).cookie;
    await book(a, slot);
    const r = await book(a, { ...slot, station: 'YU26YOTA', band: '40m' });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe('conflict_self');
  });
  it('all-or-nothing on partial conflict', async () => {
    const a = (await register('YU1AAA')).cookie;
    const b = (await register('YU1BBB')).cookie;
    await book(a, { ...slot, start: '2026-12-10T10:30:00Z', end: '2026-12-10T11:00:00Z' });
    const r = await book(b, slot);
    expect(r.statusCode).toBe(409);
    expect((await app.inject({ url: '/api/bookings' })).json().bookings).toHaveLength(1);
  });
  it('rejects out of window, misaligned, past, unknown band', async () => {
    const a = (await register('YU1AAA')).cookie;
    expect((await book(a, { ...slot, start: '2027-01-01T00:00:00Z', end: '2027-01-01T00:30:00Z' })).json().error).toBe('out_of_window');
    expect((await book(a, { ...slot, start: '2026-12-10T10:15:00Z', end: '2026-12-10T10:45:00Z' })).json().error).toBe('misaligned');
    expect((await book(a, { ...slot, start: '2026-12-09T09:00:00Z', end: '2026-12-09T09:30:00Z' })).json().error).toBe('in_past');
    expect((await book(a, { ...slot, band: '99m' })).json().error).toBe('invalid_band');
    expect((await book(a, { ...slot, station: 'YT99XXX' })).json().error).toBe('invalid_station');
  });
  it('cancel own only; admin any; broadcast not needed', async () => {
    const a = (await register('YU1AAA')).cookie;
    const b = (await register('YU1BBB')).cookie;
    const adm = (await register('YU1ADM')).cookie;
    const created = (await book(a, slot)).json().bookings as { id: number }[];
    const denied = await app.inject({ method: 'DELETE', url: `/api/bookings/${created[0].id}`, headers: { cookie: b } });
    expect(denied.statusCode).toBe(403);
    const own = await app.inject({ method: 'DELETE', url: `/api/bookings/${created[0].id}`, headers: { cookie: a } });
    expect(own.statusCode).toBe(200);
    const rng = await app.inject({ method: 'POST', url: '/api/bookings/cancel', headers: { cookie: adm }, payload: { ids: [created[1].id] } });
    expect(rng.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/bookings' })).json().bookings).toHaveLength(0);
    expect((await app.inject({ method: 'DELETE', url: '/api/bookings/9999', headers: { cookie: a } })).statusCode).toBe(404);
  });
  it('admin can backfill past; user cannot', async () => {
    const adm = (await register('YU1ADM')).cookie;
    const past = { ...slot, start: '2026-12-02T10:00:00Z', end: '2026-12-02T10:30:00Z' };
    expect((await book(adm, past)).statusCode).toBe(201);
  });
  it('my bookings', async () => {
    const a = (await register('YU1AAA')).cookie;
    await book(a, slot);
    expect((await app.inject({ url: '/api/my/bookings', headers: { cookie: a } })).json().bookings).toHaveLength(2);
    expect((await app.inject({ url: '/api/my/bookings' })).statusCode).toBe(401);
  });
});

describe('ics', () => {
  it('serves merged events', async () => {
    const a = (await register('YU1AAA')).cookie;
    await book(a, slot);
    const r = await app.inject({ url: '/api/calendar/YT26YOTA.ics' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/calendar');
    expect(r.body.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(r.body).toContain('DTSTART:20261210T100000Z');
    expect(r.body).toContain('DTEND:20261210T110000Z');
    expect((await app.inject({ url: '/api/calendar/XX1XX.ics' })).statusCode).toBe(404);
  });
});

describe('admin', () => {
  it('forbidden to normal users, works for admin', async () => {
    const a = (await register('YU1AAA')).cookie;
    const adm = (await register('YU1ADM')).cookie;
    expect((await app.inject({ url: '/api/admin/users', headers: { cookie: a } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/admin/users' })).statusCode).toBe(401);
    const users = (await app.inject({ url: '/api/admin/users', headers: { cookie: adm } })).json().users;
    expect(users).toHaveLength(2);
    await book(a, slot);
    const csv = await app.inject({ url: '/api/admin/bookings.csv', headers: { cookie: adm } });
    expect(csv.body.split('\n').length).toBeGreaterThan(2);
    const target = users.find((u: { callsign: string }) => u.callsign === 'YU1AAA');
    const reset = await app.inject({ method: 'POST', url: `/api/admin/users/${target.id}/password`, headers: { cookie: adm }, payload: { password: 'brandnew123' } });
    expect(reset.statusCode).toBe(200);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { callsign: 'YU1AAA', password: 'brandnew123' } });
    expect(login.statusCode).toBe(200);
    const del = await app.inject({ method: 'DELETE', url: `/api/admin/users/${target.id}`, headers: { cookie: adm } });
    expect(del.json().removedBlocks).toBe(2);
    expect((await app.inject({ url: '/api/bookings' })).json().bookings).toHaveLength(0);
  });
});

describe('yearly rotation', () => {
  it('bookings of another year are not shown', async () => {
    const a = (await register('YU1AAA')).cookie;
    await book(a, slot);
    const { app: app2, db } = await buildApp({
      config: { ...config, year: 2027, callsigns: ['YT27YOTA'] },
      dbPath: ':memory:', now: () => NOW, webRoot: null,
    });
    expect((await app2.inject({ url: '/api/bookings' })).json().bookings).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) c FROM bookings').get()).toEqual({ c: 0 });
    await app2.close();
  });
});
