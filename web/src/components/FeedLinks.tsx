import { useState } from 'react';
import { useI18n } from '../i18n';

/** Copy text with a fallback for browsers/contexts without the async Clipboard API (plain http, older mobile browsers). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

export const feedPath = (station: string) => `/api/calendar/${station}.ics`;
export const feedHttpUrl = (station: string) => `${location.origin}${feedPath(station)}`;
export const feedWebcalUrl = (station: string) => `webcal://${location.host}${feedPath(station)}`;

/** Subscribe actions for one station's .ics feed: copy URL (with visible feedback), webcal:// link, Google Calendar link, download. */
export function FeedLinks({ station, compact = false }: { station: string; compact?: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  async function copy() {
    const ok = await copyText(feedHttpUrl(station));
    setState(ok ? 'ok' : 'fail');
    if (ok) setTimeout(() => setState('idle'), 2500);
  }
  return (
    <div className={`feed-links${compact ? ' compact' : ''}`}>
      <button type="button" className="btn small" onClick={copy}>
        {state === 'ok' ? t('feed.copied') : t('feed.copy', { station })}
      </button>
      <a className="btn small" href={feedWebcalUrl(station)}>{t('feed.webcal')}</a>
      <a className="btn small" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feedWebcalUrl(station))}`} target="_blank" rel="noopener noreferrer">{t('feed.google')}</a>
      <a className="btn small" href={feedPath(station)} download={`${station}.ics`}>{t('feed.download')}</a>
      <span className="sr-only" role="status" aria-live="polite">{state === 'ok' ? t('feed.copied') : state === 'fail' ? t('feed.copyFailed') : ''}</span>
      {state === 'fail' && (
        <div className="copy-fallback" role="alert">
          <span className="alert error">{t('feed.copyFailed')}</span>
          <input readOnly value={feedHttpUrl(station)} aria-label={t('landing.feedOf', { station })} autoFocus onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
    </div>
  );
}
