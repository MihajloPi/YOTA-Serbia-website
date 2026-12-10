import { useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';

interface Props { first: string; last: string; onFirst: (v: string) => void; onLast: (v: string) => void }

export function NameFields({ first, last, onFirst, onLast }: Props) {
  const { t } = useI18n();
  return (
    <>
      <div className="field">
        <label htmlFor="firstName">{t('auth.firstName')}</label>
        <input id="firstName" value={first} onChange={(e) => onFirst(e.target.value)} autoComplete="given-name" maxLength={50} required />
      </div>
      <div className="field">
        <label htmlFor="lastName">{t('auth.lastName')}</label>
        <input id="lastName" value={last} onChange={(e) => onLast(e.target.value)} autoComplete="family-name" maxLength={50} required />
        <p className="hint">{t('auth.nameHint')}</p>
      </div>
    </>
  );
}

/** Account section: add or change your own name. */
export function NameForm() {
  const { user, setUser } = useApp();
  const { t } = useI18n();
  const errText = useErrorText();
  const [first, setFirst] = useState(user?.firstName ?? '');
  const [last, setLast] = useState(user?.lastName ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaved(false);
    setBusy(true);
    try {
      const r = await api.setName(first, last);
      setFirst(r.firstName);
      setLast(r.lastName);
      setUser({ ...user!, ...r });
      setSaved(true);
    } catch (ex) { setErr(errText(ex)); }
    setBusy(false);
  }

  return (
    <form onSubmit={save} noValidate>
      <NameFields first={first} last={last} onFirst={setFirst} onLast={setLast} />
      {err && <div className="alert error" role="alert">{err}</div>}
      {saved && <div className="alert ok" role="status">{t('name.saved')}</div>}
      <button className="btn" disabled={busy}>{t('name.save')}</button>
    </form>
  );
}
