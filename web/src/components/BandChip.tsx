import { chipStyle } from '../lib/bands';
import { useTerm } from '../lib/terms';
export function BandChip({ band, mode }: { band: string; mode?: string }) {
  const term = useTerm();
  return <span className="band-chip" style={chipStyle(band, mode)}>{term(band)}{mode ? ` ${term(mode)}` : ''}</span>;
}
