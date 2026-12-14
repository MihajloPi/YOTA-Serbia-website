import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  const [confirmOut, setConfirmOut] = useState(false);
  const nav = useNavigate();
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
        <button className="btn">{t('slots.savePw')}</button>
      </form>
      {user?.role !== 'admin' && (
        <div className="signout-all">
          <p className="hint">{t('slots.signOutAllHelp')}</p>
          {!confirmOut ? (
            <button type="button" className="btn small" onClick={() => setConfirmOut(true)}>{t('slots.signOutAll')}</button>
          ) : (
            <div className="notice" role="alert">
              <p>{t('slots.signOutConfirm')}</p>
              <div className="row">
                <button type="button" className="btn small danger" onClick={async () => { try { await api.signOutEverywhere(); setUser(null); nav('/login?signedout=1'); } catch (ex) { setMsg({ ok: false, text: errText(ex) }); setConfirmOut(false); } }}>{t('slots.signOutYes')}</button>
                <button type="button" className="btn small" onClick={() => setConfirmOut(false)}>{t('common.giveUp')}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
