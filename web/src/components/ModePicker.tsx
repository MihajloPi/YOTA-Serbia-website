import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useTerm } from '../lib/terms';
import { modePattern } from '../lib/bands';

export type PickState = 'taken' | 'mine' | null;

/**
 * One or more modes as big checkable chips (at least one is required by the caller). Selection keeps the configured order.
 * `state` marks options that are taken by another operator (grey, disabled) or already yours (disabled), with a visible word.
 */
export function ModePicker({ value, onChange, state }: { value: string[]; onChange: (modes: string[]) => void; state?: (mode: string) => PickState }) {
  const { config } = useApp();
  const { t } = useI18n();
  const term = useTerm();
  const toggle = (m: string) => onChange(value.includes(m) ? value.filter((x) => x !== m) : config!.modes.filter((x) => x === m || value.includes(x)));
  return (
    <fieldset className="field mode-picker">
      <legend>{t('book.modes')}</legend>
      <div className="pick-tools">
        <button type="button" className="btn small" onClick={() => onChange(config!.modes.filter((m) => value.includes(m) || !state?.(m)))}>{t('book.all')}</button>
        <button type="button" className="btn small" onClick={() => onChange([])}>{t('book.clear')}</button>
      </div>
      <div className="mode-chips">
        {config!.modes.map((m) => {
          const st = state?.(m) ?? null;
          const off = !!st && !value.includes(m);
          return (
            <label key={m} className={`mode-pick${value.includes(m) ? ' on' : ''}${off ? ` off ${st}` : ''}`}>
              <input type="checkbox" checked={value.includes(m)} disabled={off} onChange={() => toggle(m)} />
              <span className="mode-swatch" style={{ ['--mode-pat' as string]: modePattern(m) }} aria-hidden="true" />
              <span>{term(m)}</span>
              {st && <span className="pick-hint">{t(st === 'taken' ? 'book.taken' : 'book.mine')}</span>}
            </label>
          );
        })}
      </div>
      <p className="hint">{t('book.modesHint')}</p>
    </fieldset>
  );
}
