import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api, type LogEntry, type LogStatus } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { fmtDateTime, fmtLocalRange, fmtUtcRange, zoneTag } from '../lib/time';
import { useZoneLabel } from '../lib/zone';

const MAX_BYTES = 5 * 1024 * 1024;

/** Verified operators send their ADIF/Cabrillo log to the site administrator. */
export function SendLogPage() {
  const { user, config, tz, localTz } = useApp();
  const { t } = useI18n();
  const zone = useZoneLabel();
  const errText = useErrorText();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [status, setStatus] = useState<LogStatus | null>(null);
  const [station, setStation] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const allowed = !!user?.emailVerified && user.role !== 'admin';

  const load = useCallback(async () => {
    try {
      const [l, s] = await Promise.all([api.myLogs(), api.logStatus()]);
      setLogs(l.logs); setStatus(s);
    } catch (e) { setMsg({ ok: false, text: errText(e) }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (!user) return <Navigate to="/login?needlogin=1" replace />;
  if (user.role === 'admin') return <Navigate to="/admin" replace />;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!file || busy) return;
    if (file.size > MAX_BYTES) { setMsg({ ok: false, text: t('err.payload_too_large') }); return; }
    setBusy(true); setMsg(null);
    try {
      await api.logUpload(file, { station: station || config!.callsigns[0], filename: file.name, note });
      setMsg({ ok: true, text: t('log.sent') });
      setNote(''); setFile(null);
      if (input.current) input.current.value = '';
      await load();
    } catch (ex) { setMsg({ ok: false, text: errText(ex) }); }
    setBusy(false);
  }

  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>{t('log.title')}</h1>
      <p className="muted">{t('log.intro')}</p>
      <p className="summary">{t('log.rule')}</p>
      {status?.banned && <div className="alert error" role="alert">{t('log.banned')}</div>}
      {status && (
        <section className="card" style={{ marginBottom: 16 }} aria-labelledby="due">
          <h2 id="due">{t('log.pending')}</h2>
          <p>{t('log.strikes', { n: status.strikes, limit: status.limit })}</p>
          {status.pending.length === 0 ? <p className="muted">{t('log.pendingNone')}</p> : (
            <ul className="slot-list">
              {status.pending.map((s) => (
                <li key={`${s.station}${s.start}`} className="slot-card">
                  <span className="mono slot-station">{s.station}</span>
                  <div>{t('log.sessionLine', { utc: fmtUtcRange(Date.parse(s.start), Date.parse(s.end)), local: fmtLocalRange(Date.parse(s.start), Date.parse(s.end), localTz) })}</div>
                  <b>{t('log.deadlineLine', { utc: `${fmtDateTime(Date.parse(s.deadline), 'UTC')} UTC`, local: `${fmtDateTime(Date.parse(s.deadline), localTz)} (${zoneTag(localTz, Date.parse(s.deadline))})` })}</b>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!user.emailVerified ? (
        <div className="alert error" role="alert">{t('verify.banner')} <Link to="/verify-email">{t('verify.go')}</Link></div>
      ) : (
        <>
          <form className="card card-festive" onSubmit={send}>
            <div className="field">
              <label htmlFor="log-station">{t('log.station')}</label>
              <select id="log-station" value={station || config?.callsigns[0]} onChange={(e) => setStation(e.target.value)}>
                {config?.callsigns.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="log-file">{t('log.file')}</label>
              <input id="log-file" ref={input} type="file" accept=".adi,.adif,.log,.cbr" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />
              <p className="hint">{t('log.fileHint')}</p>
            </div>
            <div className="field">
              <label htmlFor="log-note">{t('log.note')}</label>
              <input id="log-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</div>}
            <button className="btn primary" disabled={busy || !file}>{busy ? t('common.wait') : t('log.send')}</button>
          </form>
          <section className="card" style={{ marginTop: 16 }} aria-labelledby="mylogs">
            <h2 id="mylogs">{t('log.mine')}</h2>
            {logs.length === 0 ? <p className="muted">{t('log.none')}</p> : (
              <ul className="slot-list">
                {logs.map((l) => (
                  <li key={l.id} className="slot-card">
                    <div className="slot-main">
                      <span className="mono slot-station">{l.station}</span>
                      <span className="pill">{l.forwarded ? t('log.forwarded') : t('log.received')}</span>
                    </div>
                    <div className="mono note-text">{l.filename}</div>
                    <div className="muted">{fmtDateTime(Date.parse(l.createdAt), tz)} {zone.full} · {t('log.qsos', { n: l.qsos })} · {Math.ceil(l.size / 1024)} kB</div>
                    {l.note && <div className="note-text">{l.note}</div>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
