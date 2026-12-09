import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom';
import './theme';
import './styles/app.css';
import { AppProvider, useApp } from './lib/state';
import { Header } from './components/Header';
import { Landing } from './pages/Landing';
import { CalendarPage } from './pages/CalendarPage';
import { AuthPage } from './pages/AuthPage';
import { MySlots } from './pages/MySlots';
import { AdminPage } from './pages/AdminPage';
import { ThemeBackdrop } from './theme';

function Shell() {
  const { ready, error, config } = useApp();
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <Header />
      <main id="main" tabIndex={-1}>
        {!ready ? <div className="container"><p className="muted" role="status">Loading...</p></div> : (
          <>
            {error && <div className="container"><div className="alert error" role="alert">{error}</div></div>}
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/login" element={<AuthPage />} />
              <Route path="/my-slots" element={<MySlots />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </>
        )}
      </main>
      <footer className="site-footer">
        <div className="container">YOTA {config?.year} Serbia. 73 de {config?.callsigns.join(' / ')}. Times are UTC unless you switch to Local.</div>
      </footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeBackdrop />
    <BrowserRouter>
      <AppProvider>
        <Shell />
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);
