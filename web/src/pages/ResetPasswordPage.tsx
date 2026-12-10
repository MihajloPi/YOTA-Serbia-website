import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { Slot } from '../lib/themeSlots';

export function ResetPasswordPage() {
  const { t } = useI18n();
  const errText = useErrorText();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [expired, setExpired] = useState(!token);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null);
    try { await api.resetPassword(token, password); setDone(true); }
    catch (ex) { setErr(errText(ex)); setExpired(ex instanceof ApiError && ex.code === 'invalid_token'); setBusy(false); }
  }
  return (
    <div className="container auth-layout">
      <div className="card card-festive auth-card">
        <h1 style={{ fontSize: '2rem' }}>{t('reset.title')}</h1>
        {done ? (
          <>
            <div className="alert ok" role="status">{t('reset.done')}</div>
            <Link className="btn primary" to="/login">{t('auth.login')}</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="field">
              <label htmlFor="newpw">{t('reset.newPassword')}</label>
              <input id="newpw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              <p className="hint">{t('auth.passwordHint')}</p>
            </div>
            {err && <div className="alert error" role="alert">{err}</div>}
            <button className="btn primary" style={{ width: '100%' }} disabled={busy || !token}>{busy ? t('common.wait') : t('reset.submit')}</button>
            {!token && <div className="alert error" role="alert">{t('err.invalid_token')}</div>}
            {expired && <p><Link className="btn" to="/login?forgot=1">{t('reset.requestNew')}</Link></p>}
          </form>
        )}
      </div>
      <Slot name="AuthArt" />
    </div>
  );
}
