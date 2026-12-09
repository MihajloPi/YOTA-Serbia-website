import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useApp } from '../lib/state';
import { mergeSpans, type Span } from '../lib/spans';
import { BandChip } from '../components/BandChip';
import { CopyField } from '../components/CopyField';
import { CancelDialog } from '../components/BookingDialog';
import { fmtDateTime, fmtTime } from '../lib/time';

export function MySlots() {
  const { user, bookings, config, tz } = useApp();
  const [cancelling, setCancelling] = useState<Span | null>(null);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const mine = useMemo(() => mergeSpans(bookings.filter((b) => b.callsign === user?.callsign)), [bookings, user]);
  if (!user) return <Navigate to="/login" replace />;
  const now = Date.now();
  const suffix = tz === 'UTC' ? 'UTC' : 'local';
  async function change(e: React.FormEvent) {
    e.preventDefault();
    try { await api.changePassword(cur, next); setMsg({ ok: true, text: 'Password changed.' }); setCur(''); setNext(''); }
    catch (ex) { setMsg({ ok: false, text: ex instanceof ApiError ? ex.message : 'Failed.' }); }
  }
  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>My slots</h1>
      <div className="card">
        {mine.length === 0 ? <p className="muted">You have no bookings yet. Open the calendar and tap a time to book.</p> : (
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Your bookings (times in {suffix})</caption>
              <thead><tr><th>Callsign</th><th>When ({suffix})</th><th>Band / mode</th><th /></tr></thead>
              <tbody>
                {mine.map((s) => (
                  <tr key={s.key}>
                    <td className="mono">{s.station}</td>
                    <td>{fmtDateTime(s.startMs, tz)} - {fmtTime(s.endMs, tz)}</td>
                    <td><BandChip band={s.band} mode={s.mode} /></td>
                    <td>{s.endMs > now && <button className="btn small danger" onClick={() => setCancelling(s)}>Cancel</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="grid two" style={{ marginTop: 16 }}>
        <section className="card">
          <h2>Calendar feeds</h2>
          <p className="muted">Subscribe once; the feed updates automatically.</p>
          {config?.callsigns.map((cs) => <CopyField key={cs} label={`${cs} (.ics)`} value={`${location.origin}/api/calendar/${cs}.ics`} />)}
        </section>
        <section className="card">
          <h2>Change password</h2>
          <form onSubmit={change}>
            <div className="field"><label htmlFor="cur">Current password</label><input id="cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></div>
            <div className="field"><label htmlFor="nxt">New password</label><input id="nxt" type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} required /></div>
            {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.text}</div>}
            <button className="btn">Change password</button>
          </form>
        </section>
      </div>
      {cancelling && <CancelDialog span={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}
