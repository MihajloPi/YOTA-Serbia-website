import { useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { NameForm } from '../components/NameFields';
import { ChangePassword } from '../components/ChangePassword';
import { mergeSpans, type Span } from '../lib/spans';
import { BandChip } from '../components/BandChip';
import { FeedLinks } from '../components/FeedLinks';
import { ManageDialog } from '../components/BookingDialog';
import { SLOT_MS, cancelLocked, fmtSpan } from '../lib/time';
import { Slot } from '../lib/themeSlots';
import { useZoneLabel } from '../lib/zone';
import { nowMs } from '../lib/clock';

const hoursOf = (spans: Span[]) => spans.reduce((n, s) => n + (s.endMs - s.startMs) / SLOT_MS, 0) / 2;

export function MySlots() {
  const { user, bookings, config, tz } = useApp();
  const { t, tp, locale } = useI18n();
  const [managing, setManaging] = useState<Span | null>(null);
  const zone = useZoneLabel();
  const mine = useMemo(() => mergeSpans(bookings.filter((b) => b.callsign === user?.callsign), config?.modes, config?.bands), [bookings, user, config]);
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'admin') return <Navigate to="/admin" replace />;
  const now = nowMs();
  const hours = config?.cancelLockHours ?? 12;
  const upcoming = mine.filter((s) => s.endMs > now);
  const past = mine.filter((s) => s.endMs <= now).reverse();
  const suffix = zone.full;
  const fmtH = (h: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h);

  const card = (s: Span, canCancel: boolean) => (
    <li key={s.key} className="slot-card">
      <div className="slot-main">
        <span className="mono slot-station">{s.station}</span>
        <BandChip bands={s.bands} modes={s.modes} />
        <span className="muted">{tp('slots.hours', (s.endMs - s.startMs) / SLOT_MS / 2, { h: fmtH((s.endMs - s.startMs) / SLOT_MS / 2) })}</span>
      </div>
      <div className="slot-when">{fmtSpan(s.startMs, s.endMs, tz, suffix)}</div>
      {s.note && <div className="note-text">{t('note.label')}: {s.note}</div>}
      {canCancel && cancelLocked(s.startMs, now, hours) && <div className="muted">{t('lock.rule', { hours })}</div>}
      {/* no button when even the last block of the booking is locked */}
      {canCancel && !cancelLocked(s.endMs - SLOT_MS, now, hours) && <button className="btn small danger" onClick={() => setManaging(s)}>{t('slots.manage')}</button>}
      {canCancel && cancelLocked(s.endMs - SLOT_MS, now, hours) && <span className="pill">{t('lock.tag')}</span>}
    </li>
  );
  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>{t('slots.title')}</h1>
      {!user.emailVerified && <div className="alert error" role="alert">{t('verify.bookingBlocked')} <Link to="/verify-email">{t('verify.go')}</Link></div>}
      <div className="card card-festive">
        {mine.length === 0 ? (
          <div className="empty">
            <Slot name="EmptyArt" kind="slots" />
            <p className="muted">{t('slots.empty')}</p>
            <Link className="btn primary" to="/calendar">{t('slots.openCalendar')}</Link>
          </div>
        ) : (
          <>
            <p className="totals" role="status">{t('slots.total', { total: fmtH(hoursOf(mine)), up: fmtH(hoursOf(upcoming)), past: fmtH(hoursOf(past)) })}</p>
            <h2>{t('slots.upcoming')} ({upcoming.length})</h2>
            {upcoming.length ? <ul className="slot-list" aria-label={t('slots.upcoming')}>{upcoming.map((s) => card(s, true))}</ul> : <p className="muted">{t('slots.noUpcoming')}</p>}
            <h2 style={{ marginTop: 22 }}>{t('slots.past')} ({past.length})</h2>
            {past.length ? <ul className="slot-list past" aria-label={t('slots.past')}>{past.map((s) => card(s, false))}</ul> : <p className="muted">{t('slots.noPast')}</p>}
          </>
        )}
      </div>
      <div className="grid two" style={{ marginTop: 16 }}>
        <section className="card">
          <h2>{t('slots.feeds')}</h2>
          <p className="muted">{t('slots.feedsHelp')}</p>
          {config?.callsigns.map((cs) => (
            <div key={cs} style={{ marginBottom: 14 }}><b className="mono">{cs}</b><FeedLinks station={cs} /></div>
          ))}
        </section>
        <section className="card">
          <h2>{t('slots.account')}</h2>
          <p className="muted">{t('slots.emailLine', { email: user.email ?? '-' })} {user.emailVerified ? t('slots.verified') : t('slots.notVerified')}</p>
          <NameForm />
          <ChangePassword />
        </section>
      </div>
      {managing && <ManageDialog span={managing} onClose={() => setManaging(null)} />}
    </div>
  );
}
