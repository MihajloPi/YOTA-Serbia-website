import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useTerm } from '../lib/terms';
import { modePattern } from '../lib/bands';

/** One or more modes as big checkable chips (at least one is required by the caller). Selection keeps the configured order. */
export function ModePicker({ value, onChange }: { value: string[]; onChange: (modes: string[]) => void }) {
  const { config } = useApp();
  const { t } = useI18n();
  const term = useTerm();
  const toggle = (m: string) => onChange(value.includes(m) ? value.filter((x) => x !== m) : config!.modes.filter((x) => x === m || value.includes(x)));
  return (
    <fieldset className="field mode-picker">
      <legend>{t('book.modes')}</legend>
      <div className="mode-chips">
        {config!.modes.map((m) => (
          <label key={m} className={`mode-pick${value.includes(m) ? ' on' : ''}`}>
            <input type="checkbox" checked={value.includes(m)} onChange={() => toggle(m)} />
            <span className="mode-swatch" style={{ ['--mode-pat' as string]: modePattern(m) }} aria-hidden="true" />
            <span>{term(m)}</span>
          </label>
        ))}
      </div>
      <p className="hint">{t('book.modesHint')}</p>
    </fieldset>
  );
}
