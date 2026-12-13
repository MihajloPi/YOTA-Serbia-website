import { useApp } from './state';
import { useI18n } from '../i18n';
import { utcOffsetLabel, zoneTag } from './time';
import { nowMs } from './clock';
export { utcOffsetLabel };

/**
 * How times are labelled. short = "UTC" or "local" (tight spots); full = "UTC" or "local (Europe/Belgrade, UTC+1)", so a
 * reader never has to guess which clock a time is on.
 */
export function useZoneLabel(): { short: string; full: string } {
  const { tz, localTz } = useApp();
  const { t } = useI18n();
  if (tz === 'UTC') return { short: 'UTC', full: 'UTC' };
  const short = t('tz.local').toLowerCase();
  return { short, full: `${short} (${zoneTag(localTz, nowMs())})` };
}
