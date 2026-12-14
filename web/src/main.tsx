import { StrictMode, useEffect, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import './theme';
import './styles/app.css';
import { I18nProvider, useI18n } from './i18n';
import type { Key } from './i18n/en';
import { GalleryPage } from './pages/GalleryPage';
import { SendLogPage } from './pages/SendLogPage';
import { AppProvider, useApp } from './lib/state';
import { Slot } from './lib/themeSlots';
import { Header } from './components/Header';
import { Landing } from './pages/Landing';
import { CalendarPage } from './pages/CalendarPage';
import { AuthPage } from './pages/AuthPage';
import { MySlots } from './pages/MySlots';
import { AdminPage } from './pages/AdminPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { CookieDetails, CookieNotice } from './components/CookieNotice';

const TITLES: Record<string, Key> = {
  '/login': 'auth.login', '/verify-email': 'verify.title', '/reset-password': 'reset.title',
  '/my-slots': 'slots.title', '/admin': 'nav.admin', '/gallery': 'gallery.title', '/send-log': 'log.title',
};

function Shell() {
  const { pathname } = useLocation();
  const { ready, error, config, user } = useApp();
  const { t } = useI18n();
  const [cookies, setCookies] = useState(false);
  // a new page starts at the top (the calendar scrolls only its own grid)
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('meta.description'));
    if (pathname === '/calendar') return; // the calendar sets its own title (with the station)
    const key = TITLES[pathname];
    document.title = key ? `${t(key)} - ${t('brand.title')}` : `${t('brand.title')} - ${t('brand.subtitle')}`;
  }, [pathname, t]);
  return (
    <>
      <a className="skip" href="#main">{t('a11y.skip')}</a>
      <CookieNotice onMore={() => setCookies(true)} />
      <Header />
      <main id="main" tabIndex={-1}>
        {user && !user.emailVerified && (
          <div className="container"><div className="alert error" role="status">{t('verify.banner')} <Link to="/verify-email">{t('verify.go')}</Link></div></div>
        )}
        {user && user.role !== 'admin' && (!user.firstName || !user.lastName) && (
          <div className="container"><div className="alert error" role="status">{t('name.banner')} <Link to="/my-slots">{t('name.go')}</Link></div></div>
        )}
        {!ready ? <div className="container"><p className="muted" role="status">{t('common.loading')}</p></div> : (
          <>
            {error && <div className="container"><div className="alert error" role="alert">{t('err.load')}</div></div>}
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/login" element={<AuthPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/my-slots" element={<MySlots />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/gallery" element={<GalleryPage />} />
              <Route path="/send-log" element={<SendLogPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </>
        )}
      </main>
      <footer className="site-footer">
        <Slot name="FooterArt" />
        <div className="container">
          {t('footer.text', { year: config?.year ?? '', callsigns: config?.callsigns.join(' / ') ?? '' })}{' '}
          <button type="button" className="linkbtn footer-link" onClick={() => setCookies(true)}>{t('cookie.footer')}</button>
        </div>
      </footer>
      {cookies && <CookieDetails onClose={() => setCookies(false)} />}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <Slot name="ThemeBackdrop" />
      <BrowserRouter>
        <AppProvider>
          <Shell />
        </AppProvider>
      </BrowserRouter>
    </I18nProvider>
  </StrictMode>,
);
