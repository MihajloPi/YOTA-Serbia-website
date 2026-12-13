import { useState } from 'react';
import { Modal } from './Modal';
import { useI18n } from '../i18n';

const KEY = 'cookieNoticeSeen';
const seen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

/** One clear notice, no choices: the site only sets strictly necessary / functional cookies. Dismissal lives in localStorage. */
export function CookieNotice({ onMore }: { onMore: () => void }) {
  const { t } = useI18n();
  const [shown, setShown] = useState(() => !seen());
  if (!shown) return null;
  const ok = () => { try { localStorage.setItem(KEY, '1'); } catch { /* shown again next visit */ } setShown(false); };
  return (
    <section className="cookie-notice" role="region" aria-label={t('cookie.region')}>
      <p>
        {t('cookie.text')}{' '}
        <button type="button" className="linkbtn" onClick={onMore}>{t('cookie.more')}</button>
      </p>
      <button type="button" className="btn primary" onClick={ok}>{t('cookie.ok')}</button>
    </section>
  );
}

export function CookieDetails({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const rows: [string, string][] = [
    ['yota_sid', t('cookie.sid')], ['yota_lc', t('cookie.lc')], ['yota_td', t('cookie.td')], ['yota_prefs', t('cookie.prefs')],
  ];
  return (
    <Modal title={t('cookie.title')} onClose={onClose}>
      <p>{t('cookie.intro')}</p>
      <dl className="cookie-list">
        {rows.map(([name, text]) => (<div key={name} className="cookie-row"><dt className="mono">{name}</dt><dd>{text}</dd></div>))}
      </dl>
      <p className="hint">{t('cookie.none')}</p>
      <div className="actions"><button type="button" className="btn primary" onClick={onClose}>{t('common.close')}</button></div>
    </Modal>
  );
}
