import type { CSSProperties } from 'react';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** CSS custom property name the theme is expected to define for a band; falls back to --band-other. */
export function bandColor(band: string): string {
  return `var(--band-${slug(band)}, var(--band-other))`;
}
/** Texture token for a mode (--mode-<name>, fallback --mode-other) so modes differ by more than text. */
export function modePattern(mode: string): string {
  return `var(--mode-${slug(mode)}, var(--mode-other))`;
}
export const chipStyle = (band: string, mode?: string): CSSProperties => ({
  ['--chip' as string]: bandColor(band),
  ...(mode ? { ['--mode-pat' as string]: modePattern(mode) } : {}),
});
/** Each mode of a block is its own equal stripe: the band colour with that mode's texture on top. */
export const stripeStyle = (band: string, mode: string): CSSProperties => ({
  ['--chip' as string]: bandColor(band),
  ['--mode-pat' as string]: modePattern(mode),
});
