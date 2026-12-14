import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useBandLabel } from '../lib/terms';
import { bandColor } from '../lib/bands';
import type { PickState } from './ModePicker';

/** One or more bands as checkable chips with their frequency; same taken/yours marking as the mode chips. */
export function BandPicker({ value, onChange, state }: { value: string[]; onChange: (bands: string[]) => void; state?: (band: string) => PickState }) {
  const { config } = useApp();
  const { t } = useI18n();
  const label = useBandLabel();
  const toggle = (b: string) => onChange(value.includes(b) ? value.filter((x) => x !== b) : config!.bands.filter((x) => x === b || value.includes(x)));
  return (
    <fieldset className="field mode-picker band-picker">
      <legend>{t('book.bands')}</legend>
      <div className="pick-tools">
        <button type="button" className="btn small" onClick={() => onChange(config!.bands.filter((b) => value.includes(b) || !state?.(b)))}>{t('book.all')}</button>
        <button type="button" className="btn small" onClick={() => onChange([])}>{t('book.clear')}</button>
      </div>
      <div className="mode-chips">
        {config!.bands.map((b) => {
          const st = state?.(b) ?? null;
          const off = !!st && !value.includes(b);
          return (
            <label key={b} className={`mode-pick band-pick${value.includes(b) ? ' on' : ''}${off ? ` off ${st}` : ''}`}>
              <input type="checkbox" checked={value.includes(b)} disabled={off} onChange={() => toggle(b)} />
              <span className="band-swatch" style={{ ['--chip' as string]: bandColor(b) }} aria-hidden="true" />
              <span>{label(b)}</span>
              {st && <span className="pick-hint">{t(st === 'taken' ? 'book.taken' : 'book.mine')}</span>}
            </label>
          );
        })}
      </div>
      <p className="hint">{t('book.bandsHint')}</p>
    </fieldset>
  );
}
