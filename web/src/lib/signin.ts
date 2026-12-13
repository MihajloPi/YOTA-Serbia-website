import { useApp } from './state';
import { useI18n } from '../i18n';
import { api, type User } from './api';
import { readPrefs } from './prefs';

const CHOSEN = 'langChosen';
/** Remember that the user clicked the language switch during this visit. */
export const markLangChosen = () => sessionStorage.setItem(CHOSEN, '1');
/** A language the visitor picked in this visit or in an earlier one (settings cookie / stored choice). */
export const langIsExplicit = (): boolean => {
  try { return !!sessionStorage.getItem(CHOSEN) || !!readPrefs().lang || localStorage.getItem('lang') !== null; } catch { return false; }
};

/**
 * After login/verification: on a device where the user has not just picked a language, apply the account's saved
 * one; if they did pick one, store it on the account so emails follow it.
 */
export function useSignIn(): (u: User) => void {
  const { setUser } = useApp();
  const { lang, setLang } = useI18n();
  return (u) => {
    setUser(u);
    if (u.lang === lang) return;
    if (langIsExplicit()) void api.setLang(lang).catch(() => undefined);
    else setLang(u.lang);
  };
}

/** A calendar selection made while logged out, kept across the login/registration. */
const SELECTION = 'pendingSelection';
export interface Selection { station: string; startMs: number; endMs: number }
export const saveSelection = (s: Selection) => sessionStorage.setItem(SELECTION, JSON.stringify(s));
export function readSelection(): Selection | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SELECTION) ?? 'null') as Selection | null;
    return s && typeof s.station === 'string' && Number.isFinite(s.startMs) && Number.isFinite(s.endMs) ? s : null;
  } catch { return null; }
}
export const clearSelection = () => sessionStorage.removeItem(SELECTION);
