import type { ComponentType, ReactNode } from 'react';
import * as Theme from '../theme';

const registry = Theme as unknown as Record<string, unknown>;

/**
 * The ONLY way app code uses theme decorations. Renders the named export of web/src/theme/index.ts,
 * or `fallback` (default nothing) when the active theme does not provide it, so replacing the theme
 * can never break a page. Optional names used: see "Theme contract" in architect.md.
 */
export function Slot({ name, fallback = null, ...props }: { name: string; fallback?: ReactNode } & Record<string, unknown>) {
  const C = registry[name];
  if (typeof C !== 'function') return <>{fallback}</>;
  const Comp = C as ComponentType<Record<string, unknown>>;
  return <Comp {...props} />;
}
