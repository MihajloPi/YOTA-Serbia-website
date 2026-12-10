import { useEffect, useState } from 'react';
import { ApiError, api, type User } from '../lib/api';
import { useCountdown } from '../lib/countdown';
import { useErrorText } from '../lib/errors';
import { useI18n } from '../i18n';

/** Enter the 6-digit emailed code; "send a new code" is rate limited by a visible 60 s countdown. */
export function CodeEntry({ callsign, email, pendingToken, admin = false, initialWait = 60, onVerified, onBack }: {
  callsign: string; email: string; pendingToken?: string; admin?: boolean; initialWait?: number; onVerified: (u: User) => void; onBack?: () => void;
}) {
  const { t } = useI18n();
  const errText = useErrorText();
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wait = useCountdown();
  useEffect(() => { wait.start(initialWait); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null); setInfo(null);
    try {
      const r = await api.verify(callsign, code.replace(/\s/g, ''), pendingToken);
      onVerified(r.user);
    } catch (ex) {
      setErr(errText(ex));
      if (ex instanceof ApiError && (ex.code === 'code_locked' || ex.code === 'code_expired')) setCode('');
      setBusy(false);
    }
  }
  async function resend() {
    setErr(null); setInfo(null);
    try {
      const r = await api.resend(callsign, pendingToken);
      wait.start(r.resendAfter);
      setInfo(t('verify.resent'));
    } catch (ex) { setErr(errText(ex)); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <p>{admin ? t('verify.introAdmin') : t('verify.intro', { email })}</p>
      <div className="field">
        <label htmlFor="code">{t('verify.code')}</label>
        <input id="code" className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))}
          inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={7} required placeholder="000000" />
        <p className="hint">{t('verify.hint')}</p>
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
