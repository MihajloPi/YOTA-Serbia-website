import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, type User } from '../lib/api';
import { useApp, useNow } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { callsignProblem, isAdminName } from '../lib/callsign';
import { readSelection, useSignIn } from '../lib/signin';
import { CodeEntry } from '../components/CodeEntry';
import { Slot } from '../lib/themeSlots';
import { NameFields } from '../components/NameFields';

type View = 'login' | 'register' | 'verify' | 'forgot' | 'forgot-sent';
/** The unverified registration of THIS browser: the token is what allows the emailed code to be used here. */
interface PendingReg { callsign: string; email: string; wait: number; token: string; from: 'login' | 'register'; at: number }
const KEY = 'pendingReg';
function storedPending(): PendingReg | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as PendingReg | null;
    return p && Date.now() - p.at < 15 * 60_000 ? p : null;
  } catch { return null; }
}

export function AuthPage() {
  const { user, config } = useApp();
  const signIn = useSignIn();
  const { t, lang } = useI18n();
  const errText = useErrorText();
  const [params] = useSearchParams();
  const [pending, setPending] = useState<PendingReg | null>(storedPending);
  const [view, setView] = useState<View>(() =>
    params.get('forgot') === '1' ? 'forgot' : storedPending() ? 'verify' : params.get('register') === '1' ? 'register' : 'login');
  const [callsign, setCallsign] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const now = useNow(500);
  const nav = useNavigate();
  const home = (u: User) => (!u.emailVerified ? '/verify-email' : u.role === 'admin' && !readSelection() ? '/admin' : '/calendar');
  if (user) return <Navigate to={home(user)} replace />;
  const blockedFor = Math.max(0, Math.ceil((blockedUntil - now) / 1000));
  const prefixes = config?.allowedPrefixes ?? ['YT', 'YU'];
  const prefixText = prefixes.join(' / ');
  const adminSetup = view === 'register' && isAdminName(callsign);

  function fail(ex: unknown) {
    if (ex instanceof ApiError && ex.status === 429 && ex.retryAfter) setBlockedUntil(Date.now() + ex.retryAfter * 1000);
    setErr(errText(ex));
    setBusy(false);
  }
  function go(v: View) { setView(v); setErr(null); setBusy(false); }
  function toVerify(p: Omit<PendingReg, 'at'>) {
    const full = { ...p, at: Date.now() };
    sessionStorage.setItem(KEY, JSON.stringify(full));
    setPending(full);
    go('verify');
  }
  function leaveVerify() {
    sessionStorage.removeItem(KEY);
    // back to the form you came from, with everything you typed still there
    go(pending?.from ?? 'login');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || blockedFor > 0) return;
    setErr(null);
    if (view !== 'forgot') {
      const problem = callsignProblem(callsign, prefixes);
      if (problem) {
        setErr(t(problem === 'foreign' ? (view === 'register' ? 'auth.regForeign' : 'err.foreign_callsign') : 'err.invalid_callsign', { prefixes: prefixText, example: `${prefixes[0]}1ABC` }));
        return;
      }
    }
    setBusy(true);
    try {
      if (view === 'register') {
        const r = await api.register(callsign, adminSetup ? '' : email, password, lang, firstName, lastName);
        toVerify({ callsign: r.callsign, email: r.email, wait: r.resendAfter, token: r.pendingToken, from: 'register' });
      } else if (view === 'login') {
        const r = await api.login(callsign, password);
        signIn(r.user);
        nav(home(r.user));
      } else if (view === 'forgot') {
        await api.forgot(identifier);
        go('forgot-sent');
      }
    } catch (ex) {
      if (ex instanceof ApiError && ex.code === 'email_unverified' && ex.data.needsVerification) {
        toVerify({ callsign: String(ex.data.callsign ?? callsign), email: '', wait: Number(ex.data.resendAfter ?? 60), token: String(ex.data.pendingToken ?? ''), from: 'login' });
        return;
      }
      fail(ex);
    }
  }

  const heading = { login: t('auth.login'), register: t('auth.registerTitle'), verify: t('verify.title'), forgot: t('forgot.title'), 'forgot-sent': t('forgot.title') }[view];
  return (
    <div className="container auth-layout">
      <div className="card card-festive auth-card">
        <h1 style={{ fontSize: '2rem' }}>{heading}</h1>
        {params.get('expired') === '1' && view === 'login' && <div className="alert error" role="status">{t('auth.sessionEnded')}</div>}
        {view === 'verify' && pending && (
          <CodeEntry callsign={pending.callsign} email={pending.email || t('verify.yourEmail')} pendingToken={pending.token}
            admin={pending.callsign === 'admin'} initialWait={pending.wait}
            onVerified={(u) => { sessionStorage.removeItem(KEY); signIn(u); nav(home(u)); }} onBack={leaveVerify} />
        )}
        {view === 'forgot-sent' && (
          <>
            <div className="alert ok" role="status">{t('forgot.sent')}</div>
            <button className="btn" type="button" onClick={() => go('login')}>{t('forgot.backToLogin')}</button>
          </>
        )}
        {view === 'forgot' && (
          <form onSubmit={submit}>
            <p className="muted">{t('forgot.intro')}</p>
            <div className="field">
              <label htmlFor="identifier">{t('forgot.identifier')}</label>
              <input id="identifier" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoCapitalize="none" spellCheck={false} required autoComplete="username" />
            </div>
            {err && <div className="alert error" role="alert">{err}</div>}
            <button className="btn primary" style={{ width: '100%' }} disabled={busy || blockedFor > 0}>{blockedFor > 0 ? t('auth.retryIn', { s: blockedFor }) : busy ? t('common.wait') : t('forgot.submit')}</button>
            <p><button className="btn small" type="button" onClick={() => go('login')}>{t('forgot.backToLogin')}</button></p>
          </form>
        )}
        {(view === 'login' || view === 'register') && (
          <>
            {view === 'register' && <p className="muted">{t('auth.registerHelp')}</p>}
            <form onSubmit={submit} noValidate>
              <div className="field">
                <label htmlFor="callsign">{t('auth.callsign')}</label>
                <input id="callsign" value={callsign} onChange={(e) => setCallsign(e.target.value)} autoComplete="username" autoCapitalize="characters" spellCheck={false} required placeholder={`${prefixes[0]}1ABC`} />
                <p className="hint">{t('auth.callsignHint', { prefixes: prefixText })}</p>
              </div>
              {adminSetup && <div className="alert ok" role="status">{t('auth.adminSetup')}</div>}
              {view === 'register' && !adminSetup && (
                <>
                  <NameFields first={firstName} last={lastName} onFirst={setFirstName} onLast={setLastName} />
                </>
              )}
              {view === 'register' && !adminSetup && (
                <div className="field">
                  <label htmlFor="email">{t('auth.email')}</label>
                  <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
                  <p className="hint">{t('auth.emailHint')}</p>
                </div>
              )}
              <div className="field">
                <label htmlFor="password">{t('auth.password')}</label>
                <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={view === 'register' ? 'new-password' : 'current-password'} required />
                {view === 'register' && <p className="hint">{t('auth.passwordHint')}</p>}
              </div>
              {err && <div className="alert error" role="alert">{err}</div>}
              <button className="btn primary" style={{ width: '100%' }} disabled={busy || blockedFor > 0}>
                {blockedFor > 0 ? t('auth.retryIn', { s: blockedFor }) : busy ? t('common.wait') : view === 'register' ? t('auth.register') : t('auth.login')}
              </button>
            </form>
            {view === 'login' && <p><button className="linkbtn" type="button" onClick={() => go('forgot')}>{t('auth.forgot')}</button></p>}
            <p style={{ marginBottom: 0 }}>
              <button className="btn small" type="button" onClick={() => go(view === 'register' ? 'login' : 'register')}>
                {view === 'register' ? t('auth.haveAccount') : t('auth.newHere')}
              </button>
            </p>
          </>
        )}
      </div>
      <Slot name="AuthArt" />
    </div>
  );
}
