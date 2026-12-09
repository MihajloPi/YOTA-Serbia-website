import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { ApiError, api, type AdminUser } from '../lib/api';
import { useApp } from '../lib/state';
import { mergeSpans, type Span } from '../lib/spans';
import { BandChip } from '../components/BandChip';
import { fmtDateTime, fmtTime } from '../lib/time';

export function AdminPage() {
  const { user, bookings, removeIds, tz } = useApp();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const spans = useMemo(() => mergeSpans(bookings), [bookings]);

  const load = useCallback(async () => {
    try { setUsers((await api.adminUsers()).users); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }, []);
  useEffect(() => { if (user?.role === 'admin') void load(); }, [user, load]);
  if (!user || user.role !== 'admin') return <Navigate to="/" replace />;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); }
    catch (e) { setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Failed.' }); }
  };
  const delUser = (u: AdminUser) => {
    if (!confirm(`Delete ${u.callsign} and all their bookings?`)) return;
    void run(async () => { await api.adminDeleteUser(u.id); removeIds(bookings.filter((b) => b.callsign === u.callsign).map((b) => b.id)); }, `Deleted ${u.callsign}.`);
  };
  const reset = (u: AdminUser) => {
    const pw = prompt(`New password for ${u.callsign} (min 8 chars)`);
    if (pw) void run(() => api.adminResetPassword(u.id, pw), `Password reset for ${u.callsign}.`);
  };
  const delSpan = (s: Span) => {
    if (!confirm(`Delete ${s.callsign} ${s.station} ${s.band} ${s.mode}?`)) return;
    void run(async () => { await api.cancel(s.ids); removeIds(s.ids); }, 'Booking deleted.');
  };
  const suffix = tz === 'UTC' ? 'UTC' : 'local';
  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>Admin</h1>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.text}</div>}
      <section className="card" aria-labelledby="au">
        <h2 id="au">Users ({users.length})</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Callsign</th><th>Email</th><th>Role</th><th>Blocks</th><th /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="mono">{u.callsign}</td><td>{u.email ?? ''}</td><td>{u.role}</td><td>{u.blocks}</td>
                  <td className="row">
                    <button className="btn small" onClick={() => reset(u)}>Reset password</button>
                    {u.id !== user.id && <button className="btn small danger" onClick={() => delUser(u)}>Delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card" style={{ marginTop: 16 }} aria-labelledby="ab">
        <div className="row between"><h2 id="ab">Bookings ({spans.length})</h2><a className="btn small" href="/api/admin/bookings.csv">Export CSV</a></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Station</th><th>Operator</th><th>When ({suffix})</th><th>Band / mode</th><th /></tr></thead>
            <tbody>
              {spans.map((s) => (
                <tr key={s.key}>
                  <td className="mono">{s.station}</td><td className="mono">{s.callsign}</td>
                  <td>{fmtDateTime(s.startMs, tz)} - {fmtTime(s.endMs, tz)}</td>
                  <td><BandChip band={s.band} mode={s.mode} /></td>
                  <td><button className="btn small danger" onClick={() => delSpan(s)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
