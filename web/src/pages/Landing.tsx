import { Link } from 'react-router-dom';
import { useApp, useNow } from '../lib/state';
import { useI18n } from '../i18n';
import { mergeSpans } from '../lib/spans';
import { BandChip } from '../components/BandChip';
import { FeedLinks, feedHttpUrl } from '../components/FeedLinks';
import { CopyField } from '../components/CopyField';
import { fmtDateTime, fmtTime, isoDay } from '../lib/time';
import type { Key } from '../i18n/en';
import { Slot } from '../lib/themeSlots';
import { LandingInfo } from '../components/LandingInfo';

export function Landing() {
  const { config, bookings, tz, user } = useApp();
  const { t } = useI18n();
  const now = useNow(30000);
  if (!config) return null;
  const spans = mergeSpans(bookings);
  const suffix = tz === 'UTC' ? 'UTC' : t('tz.local').toLowerCase();
  const month = t(`month.${new Date(config.startUtc).getUTCMonth() + 1}` as Key);
  const until = (end: number) => (isoDay(end, tz) === isoDay(now, tz) ? fmtTime(end, tz) : fmtDateTime(end, tz));
  return (
    <div className="container">
      <section className="hero">
        <div className="hero-copy">
          <p className="pill">{t('landing.pill', { year: config.year })}</p>
          <h1>{t('landing.h1a', { year: config.year })} <span>{t('landing.h1b')}</span></h1>
          <p className="lead">{t('landing.lead', { callsigns: config.callsigns.join(` ${t('common.and')} `), month })}</p>
          <div className="cta">
            <Link className="btn primary" to="/calendar">{t('landing.open')}</Link>
            {!user && <Link className="btn" to="/login?register=1">{t('auth.register')}</Link>}
            {user && <Link className="btn" to="/my-slots">{t('nav.mySlots')}</Link>}
          </div>
        </div>
        <div className="hero-art">
          <Slot name="HeroScene" label={t('landing.heroAlt')} fallback={<Slot name="Antenna" label={t('landing.heroAlt')} />} />
        </div>
        <Slot name="RadioWaves" height={120} />
      </section>

      <div className="grid two" style={{ marginTop: 24 }}>
        {config.callsigns.map((cs) => {
          const mine = spans.filter((s) => s.station === cs);
          const onAir = mine.filter((s) => s.startMs <= now && now < s.endMs);
          const next = mine.filter((s) => s.startMs > now).slice(0, 3);
          return (
            <article className="card card-festive station-card" key={cs} aria-labelledby={`st-${cs}`}>
              <h3 id={`st-${cs}`}>{cs}<span className={onAir.length ? 'status-on' : 'muted'}>{onAir.length ? t('landing.onAirBadge') : t('landing.quiet')}</span></h3>
              <h4 className="muted" style={{ margin: '0 0 6px' }}>{t('landing.onAirNow')}</h4>
              <ul className="list onair">
                {onAir.length ? onAir.map((s) => (
                  <li key={s.key}><span className="mono">{s.callsign}</span> <BandChip band={s.band} mode={s.mode} /> <span className="muted">{t('landing.until', { time: until(s.endMs), zone: suffix })}</span></li>
                )) : <li className="muted">{t('landing.nobody')}</li>}
              </ul>
              <h4 className="muted" style={{ margin: '0 0 6px' }}>{t('landing.nextUp')}</h4>
              <ul className="list">
                {next.length ? next.map((s) => (
                  <li key={s.key}><span className="mono">{s.callsign}</span> <BandChip band={s.band} mode={s.mode} /> <span className="muted">{fmtDateTime(s.startMs, tz)} {suffix}</span></li>
                )) : <li className="muted">{t('landing.nothing')}</li>}
              </ul>
              <div className="row" style={{ marginTop: 14 }}>
                <Link className="btn small primary" to={`/calendar?station=${cs}`}>{t('nav.calendar')}</Link>
                <a className="btn small" href={`/api/calendar/${cs}.ics`} download={`${cs}.ics`}>{t('feed.download')}</a>
              </div>
            </article>
          );
        })}
      </div>

      <Slot name="CandyDivider" />

      <LandingInfo />

      <section aria-labelledby="gear" className="gear-section">
        <h2 id="gear">{t('landing.gearTitle')}</h2>
        <p className="muted">{t('landing.gearText')}</p>
        <Slot name="GearShowcase" captions={{
          handheld: t('gear.handheld'), base: t('gear.base'), mobile: t('gear.mobile'), mic: t('gear.mic'), antenna: t('gear.antenna'),
        }} />
      </section>

      <div style={{ margin: '32px 0' }}><Slot name="MorseDivider" label={t('landing.morse')} /></div>
      <section className="card" aria-labelledby="ics">
        <h2 id="ics">{t('landing.icsTitle')}</h2>
        <p className="muted">{t('landing.icsText')}</p>
        <div className="grid two">
          {config.callsigns.map((cs) => (
            <div key={cs}>
              <CopyField label={t('landing.feedOf', { station: cs })} value={feedHttpUrl(cs)} />
              <FeedLinks station={cs} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
