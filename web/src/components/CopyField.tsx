import { useState } from 'react';
import { useI18n } from '../i18n';
import { copyText } from './FeedLinks';

export function CopyField({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState<'idle' | 'ok' | 'fail'>('idle');
  async function copy() {
    setDone((await copyText(value)) ? 'ok' : 'fail');
    if (done !== 'fail') setTimeout(() => setDone('idle'), 2500);
  }
  const id = `cf-${label.replace(/\W/g, '')}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="copy-row">
        <input id={id} readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn small" onClick={copy}>{done === 'ok' ? t('feed.copiedShort') : t('feed.copyShort')}</button>
      </div>
      {done === 'fail' && <div className="alert error">{t('feed.copyFailed')}</div>}
      <span className="sr-only" role="status" aria-live="polite">{done === 'ok' ? t('feed.copied') : done === 'fail' ? t('feed.copyFailed') : ''}</span>
    </div>
  );
}
