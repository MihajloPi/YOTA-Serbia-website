import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../lib/state';
import { Timeline } from '../components/Timeline';
import { BookingDialog, CancelDialog } from '../components/BookingDialog';
import { BandChip } from '../components/BandChip';
import type { Span } from '../lib/spans';

export function CalendarPage() {
  const { config, user, tzMode, localTz } = useApp();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const station = config && config.callsigns.includes(params.get('station') ?? '') ? params.get('station')! : config?.callsigns[0] ?? '';
  const [booking, setBooking] = useState<{ s: number; e: number } | null>(null);
  const [cancelling, setCancelling] = useState<Span | null>(null);
  useEffect(() => { document.title = `${station} calendar - YOTA Serbia`; }, [station]);
  if (!config) return null;
  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>Calendar</h1>
      <div className="cal-toolbar">
        <div className="tabs" role="tablist" aria-label="Callsign">
          {config.callsigns.map((c) => (
            <button key={c} role="tab" aria-selected={c === station} onClick={() => setParams({ station: c })}>{c}</button>
          ))}
        </div>
        <span className="muted">Showing {tzMode === 'utc' ? 'UTC' : `local time (${localTz})`}. Bookings are saved in UTC.</span>
        <span className="grow" />
        <a className="btn small" href={`/api/calendar/${station}.ics`}>.ics feed</a>
      </div>
      {!user && <div className="alert ok">You can browse without an account. <a href="/login">Log in</a> to book.</div>}
      <Timeline
        station={station}
        onBook={(s, e) => (user ? setBooking({ s, e }) : nav('/login'))}
        onCancel={setCancelling}
      />
      <div className="legend" aria-label="Band colors">
        {config.bands.map((b) => <BandChip key={b} band={b} />)}
      </div>
      {booking && <BookingDialog station={station} startMs={booking.s} endMs={booking.e} onClose={() => setBooking(null)} />}
      {cancelling && <CancelDialog span={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}
