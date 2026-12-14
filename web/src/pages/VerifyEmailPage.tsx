import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { CodeEntry } from '../components/CodeEntry';
import { Slot } from '../lib/themeSlots';
import { useSignIn } from '../lib/signin';

/** For logged-in accounts without a verified email (accounts created before email became mandatory). */
export function VerifyEmailPage() {
  const { user } = useApp();
  const signIn = useSignIn();
  const { t, lang } = useI18n();
  const errText = useErrorText();
  const nav = useNavigate();
  const [email, setEmail] = useState(user?.email ?? '');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return <Navigate to="/login" replace />;
  if (user.emailVerified) return <Navigate to="/calendar" replace />;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { const r = await api.setEmail(email, lang); setSentTo(r.email); }
    catch (ex) { setErr(errText(ex)); }
    setBusy(false);
  }
  return (
    <div className="container auth-layout">
      <div className="card card-festive auth-card">
        <h1 style={{ fontSize: '2rem' }}>{t('verify.title')}</h1>
        <div className="alert ok" role="status">{t('verify.legacy')}</div>
        {sentTo ? (
          <CodeEntry callsign={user.callsign} email={sentTo} onVerified={(u) => { signIn(u); nav('/calendar'); }} onBack={() => setSentTo(null)} />
        ) : (
          <form onSubmit={send}>
            <div className="field">
              <label htmlFor="email">{t('auth.email')}</label>
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </div>
            {err && <div className="alert error" role="alert">{err}</div>}
            <button className="btn primary" style={{ width: '100%' }} disabled={busy}>{busy ? t('common.wait') : t('verify.sendCode')}</button>
          </form>
        )}
      </div>
      <Slot name="AuthArt" />
    </div>
  );
}
