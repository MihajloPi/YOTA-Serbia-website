import { useI18n } from '../i18n';
import { useApp } from './state';

/** Config values that are words (not technical abbreviations) are translated for display; the value sent to the server is unchanged. */
export function useTerm(): (value: string) => string {
  const { t } = useI18n();
  return (value) => (value === 'Satellite' ? t('term.satellite') : value === 'Other' ? t('term.other') : value);
}

/** "20m (14 MHz)" where the config has a frequency, else just the (translated) band name. `short` is for tight places. */
export function useBandLabel(): (band: string, short?: boolean) => string {
  const term = useTerm();
  const { config } = useApp();
  return (band, short = false) => {
    const mhz = config?.bandMhz?.[band];
    return mhz && !short ? `${term(band)} (${mhz} MHz)` : term(band);
  };
}
