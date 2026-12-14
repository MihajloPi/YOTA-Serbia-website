import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, type User } from '../lib/api';
import { useApp, useNow } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText, waitText } from '../lib/errors';
import { callsignProblem, isAdminName } from '../lib/callsign';
import { readSelection, useSignIn } from '../lib/signin';
import { CodeEntry } from '../components/CodeEntry';
import { Slot } from '../lib/themeSlots';
import { NameFields } from '../components/NameFields';

type View = 'login' | 'register' | 'verify' | 'forgot' | 'forgot-sent' | 'login-code';
/** A password that was right: the emailed security code is still needed. The challenge token is the only thing kept (this tab). */
interface LoginStep { challenge: string; email: string; wait: number; minutes: number; callsign: string; at: number }
/** The unverified registration of THIS browser: the token is what allows the emailed code to be used here. */
interface PendingReg { callsign: string; email: string; wait: number; token: string; from: 'login' | 'register'; at: number }
const KEY = 'pendingReg';
const STEP_KEY = 'loginStep';
/** The login-code step of this tab (the cookie that binds the challenge to this browser lives 30 minutes). */
function storedStep(): LoginStep | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(STEP_KEY) ?? 'null') as LoginStep | null;
    return s && typeof s.challenge === 'string' && Date.now() - s.at < 30 * 60_000 ? s : null;
  } catch { return null; }
}
const left = (wait: number, at: number) => Math.max(0, wait - Math.floor((Date.now() - at) / 1000));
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
  const [step, setStepState] = useState<LoginStep | null>(storedStep);
  const setStep = (s: LoginStep | null) => { if (s) sessionStorage.setItem(STEP_KEY, JSON.stringify(s)); else sessionStorage.removeItem(STEP_KEY); setStepState(s); };
  const [view, setView] = useState<View>(() =>
    params.get('forgot') === '1' ? 'forgot' : storedPending() ? 'verify' : storedStep() ? 'login-code' : params.get('register') === '1' ? 'register' : 'login');
  const [callsign, setCallsign] = useState(() => storedStep()?.callsign ?? '');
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
        const r = await api.login(callsign, password, lang);
        if ('needsCode' in r) {
          setStep({ challenge: r.challenge, email: r.email, wait: r.resendAfter, minutes: r.codeMinutes, callsign, at: Date.now() });
          setPassword('');
          go('login-code');
          return;
        }
        signIn(r.user);
        nav(home(r.user));
      } else if (view === 'forgot') {
        await api.forgot(identifier, lang);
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

  const heading = { login: t('auth.login'), register: t('auth.registerTitle'), verify: t('verify.title'), forgot: t('forgot.title'), 'forgot-sent': t('forgot.title'), 'login-code': t('logincode.title') }[view];
  return (
    <div className="container auth-layout">
      <div className="card card-festive auth-card">
        <h1 style={{ fontSize: '2rem' }}>{heading}</h1>
        {params.get('needlogin') === '1' && view === 'login' && <div className="alert ok" role="status">{t('auth.pleaseLogin')}</div>}
        {params.get('signedout') === '1' && view === 'login' && <div className="alert ok" role="status">{t('auth.signedOutAll')}</div>}
        {params.get('expired') === '1' && view === 'login' && <div className="alert error" role="status">{t('auth.sessionEnded')}</div>}
        {view === 'verify' && pending && (
          <CodeEntry callsign={pending.callsign} email={pending.email || t('verify.yourEmail')} pendingToken={pending.token}
            admin={pending.callsign === 'admin'} initialWait={left(pending.wait, pending.at)}
            onVerified={(u) => { sessionStorage.removeItem(KEY); signIn(u); nav(home(u)); }} onBack={leaveVerify} />
        )}
        {view === 'login-code' && step && (
          <CodeEntry callsign={callsign} email={step.email} initialWait={left(step.wait, step.at)}
            intro={step.email ? t('logincode.intro', { email: step.email }) : t('logincode.introAdmin')}
            label={t('logincode.label')} hint={t('logincode.hint', { minutes: step.minutes })} resentText={t('logincode.resent')} extra={step.email ? t('logincode.remember') : undefined}
            verifyFn={async (code) => (await api.loginVerify(step.challenge, code)).user}
            resendFn={() => api.loginResend(step.challenge, lang)}
            onVerified={(u) => { setStep(null); signIn(u); nav(home(u)); }}
            onBack={() => { setStep(null); go('login'); }} />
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
            <button className="btn primary" style={{ width: '100%' }} disabled={busy || blockedFor > 0}>{blockedFor > 0 ? t('auth.retryIn', { s: waitText(t as never, blockedFor) }) : busy ? t('common.wait') : t('forgot.submit')}</button>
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
                {blockedFor > 0 ? t('auth.retryIn', { s: waitText(t as never, blockedFor) }) : busy ? t('common.wait') : view === 'register' ? t('auth.register') : t('auth.login')}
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
