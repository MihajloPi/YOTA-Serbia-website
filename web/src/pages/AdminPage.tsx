import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api, type AdminUser } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { useTerm } from '../lib/terms';
import { mergeSpans, type Span } from '../lib/spans';
import { BandChip } from '../components/BandChip';
import { AdminBookingDialog, type AdminDraft } from '../components/AdminBookingDialog';
import { ChangePassword } from '../components/ChangePassword';
import { EmailLang } from '../components/EmailLang';
import { AdminLogs } from '../components/AdminLogs';
import { SLOT_MS, fmtLocalRange, fmtUtcRange } from '../lib/time';
import { nowMs } from '../lib/clock';

export function AdminPage() {
  const { user, config, bookings, removeIds, tzMode, localTz } = useApp();
  const { t } = useI18n();
  const errText = useErrorText();
  const term = useTerm();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<AdminDraft | null>(null);
  const spans = useMemo(() => mergeSpans(bookings, config?.modes, config?.bands), [bookings, config]);

  const load = useCallback(async () => {
    try { setUsers((await api.adminUsers()).users); } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (user?.role === 'admin') void load(); }, [user, load, bookings]);
  if (!user || user.role !== 'admin') return <Navigate to="/" replace />;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setMsg({ ok: true, text: ok }); await load(); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
  };
  const nameOf = (callsign: string) => {
    const u = users.find((x) => x.callsign === callsign);
    return u ? `${u.firstName} ${u.lastName}`.trim() : '';
  };
  const delUser = (u: AdminUser) => {
    if (!confirm(t('admin.confirmDeleteUser', { callsign: u.callsign }))) return;
    void run(async () => { await api.adminDeleteUser(u.id); removeIds(bookings.filter((b) => b.callsign === u.callsign).map((b) => b.id)); }, t('admin.deleted', { callsign: u.callsign }));
  };
  const reset = (u: AdminUser) => {
    const pw = prompt(t('admin.promptPw', { callsign: u.callsign }));
    if (pw) void run(() => api.adminResetPassword(u.id, pw), t('admin.pwReset', { callsign: u.callsign }));
  };
  const delSpan = (s: Span) => {
    if (!confirm(t('admin.confirmDeleteBooking', { callsign: s.callsign, station: s.station, band: s.bands.map(term).join('+'), mode: s.modes.map(term).join('+') }))) return;
    void run(async () => { await api.cancel(s.ids); removeIds(s.ids); }, t('admin.bookingDeleted'));
  };
  const newBooking = () => {
    const start = Math.floor(Math.max(nowMs(), Date.parse(config!.startUtc)) / SLOT_MS) * SLOT_MS;
    setDraft({ station: config!.callsigns[0], startMs: start, endMs: start + 2 * SLOT_MS });
  };
  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>{t('nav.admin')}</h1>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.text}</div>}
      <section className="card" aria-labelledby="au">
        <h2 id="au">{t('admin.users', { n: users.length })}</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t('auth.callsign')}</th><th>{t('admin.name')}</th><th>{t('auth.email')}</th><th>{t('admin.role')}</th><th>{t('admin.blocks')}</th><th>{t('admin.strikes')}</th><th /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="mono">{u.callsign}</td>
                  <td>{u.firstName} {u.lastName}</td>
                  <td>{u.email ?? ''} {u.email && !u.emailVerified && <span className="muted">({t('admin.unverified')})</span>}</td>
                  <td>{u.role === 'admin' ? t('role.admin') : t('role.user')}</td><td>{u.blocks}</td>
                  <td>{u.strikes} {u.banned && <span className="pill">{t('admin.banned')}</span>}</td>
                  <td className="row">
                    {u.banned && <button className="btn small" onClick={() => void run(() => api.adminUnban(u.id), t('admin.unbanned', { callsign: u.callsign }))}>{t('admin.unban')}</button>}
                    {u.strikes > 0 && <button className="btn small" onClick={() => void run(() => api.adminRemoveStrike(u.id), t('admin.strikeRemoved', { callsign: u.callsign }))}>{t('admin.removeStrike')}</button>}
                    {u.id !== user.id && <button className="btn small" onClick={() => reset(u)}>{t('admin.resetPw')}</button>}
                    {u.id !== user.id && <button className="btn small danger" onClick={() => delUser(u)}>{t('admin.delete')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card" style={{ marginTop: 16 }} aria-labelledby="ab">
        <div className="row between">
          <h2 id="ab">{t('admin.bookings', { n: spans.length })}</h2>
          <div className="row">
            <button type="button" className="btn small primary" onClick={newBooking}>{t('admin.newBooking')}</button>
            <a className="btn small" href="/api/admin/bookings.csv">{t('admin.exportCsv')}</a>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t('admin.station')}</th><th>{t('admin.operator')}</th><th>{t('admin.when', { zone: 'UTC' })}</th><th>{t('admin.bandMode')}</th><th>{t('note.label')}</th><th /></tr></thead>
            <tbody>
              {spans.map((s) => (
                <tr key={s.key}>
                  <td className="mono">{s.station}</td><td className="mono">{s.callsign}<div className="muted">{nameOf(s.callsign)}</div></td>
                  <td>{fmtUtcRange(s.startMs, s.endMs)}{tzMode === 'local' && <div className="muted">{fmtLocalRange(s.startMs, s.endMs, localTz)}</div>}</td>
                  <td><BandChip bands={s.bands} modes={s.modes} /></td>
                  <td className="note-text">{s.note}</td>
                  <td className="row">
                    <button className="btn small" onClick={() => setDraft({ span: s, station: s.station, startMs: s.startMs, endMs: s.endMs })}>{t('admin.edit')}</button>
                    <button className="btn small danger" onClick={() => delSpan(s)}>{t('admin.delete')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <AdminLogs />
      <div className="grid two" style={{ marginTop: 16 }}>
        <section className="card">
          <h2>{t('nav.gallery')}</h2>
          <p className="muted">{t('admin.galleryHint')}</p>
          <Link className="btn" to="/gallery">{t('admin.openGallery')}</Link>
        </section>
        <section className="card"><h2>{t('slots.account')}</h2><EmailLang /><ChangePassword /></section>
      </div>
      {draft && <AdminBookingDialog draft={draft} onClose={() => setDraft(null)} />}
    </div>
  );
}
