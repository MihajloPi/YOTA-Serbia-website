import { Link } from 'react-router-dom';
import { useApp, useNow } from '../lib/state';
import { mergeSpans } from '../lib/spans';
import { BandChip } from '../components/BandChip';
import { CopyField } from '../components/CopyField';
import { fmtDateTime, fmtTime } from '../lib/time';
import { Antenna, RadioWaves, MorseDivider } from '../theme';

export function Landing() {
  const { config, bookings, tz, user } = useApp();
  const now = useNow(30000);
  if (!config) return null;
  const spans = mergeSpans(bookings);
  const suffix = tz === 'UTC' ? 'UTC' : 'local';
  return (
    <div className="container">
      <section className="hero">
        <div className="hero-copy">
          <p className="pill">YOTA Month {config.year}</p>
          <h1>Shared Serbian callsigns, <span>one live schedule.</span></h1>
          <p className="lead">
            Book 30-minute operating blocks on {config.callsigns.join(' and ')} during {new Date(config.startUtc).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })}.
            Pick a band and mode, see who is on air, and add the calendar feed to your phone.
          </p>
          <div className="cta">
            <Link className="btn primary" to="/calendar">Open calendar</Link>
            {!user && <Link className="btn" to="/login?register=1">Create account</Link>}
            {user && <Link className="btn" to="/my-slots">My slots</Link>}
          </div>
        </div>
        <div className="hero-art"><Antenna /></div>
        <RadioWaves className="" height={120} />
      </section>

      <div className="grid two" style={{ marginTop: 24 }}>
        {config.callsigns.map((cs) => {
          const mine = spans.filter((s) => s.station === cs);
          const onAir = mine.filter((s) => s.startMs <= now && now < s.endMs);
          const next = mine.filter((s) => s.startMs > now).slice(0, 3);
          return (
            <article className="card station-card" key={cs} aria-labelledby={`st-${cs}`}>
              <h3 id={`st-${cs}`}>{cs}<span className={onAir.length ? 'status-on' : 'muted'}>{onAir.length ? 'ON AIR' : 'quiet'}</span></h3>
              <h4 className="muted" style={{ margin: '0 0 6px' }}>On air now</h4>
              <ul className="list onair">
                {onAir.length ? onAir.map((s) => (
                  <li key={s.key}><span className="mono">{s.callsign}</span> <BandChip band={s.band} mode={s.mode} /> <span className="muted">until {fmtTime(s.endMs, tz)} {suffix}</span></li>
                )) : <li className="muted">Nobody is booked right now.</li>}
              </ul>
              <h4 className="muted" style={{ margin: '0 0 6px' }}>Next up</h4>
              <ul className="list">
                {next.length ? next.map((s) => (
                  <li key={s.key}><span className="mono">{s.callsign}</span> <BandChip band={s.band} mode={s.mode} /> <span className="muted">{fmtDateTime(s.startMs, tz)} {suffix}</span></li>
                )) : <li className="muted">Nothing scheduled yet. Be the first!</li>}
              </ul>
              <div className="row" style={{ marginTop: 14 }}>
                <Link className="btn small primary" to={`/calendar?station=${cs}`}>Calendar</Link>
                <a className="btn small" href={`/api/calendar/${cs}.ics`}>Download .ics</a>
              </div>
            </article>
          );
        })}
      </div>
      <div style={{ margin: '32px 0' }}><MorseDivider /></div>
      <section className="card" aria-labelledby="ics">
        <h2 id="ics">Subscribe in Google Calendar</h2>
        <p className="muted">In Google Calendar choose Other calendars, From URL, and paste a feed address. Events are published in UTC and your calendar converts them to your local time.</p>
        <div className="grid two">
          {config.callsigns.map((cs) => <CopyField key={cs} label={`${cs} feed`} value={`${location.origin}/api/calendar/${cs}.ics`} />)}
        </div>
      </section>
    </div>
  );
}
