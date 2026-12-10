/** WCAG AA contrast of the theme tokens in both modes: text 4.5:1, non-text (borders, rings, focus) 3:1. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(process.cwd(), 'web/src/theme/theme.css'), 'utf8');
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const dark = block(':root');
const modes = { dark, light: { ...dark, ...block(":root[data-theme='light']") } };

type RGB = [number, number, number];
function parse(v: string, under?: RGB): RGB {
  if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as RGB;
  const [r, g, b, a = 1] = v.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((c, i) => c * a + under![i] * (1 - a)) as RGB;
}
const lum = (c: RGB) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: RGB, b: RGB) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

describe.each(Object.entries(modes))('%s theme contrast', (_name, t) => {
  const c = (name: string, under?: RGB) => parse(t[name], under);
  const surfaces = ['--color-bg', '--color-bg-elevated', '--color-surface'];
  it('text colours are at least 4.5:1', () => {
    for (const bg of [...surfaces, '--color-surface-2'])
      for (const fg of ['--color-text', '--color-text-muted', '--color-accent'])
        expect(ratio(c(fg), c(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const [fg, bg] of [['--color-primary-contrast', '--color-primary'], ['--color-primary-contrast', '--color-primary-hover'], ['--color-danger', '--color-danger-bg'], ['--color-success', '--color-success-bg'], ['--color-danger', '--color-surface']])
      expect(ratio(c(fg), c(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it('text on every band colour is at least 4.5:1', () => {
    for (const k of Object.keys(t).filter((k) => k.startsWith('--band-') && k !== '--band-text'))
      expect(ratio(c('--band-text'), c(k)), k).toBeGreaterThanOrEqual(4.5);
  });
  it('borders, grid lines and the focus ring are at least 3:1', () => {
    for (const bg of surfaces) {
      for (const fg of ['--color-border', '--color-focus', '--color-now'])
        expect(ratio(c(fg), c(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
      expect(ratio(c('--color-grid-line-strong', c(bg)), c(bg)), `grid on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('pre-paint script', () => {
  it('uses the same background colours for theme-color as the tokens', () => {
    const js = readFileSync(join(process.cwd(), 'web/src/theme/theme-init.js'), 'utf8');
    for (const [name, t] of Object.entries(modes)) expect(js).toContain(`${name}: '${t['--color-bg']}'`);
  });
});
