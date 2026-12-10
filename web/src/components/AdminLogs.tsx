import { useCallback, useEffect, useState } from 'react';
import { api, type LogEntry } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { fmtDateTime } from '../lib/time';

export function AdminLogs() {
  const { tz } = useApp();
  const { t } = useI18n();
  const errText = useErrorText();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setLogs((await api.adminLogs()).logs); } catch (e) { setErr(errText(e)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try { await fn(); } catch (e) { setErr(errText(e)); }
    await load();
  };
  return (
    <section className="card" style={{ marginTop: 16 }} aria-labelledby="al">
      <h2 id="al">{t('admin.logs', { n: logs.length })}</h2>
      {err && <div className="alert error" role="alert">{err}</div>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>{t('admin.uploader')}</th><th>{t('admin.station')}</th><th>{t('admin.date')}</th><th>{t('admin.size')}</th><th>QSO</th><th>{t('note.label')}</th><th>{t('admin.forwarded')}</th><th /></tr></thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="mono">{l.callsign}<div className="muted">{l.firstName} {l.lastName}</div></td>
                <td className="mono">{l.station}</td>
                <td>{fmtDateTime(Date.parse(l.createdAt), tz)}</td>
                <td>{Math.ceil(l.size / 1024)} kB</td>
                <td>{l.qsos}</td>
                <td className="note-text">{l.note}</td>
                <td><input type="checkbox" aria-label={`${t('admin.forwarded')}: ${l.callsign} ${l.filename}`} checked={l.forwarded}
                  onChange={(e) => void run(() => api.adminForwardLog(l.id, e.target.checked))} /></td>
                <td className="row">
                  <a className="btn small" href={`/api/admin/logs/${l.id}/file`} download>{t('admin.download')}</a>
                  <button type="button" className="btn small danger" onClick={() => { if (confirm(t('admin.confirmDeleteLog', { callsign: l.callsign }))) void run(() => api.adminDeleteLog(l.id)); }}>{t('admin.delete')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
