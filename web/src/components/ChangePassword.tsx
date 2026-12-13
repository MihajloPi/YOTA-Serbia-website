import { useState } from 'react';
import { api } from '../lib/api';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { useApp } from '../lib/state';

export function ChangePassword() {
  const { t } = useI18n();
  const errText = useErrorText();
  const { setUser, user } = useApp();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function change(e: React.FormEvent) {
    e.preventDefault();
    try { await api.changePassword(cur, next); setMsg({ ok: true, text: t('slots.pwChanged') }); setCur(''); setNext(''); }
    catch (ex) { setMsg({ ok: false, text: errText(ex) }); }
  }
  return (
    <>
      <h3>{t('slots.changePw')}</h3>
      <form onSubmit={change}>
        <div className="field"><label htmlFor="cur">{t('slots.currentPw')}</label><input id="cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></div>
        <div className="field"><label htmlFor="nxt">{t('slots.newPw')}</label><input id="nxt" type="password" autoComplete="new-password" minLength={8} value={next} onChange={(e) => setNext(e.target.value)} required /></div>
        {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.text}</div>}
        <button className="btn">{t('slots.changePw')}</button>
      </form>
      {user?.role !== 'admin' && (
        <div style={{ marginTop: 16 }}>
          <p className="hint">{t('slots.signOutAllHelp')}</p>
          <button type="button" className="btn small" onClick={async () => { try { await api.signOutEverywhere(); setUser(null); } catch (ex) { setMsg({ ok: false, text: errText(ex) }); } }}>{t('slots.signOutAll')}</button>
        </div>
      )}
    </>
  );
}
