import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { Timeline } from '../components/Timeline';
import { BookingDialog, ManageDialog } from '../components/BookingDialog';
import { BlockDetails } from '../components/BlockDetails';
import { AdminBookingDialog, type AdminDraft } from '../components/AdminBookingDialog';
import { BandChip } from '../components/BandChip';
import { FeedLinks } from '../components/FeedLinks';
import { modePattern } from '../lib/bands';
import { useTerm } from '../lib/terms';
import { clearSelection, readSelection, saveSelection } from '../lib/signin';
import { SLOT_MS, isoDay, zoneTag } from '../lib/time';
import type { Span } from '../lib/spans';
import { readPrefs, savePrefs } from '../lib/prefs';
import { nowMs } from '../lib/clock';

interface Pending { s: number; e: number; station: string; avoid?: { band: string; modes: string[] } }

export function CalendarPage() {
  const { config, user, tz, tzMode, localTz } = useApp();
  const { t } = useI18n();
  const term = useTerm();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [restored] = useState(readSelection);
  const wanted = params.get('station') ?? restored?.station ?? readPrefs().station ?? localStorage.getItem('lastStation') ?? '';
  const station = config && config.callsigns.includes(wanted) ? wanted : config?.callsigns[0] ?? '';
  const [booking, setBooking] = useState<Pending | null>(null);
  const [managing, setManaging] = useState<Span | null>(null);
  const [details, setDetails] = useState<Span | null>(null);
  const [admin, setAdmin] = useState<AdminDraft | null>(null);
  const isAdmin = user?.role === 'admin';
  useEffect(() => { document.title = t('cal.docTitle', { station }); }, [station, t]);
  // a selection made before logging in comes back as soon as the account can book
  useEffect(() => {
    if (!restored || !user?.emailVerified) return;
    clearSelection();
    if (user.role !== 'admin') setBooking({ s: restored.startMs, e: restored.endMs, station: restored.station });
  }, [restored, user]);
  if (!config) return null;

  function book(s: number, e: number, avoid?: Pending['avoid']) {
    if (isAdmin) { setAdmin({ station, startMs: s, endMs: e }); return; }
    if (!user || !user.emailVerified) { saveSelection({ station, startMs: s, endMs: e }); nav(user ? '/verify-email' : '/login'); return; }
    setBooking({ s, e, station, avoid });
  }
  /** "Book a time": the next free half hour (or the start of the event), the dialog has typed start/end fields. */
  function bookTyped() {
    const lo = Date.parse(config!.startUtc);
    const from = Math.max(lo, Math.ceil(nowMs() / SLOT_MS) * SLOT_MS);
    book(from, from + 2 * SLOT_MS);
  }
  /** "Book this time on another band/mode": the part of that booking which is still bookable. */
  function bookOther(span: Span) {
    const from = Math.max(span.startMs, Math.floor(nowMs() / SLOT_MS) * SLOT_MS);
    setDetails(null);
    book(from, Math.min(span.endMs, from + 96 * SLOT_MS), { band: span.bands[0], modes: span.modes });
  }

  return (
    <div className="container">
      <a className="skip-inline" href="#after-calendar">{t('cal.skip')}</a>
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>{t('cal.title')}</h1>
      <div className="cal-toolbar">
        <div className="tabs" role="tablist" aria-label={t('book.station', { callsigns: config!.callsigns.join(' / ') })}>
          {config.callsigns.map((c) => (
            <button key={c} role="tab" aria-selected={c === station} onClick={() => { localStorage.setItem('lastStation', c); savePrefs({ station: c }); setParams({ station: c }); }}>{c}</button>
          ))}
        </div>
        <button type="button" className="btn small primary" onClick={bookTyped}>{t('cal.bookTime')}</button>
        <span className="muted">{tzMode === 'utc' ? t('cal.showingUtc') : t('cal.showingLocal', { zone: zoneTag(localTz, nowMs()) })}</span>
      </div>
      <p className="muted">{t(station === config.callsigns[0] ? 'cal.descFirst' : 'cal.descOther', { station })}</p>
      <details className="help-details">
        <summary>{t('utc.title')}</summary>
        <p>{t('utc.guide')}</p>
      </details>
      <details className="subscribe">
        <summary className="btn small">{t('feed.subscribe', { station })}</summary>
        <p className="muted">{t('feed.help')}</p>
        <FeedLinks station={station} />
      </details>
      {!user && <div className="alert ok">{t('cal.anon')} <Link to="/login">{t('auth.login')}</Link></div>}
      {user && !user.emailVerified && <div className="alert error" role="alert">{t('verify.bookingBlocked')} <Link to="/verify-email">{t('verify.go')}</Link></div>}
      {isAdmin && <div className="alert ok">{t('cal.adminHint')}</div>}
      <Timeline
        station={station}
        initialDay={restored ? isoDay(restored.startMs, tz) : undefined}
        onBook={(s, e) => book(s, e)}
        onManage={setManaging}
        onDetails={setDetails}
      />
      <div id="after-calendar" tabIndex={-1} className="legend-wrap">
        <h2 className="legend-title">{t('cal.legendBands')}</h2>
        <div className="legend" aria-label={t('cal.legendBands')}>
          {config.bands.map((b) => <BandChip key={b} band={b} />)}
        </div>
        <h2 className="legend-title">{t('cal.legendModes')}</h2>
        <div className="legend" aria-label={t('cal.legendModes')}>
          {config.modes.map((m) => (
            <span key={m} className="mode-chip"><span className="mode-swatch" style={{ ['--mode-pat' as string]: modePattern(m) }} aria-hidden="true" />{term(m)}</span>
          ))}
        </div>
        <p className="muted">{t('cal.legendNote')}</p>
      </div>
      {details && (
        <BlockDetails
          span={details}
          onClose={() => setDetails(null)}
          onBookOther={!isAdmin && user?.callsign !== details.callsign && details.endMs > nowMs() ? () => bookOther(details) : undefined}
          onManage={user?.callsign === details.callsign && details.endMs > nowMs() ? () => { setManaging(details); setDetails(null); } : undefined}
          onEdit={isAdmin ? () => { setAdmin({ span: details, station: details.station, startMs: details.startMs, endMs: details.endMs }); setDetails(null); } : undefined}
        />
      )}
      {booking && <BookingDialog station={booking.station} startMs={booking.s} endMs={booking.e} avoid={booking.avoid} onClose={() => setBooking(null)} />}
      {managing && <ManageDialog span={managing} onClose={() => setManaging(null)} />}
      {admin && <AdminBookingDialog draft={admin} onClose={() => setAdmin(null)} />}
    </div>
  );
}
