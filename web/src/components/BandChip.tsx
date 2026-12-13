import { bandColor, modePattern } from '../lib/bands';
import { useTerm } from '../lib/terms';

/** Band and every mode held; each mode has its own texture swatch next to its name. */
export function BandChip({ band, modes }: { band: string; modes?: string[] }) {
  const term = useTerm();
  if (!modes || modes.length === 0) return <span className="band-chip" style={{ ['--chip' as string]: bandColor(band) }}>{term(band)}</span>;
  if (modes.length === 1) {
    return <span className="band-chip" style={{ ['--chip' as string]: bandColor(band), ['--mode-pat' as string]: modePattern(modes[0]) }}>{term(band)} {term(modes[0])}</span>;
  }
  return (
    <span className="band-chip multi" style={{ ['--chip' as string]: bandColor(band) }}>
      {term(band)}{' '}
      {modes.map((m, i) => (
        <span key={m} className="band-chip-mode" style={{ ['--mode-pat' as string]: modePattern(m) }}>{i > 0 ? '+' : ''}{term(m)}</span>
      ))}
    </span>
  );
}
