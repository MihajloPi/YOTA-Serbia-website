import { useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/state';
import { LANGUAGES, useI18n } from '../i18n';

/**
 * The only place that changes the language the account's emails (reminders, warnings) use. Switching the page language in
 * the header or logging in never touches it; mails triggered by a page action follow that page's language instead.
 */
export function EmailLang() {
  const { user, setUser, toast } = useApp();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  async function change(code: string) {
    const lang = LANGUAGES.find((l) => l.code === code)?.code;
    if (!lang || !user) return;
    setBusy(true);
    try { await api.setLang(lang); setUser({ ...user, lang }); toast(t('toast.saved')); } catch { /* the select snaps back to the stored language */ }
    setBusy(false);
  }
  return (
    <div className="field">
      <label htmlFor="email-lang">{t('slots.emailLang')}</label>
      <select id="email-lang" value={user.lang} disabled={busy} onChange={(e) => void change(e.target.value)}>
        {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>)}
      </select>
      <p className="hint">{t('slots.emailLangHint')}</p>
    </div>
  );
}
