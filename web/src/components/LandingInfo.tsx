import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import type { Key } from '../i18n/en';
import { phonetic } from '../lib/phonetic';
import { eventBounds } from '../lib/eventWindow';

/** "What is December YOTA", who can take part, how booking works, UTC guide and operating tips. */
export function LandingInfo() {
  const { config } = useApp();
  const { t } = useI18n();
  if (!config) return null;
  const { from, to } = eventBounds(config);
  const callsigns = config.callsigns.join(` ${t('common.and')} `);
  const card = (title: Key, desc: Key, params?: Record<string, string>) => (
    <article className="card" key={title}>
      <h3>{t(title)}</h3>
      <p className="muted">{t(desc, params)}</p>
    </article>
  );
  return (
    <>
      <section aria-labelledby="about" className="info">
        <h2 id="about">{t('landing.aboutTitle')}</h2>
        <p>{t('landing.aboutBody', { callsigns })}</p>
        <p><a href="https://events.ham-yota.com/" target="_blank" rel="noopener noreferrer">{t('landing.aboutLink')}</a></p>
      </section>
      <section aria-labelledby="who" className="info">
        <h2 id="who">{t('who.title')}</h2>
        <div className="grid two">
          {card('who.youthTitle', 'who.youthDesc')}
          {card('who.clubsTitle', 'who.clubsDesc')}
        </div>
      </section>
      <section aria-labelledby="steps" className="info">
        <h2 id="steps">{t('steps.title')}</h2>
        <div className="grid two">
          {card('steps.1.title', 'steps.1.desc')}
          {card('steps.2.title', 'steps.2.desc', { from, to, hours: String(config.cancelLockHours) })}
          {card('steps.3.title', 'steps.3.desc')}
          {card('steps.4.title', 'steps.4.desc')}
        </div>
      </section>
      <section aria-labelledby="utcg" className="info card">
        <h2 id="utcg">{t('utc.title')}</h2>
        <p>{t('utc.guide')}</p>
      </section>
      <section aria-labelledby="tips" className="info">
        <h2 id="tips">{t('tips.title')}</h2>
        <ol className="tips">
          {([1, 2, 3, 4, 5] as const).map((n) => (
            <li key={n}><b>{t(`tips.${n}.title`)}:</b> {t(`tips.${n}.desc`, { phonetic: phonetic(config.callsigns[0]) })}</li>
          ))}
        </ol>
      </section>
    </>
  );
}
