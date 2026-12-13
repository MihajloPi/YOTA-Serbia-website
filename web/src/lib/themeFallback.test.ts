import { describe, expect, it } from 'vitest';
import { THEME_INIT_FALLBACK } from '../../theme-init-fallback';

/** The built-in fallback must behave like the real theme-init.js: the Light/Dark/System select depends on window.yotaTheme. */
function run(stored: string | null, prefersLight: boolean) {
  const store = new Map<string, string>(stored ? [['theme', stored]] : []);
  const attrs: Record<string, string> = {};
  const meta = { v: '', setAttribute(_k: string, val: string) { this.v = val; } };
  const win: Record<string, unknown> = {
    matchMedia: () => ({ matches: prefersLight, addEventListener() {} }),
  };
  const doc = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } }, querySelector: () => meta };
  const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  new Function('window', 'document', 'localStorage', THEME_INIT_FALLBACK)(win, doc, ls);
  return { win: win as { yotaTheme: { get(): string; set(p: string): void } }, attrs, store, meta };
}

describe('theme-init fallback', () => {
  it('defines window.yotaTheme and follows the device by default', () => {
    const a = run(null, true);
    expect(a.attrs['data-theme']).toBe('light');
    expect(a.win.yotaTheme.get()).toBe('system');
    expect(run(null, false).attrs['data-theme']).toBe('dark');
  });
  it('the Light/Dark/System select works and persists', () => {
    const a = run(null, false);
    a.win.yotaTheme.set('light');
    expect(a.attrs['data-theme']).toBe('light');
    expect(a.store.get('theme')).toBe('light');
    expect(a.meta.v).toBe('#f4f7fc');
    a.win.yotaTheme.set('system');
    expect(a.attrs['data-theme']).toBe('dark');
    expect(a.store.has('theme')).toBe(false);
    expect(run('light', false).attrs['data-theme']).toBe('light');
  });
});
