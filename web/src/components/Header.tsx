import { useEffect, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useNow } from '../lib/state';
import { api } from '../lib/api';
import { fmtDate, fmtTime, isoDay, utcOffsetLabel, zoneTag } from '../lib/time';
import { nowMs, skewTooBig } from '../lib/clock';
import { LANGUAGES, useI18n } from '../i18n';
import { Slot } from '../lib/themeSlots';
import { markLangChosen } from '../lib/signin';
import { ThemeToggle } from './ThemeToggle';

export function Header() {
  const { user, setUser, tzMode, setTzMode, localTz, connected, config, skewMs } = useApp();
  const { t, tp, lang, setLang } = useI18n();
  const nav = useNavigate();
  const loc = useLocation();
  useNow(1000); // only ticks the re-render; the time shown is always the server-corrected nowMs()
  const now = nowMs();
  // until /api/config has told us the server time, the device clock must not be shown as UTC
  const synced = !!config;
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [loc.pathname, loc.search]);
  const utc = synced ? new Date(now).toISOString().slice(11, 19) : '--:--:--';
  const local = synced ? fmtTime(now, localTz) : '--:--';
  const skewAmount = (ms: number) => {
    const min = Math.abs(ms) / 60000;
    if (min < 90) return tp('dur.minutes', Math.max(1, Math.round(min)));
    if (min < 36 * 60) return tp('dur.hours', Math.round(min / 60));
    return tp('dur.days', Math.round(min / 1440));
  };

  async function logout() { await api.logout().catch(() => undefined); setUser(null); nav('/'); }
  function pickLang(l: (typeof LANGUAGES)[number]['code']) {
    setLang(l);
    markLangChosen(); // the account's email language is changed only in the account area
  }
  return (
    <header className="site-header">
      <div className="container header-main">
        <Link to="/" className="brand">
          <Slot name="BrandMark" />
          <span>{t('brand.title')}<small>{config ? config.callsigns.join(' / ') : t('brand.subtitle')}</small></span>
        </Link>
        <button type="button" className="menu-btn" aria-expanded={open} aria-controls="site-nav" onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? '✕' : '☰'}</span> {t('nav.menu')}
        </button>
        <nav id="site-nav" className={`nav${open ? ' open' : ''}`} aria-label={t('nav.main')} onClick={() => setOpen(false)}>
          <NavLink to="/">{t('nav.home')}</NavLink>
          <NavLink to="/calendar">{t('nav.calendar')}</NavLink>
          {user && user.role !== 'admin' && <NavLink to="/my-slots">{t('nav.mySlots')}</NavLink>}
          {user && user.role !== 'admin' && <NavLink to="/send-log">{t('nav.sendLog')}</NavLink>}
          <NavLink to="/gallery">{t('nav.gallery')}</NavLink>
          {user?.role === 'admin' && <NavLink to="/admin">{t('nav.admin')}</NavLink>}
          {user ? (
            <button className="linklike" onClick={logout}>{t('nav.logout', { callsign: user.callsign })}</button>
          ) : (
            <NavLink to="/login">{t('nav.login')}</NavLink>
          )}
        </nav>
      </div>
      <div className="container header-tools">
        <div className="clocks" role="timer" aria-label={t('clock.label')}>
          <span className="clock" title={t('clock.utcTitle')}><span className="clock-tag">UTC</span> <b>{utc}</b></span>
          <span className="clock" title={zoneTag(localTz, now)}><span className="clock-tag">{t('clock.local')}</span> <b>{local}</b> <small className="clock-zone">{utcOffsetLabel(localTz, now)}{isoDay(now, localTz) !== isoDay(now, 'UTC') ? ` · ${fmtDate(now, localTz)}` : ''}</small></span>
          {skewTooBig(skewMs) && <span className="pill warn" role="status">{t('clock.skew', { amount: skewAmount(skewMs) })}</span>}
          <span className="pill" title={connected ? t('live.connected') : t('live.reconnecting')}>
              <span className={`dot${connected ? ' live' : ''}`} />{connected ? t('live.on') : t('live.off')}
          </span>
        </div>
        <div className="seg" role="group" aria-label={t('tz.group', { zone: zoneTag(localTz, now) })}>
          <button aria-pressed={tzMode === 'utc'} onClick={() => setTzMode('utc')}>UTC</button>
          <button aria-pressed={tzMode === 'local'} onClick={() => setTzMode('local')} title={zoneTag(localTz, now)}>{t('tz.local')}</button>
        </div>
        <ThemeToggle />
        <div className="seg" role="group" aria-label={t('lang.group')}>
          {LANGUAGES.map((l) => (
            <button key={l.code} lang={l.code} aria-pressed={lang === l.code} title={l.name} aria-label={`${l.short} - ${l.name}`} onClick={() => pickLang(l.code)}>{l.short}</button>
          ))}
        </div>
      </div>
    </header>
  );
}
