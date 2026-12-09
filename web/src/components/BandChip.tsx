import { chipStyle } from '../lib/bands';
export function BandChip({ band, mode }: { band: string; mode?: string }) {
  return <span className="band-chip" style={chipStyle(band)}>{band}{mode ? ` ${mode}` : ''}</span>;
}
