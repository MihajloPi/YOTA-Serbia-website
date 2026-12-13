import { bandColor, modePattern } from '../lib/bands';
import { useBandLabel, useTerm } from '../lib/terms';
import { useI18n } from '../i18n';

/** Longer than this and a chip shrinks to "2 bands - 3 modes" (the full list stays in its title and for screen readers). */
const COMPACT_OVER = 34;

/** Band(s) with frequency and every mode held; each mode has its own texture swatch next to its name. */
export function BandChip({ band, bands, modes, expand = false, modesOnly = false }: { band?: string; bands?: string[]; modes?: string[]; expand?: boolean; modesOnly?: boolean }) {
  const term = useTerm();
  const label = useBandLabel();
  const { t } = useI18n();
  const bs = bands?.length ? bands : band ? [band] : [];
  const first = bs[0] ?? '';
  const bandText = modesOnly ? '' : bs.map((b) => label(b)).join(', ');
  const full = [bandText, (modes ?? []).map(term).join(', ')].filter(Boolean).join(' - ');
  const style = { ['--chip' as string]: bandColor(first) };
  if (!expand && (bs.length > 1 || (modes?.length ?? 0) > 1) && full.length > COMPACT_OVER) {
    const parts = [bs.length > 1 ? t('bands.count', { n: bs.length }) : label(first), (modes?.length ?? 0) > 1 ? t('cal.modesCount', { n: modes!.length }) : modes?.[0] ? term(modes[0]) : ''].filter(Boolean);
    return <span className="band-chip" style={style} title={full}><span aria-hidden="true">{parts.join(' \u00b7 ')}</span><span className="sr-only">{full}</span></span>;
  }
  if (!modes || modes.length === 0) return <span className="band-chip" style={style}>{bandText}</span>;
  if (modes.length === 1) return <span className="band-chip" style={{ ...style, ['--mode-pat' as string]: modePattern(modes[0]) }}>{bandText} {term(modes[0])}</span>;
  return (
    <span className="band-chip multi" style={style}>
      {bandText}{' '}
      {modes.map((m, i) => (
        <span key={m} className="band-chip-mode" style={{ ['--mode-pat' as string]: modePattern(m) }}>{i > 0 ? '+' : ''}{term(m)}</span>
      ))}
    </span>
  );
}
