import type { CSSProperties } from 'react';

/** CSS custom property name the theme is expected to define for a band; falls back to --band-other. */
export function bandColor(band: string): string {
  return `var(--band-${band.toLowerCase().replace(/[^a-z0-9]/g, '')}, var(--band-other))`;
}
export const chipStyle = (band: string): CSSProperties => ({ ['--chip' as string]: bandColor(band) });
