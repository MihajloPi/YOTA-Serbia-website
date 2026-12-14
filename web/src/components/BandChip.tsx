import { bandColor, modePattern } from '../lib/bands';
import { useBandLabel, useTerm } from '../lib/terms';
import { useI18n } from '../i18n';
import { useApp } from '../lib/state';
import { groupPairs, type Pair } from '../lib/spans';

/** Longer than this and a chip shrinks to "2 bands · 3 modes" (the full list stays in its title and for screen readers). */
const COMPACT_OVER = 34;
/** More band/mode pairs than this are never spelled out in a chip. */
const MANY_PAIRS = 8;

/**
 * What is held, never more than is really booked. `pairs` (the exact band/mode pairs) is preferred: bands that hold the same
 * modes share a chip ("20m+40m CW SSB"), different pairs get their own chip ("20m CW" "40m SSB"). `band(s)` + `modes` is the
 * simple form for one band set x one mode set.
 */
export function BandChip({ band, bands, modes, pairs, expand = false, modesOnly = false }: { band?: string; bands?: string[]; modes?: string[]; pairs?: Pair[]; expand?: boolean; modesOnly?: boolean }) {
  const term = useTerm();
  const label = useBandLabel();
  const { t, tp } = useI18n();
  const { config } = useApp();
  const groups = pairs ? groupPairs(pairs, config?.bands, config?.modes) : null;
  if (groups && groups.length > 1) {
    if (!expand && pairs!.length > MANY_PAIRS) {
      const full = groups.map((g) => `${g.bands.map((b) => label(b)).join(', ')}: ${g.modes.map(term).join(', ')}`).join('; ');
      return <span className="band-chip" style={{ ['--chip' as string]: bandColor(groups[0].bands[0]) }} title={full}><span aria-hidden="true">{t('cal.combosCount', { n: pairs!.length })}</span><span className="sr-only">{full}</span></span>;
    }
    return <span className="chip-groups">{groups.map((g) => <BandChip key={g.bands.join('+')} bands={g.bands} modes={g.modes} expand={expand} modesOnly={modesOnly} />)}</span>;
  }
  const bs = groups?.[0]?.bands ?? (bands?.length ? bands : band ? [band] : []);
  const ms = groups?.[0]?.modes ?? modes;
  const first = bs[0] ?? '';
  const bandText = modesOnly ? '' : bs.map((b) => label(b)).join(', ');
  const full = [bandText, (ms ?? []).map(term).join(', ')].filter(Boolean).join(' - ');
  const style = { ['--chip' as string]: bandColor(first) };
  if (!expand && (bs.length > 1 || (ms?.length ?? 0) > 1) && full.length > COMPACT_OVER) {
    const parts = [bs.length > 1 ? tp('bands.count', bs.length) : label(first), (ms?.length ?? 0) > 1 ? tp('modes.count', ms!.length) : ms?.[0] ? term(ms[0]) : ''].filter(Boolean);
    return <span className="band-chip" style={style} title={full}><span aria-hidden="true">{parts.join(' · ')}</span><span className="sr-only">{full}</span></span>;
  }
  if (!ms || ms.length === 0) return <span className="band-chip" style={style}>{bandText}</span>;
  if (ms.length === 1) return <span className="band-chip" style={{ ...style, ['--mode-pat' as string]: modePattern(ms[0]) }}>{bandText} {term(ms[0])}</span>;
  return (
    <span className="band-chip multi" style={style}>
      {bandText}{' '}
      {ms.map((m, i) => (
        <span key={m} className="band-chip-mode" style={{ ['--mode-pat' as string]: modePattern(m) }}>{term(m)}{i < ms.length - 1 && <span className="sr-only">, </span>}</span>
      ))}
    </span>
  );
}
