import { useState } from 'react';
import { useI18n } from '../i18n';

type Pref = 'light' | 'dark' | 'system';
declare global {
  interface Window { yotaTheme?: { get(): Pref; set(p: Pref): void } }
}

/** Light / Dark / System. The theme itself (and persistence) lives in web/src/theme/theme-init.js. */
export function ThemeToggle() {
  const { t } = useI18n();
  const [pref, setPref] = useState<Pref>(() => window.yotaTheme?.get() ?? 'system');
  return (
    <label className="theme-wrap">
    <span className="theme-lab">{t('theme.label')}</span>
    <select
      className="theme-select"
      aria-label={t('theme.label')}
      title={t('theme.label')}
      value={pref}
      onChange={(e) => { const p = e.target.value as Pref; window.yotaTheme?.set(p); setPref(p); }}
    >
      <option value="light">{t('theme.light')}</option>
      <option value="dark">{t('theme.dark')}</option>
      <option value="system">{t('theme.system')}</option>
    </select>
    </label>
  );
}
