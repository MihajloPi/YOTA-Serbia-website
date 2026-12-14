import { useApp } from './state';
import { useI18n } from '../i18n';
import type { User } from './api';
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
 * one. A language picked in the UI is kept for the page but NEVER written to the account (that is only done in the
 * account area); emails triggered by a page action carry the page language with the request instead.
 */
export function useSignIn(): (u: User) => void {
  const { setUser } = useApp();
  const { lang, setLang } = useI18n();
  return (u) => {
    setUser(u);
    if (u.lang === lang) return;
    if (!langIsExplicit()) setLang(u.lang);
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
