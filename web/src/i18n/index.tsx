import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, type Key } from './en';
import { srLatn } from './sr-latn';
import { hu } from './hu';
import { setLocale } from '../lib/time';
import { readPrefs, savePrefs } from '../lib/prefs';

/**
 * Lightweight i18n. Dictionaries live in ./en.ts and ./sr-latn.ts (NOT in the theme folder).
 * To add Serbian Cyrillic later: add ./sr-cyrl.ts (typed Record<Key,string>) and one entry to LANGUAGES.
 */
export type Lang = 'sr-Latn' | 'hu' | 'en';
export interface LanguageInfo { code: Lang; short: string; name: string; locale: string; dict: Record<Key, string> }
export const LANGUAGES: LanguageInfo[] = [
  { code: 'sr-Latn', short: 'SR', name: 'Srpski (latinica)', locale: 'sr-Latn', dict: srLatn },
  { code: 'hu', short: 'HU', name: 'Magyar', locale: 'hu-HU', dict: hu },
  { code: 'en', short: 'EN', name: 'English', locale: 'en-GB', dict: en },
];
export const DEFAULT_LANG: Lang = 'sr-Latn';
const STORAGE_KEY = 'lang';

export function interpolate(s: string, params?: Record<string, string | number>): string {
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s;
}

/** The visitor's own choice, else Serbian for everyone (the browser's language is deliberately ignored). */
export function detectLang(stored: string | null): Lang {
  return stored === 'en' || stored === 'sr-Latn' || stored === 'hu' ? stored : DEFAULT_LANG;
}

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  locale: string;
  t: (key: Key, params?: Record<string, string | number>) => string;
  /** plural-aware: looks up `${base}.one|few|other` for the active locale */
  tp: (base: string, n: number, params?: Record<string, string | number>) => string;
  has: (key: string) => boolean;
}
const Ctx = createContext<I18n | null>(null);
export function useI18n(): I18n {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider missing');
  return c;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => detectLang(readPrefs().lang ?? localStorage.getItem(STORAGE_KEY)));
  const info = LANGUAGES.find((l) => l.code === lang)!;
  setLocale(info.locale); // synchronous so date helpers used during this render already use it
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = useCallback((l: Lang) => { localStorage.setItem(STORAGE_KEY, l); savePrefs({ lang: l }); setLangState(l); }, []);
  const value = useMemo<I18n>(() => {
    const dict = info.dict as Record<string, string>;
    const fallback = en as Record<string, string>;
    const rules = new Intl.PluralRules(info.locale);
    const lookup = (key: string) => dict[key] ?? fallback[key];
    return {
      lang, setLang, locale: info.locale,
      t: (key, params) => interpolate(lookup(key) ?? key, params),
      tp: (base, n, params) => {
        // Serbian says "0,5 sata", "1,5 sata", "4,5 sata" for every fraction (the "few" form)
        const form = lang === 'sr-Latn' && !Number.isInteger(n) ? 'few' : rules.select(n);
        return interpolate(lookup(`${base}.${form}`) ?? lookup(`${base}.other`) ?? base, { n, ...params });
      },
      has: (key) => lookup(key) !== undefined,
    };
  }, [lang, info, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
