import { useI18n } from '../i18n';

/** Config values that are words (not technical abbreviations) are translated for display; the value sent to the server is unchanged. */
export function useTerm(): (value: string) => string {
  const { t } = useI18n();
  return (value) => (value === 'Satellite' ? t('term.satellite') : value === 'Other' ? t('term.other') : value);
}
