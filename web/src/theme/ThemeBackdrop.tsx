import { Snow } from './Snow';

/** Fixed full-page decorative layer, behind all content. */
export function ThemeBackdrop() {
  return (
    <div className="theme-backdrop" aria-hidden="true">
      <Snow />
    </div>
  );
}
