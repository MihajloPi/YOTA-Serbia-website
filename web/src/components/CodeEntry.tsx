import { useEffect, useState } from 'react';
import { ApiError, api, type User } from '../lib/api';
import { useCountdown } from '../lib/countdown';
import { useErrorText } from '../lib/errors';
import { useI18n } from '../i18n';

/** Enter the 6-digit emailed code; "send a new code" is rate limited by a visible 60 s countdown. */
export function CodeEntry({ callsign, email, pendingToken, admin = false, initialWait = 60, onVerified, onBack, verifyFn, resendFn, intro, label, hint, resentText, extra }: {
  callsign: string; email: string; pendingToken?: string; admin?: boolean; initialWait?: number; onVerified: (u: User) => void; onBack?: () => void;
  /** login codes use their own endpoints (challenge token + cookie); defaults are the sign-up verification endpoints */
  verifyFn?: (code: string) => Promise<User>;
  resendFn?: () => Promise<{ resendAfter: number; sent?: boolean }>;
  intro?: string;
  label?: string; hint?: string; resentText?: string; extra?: string;
}) {
  const { t, lang } = useI18n();
  const errText = useErrorText();
  const [code, setCode] = useState('');
  // after the fifth wrong code the message stays (also after a reload) until a new code has been sent
  const lockKey = `codeLocked:${callsign}`;
  const [err, setErr] = useState<string | null>(() => { try { return sessionStorage.getItem(lockKey) ? t('err.code_locked') : null; } catch { return null; } });
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wait = useCountdown();
  useEffect(() => { wait.start(initialWait); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null); setInfo(null);
    try {
      const clean = code.replace(/\s/g, '');
      const u = verifyFn ? await verifyFn(clean) : (await api.verify(callsign, clean, pendingToken)).user;
      try { sessionStorage.removeItem(lockKey); } catch { /* ignore */ }
      onVerified(u);
    } catch (ex) {
      setErr(errText(ex));
      if (ex instanceof ApiError && ex.code === 'code_locked') { try { sessionStorage.setItem(lockKey, '1'); } catch { /* ignore */ } }
      if (ex instanceof ApiError && (ex.code === 'code_locked' || ex.code === 'code_expired' || ex.code === 'invalid_code')) setCode('');
      setBusy(false);
    }
  }
  async function resend() {
    setErr(null); setInfo(null);
    try {
      const r = resendFn ? await resendFn() : await api.resend(callsign, pendingToken, lang);
      wait.start(r.resendAfter);
      if (!('sent' in r) || r.sent !== false) {
        setInfo(resentText ?? t('verify.resent'));
        setErr(null);
        try { sessionStorage.removeItem(lockKey); } catch { /* ignore */ }
      }
    } catch (ex) { setErr(errText(ex)); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <p>{intro ?? (admin ? t('verify.introAdmin') : t('verify.intro', { email }))}</p>
      <div className="field">
        <label htmlFor="code">{label ?? t('verify.code')}</label>
        <input id="code" className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" required placeholder="000000" autoFocus />
        <p className="hint">{hint ?? t('verify.hint')}</p>
        {extra && <p className="hint">{extra}</p>}
      </div>
      {err && <div className="alert error" role="alert">{err}</div>}
      {info && <div className="alert ok" role="status">{info}</div>}
      <button className="btn primary" style={{ width: '100%' }} disabled={busy || code.replace(/\s/g, '').length !== 6}>{busy ? t('common.wait') : t('verify.submit')}</button>
      <div className="row between" style={{ marginTop: 12 }}>
        <button type="button" className="btn small" onClick={resend} disabled={wait.secs > 0}>
          {wait.secs > 0 ? t('verify.resendIn', { s: wait.secs }) : t('verify.resend')}
        </button>
        {onBack && <button type="button" className="btn small" onClick={onBack}>{t('common.back')}</button>}
      </div>
    </form>
  );
}
