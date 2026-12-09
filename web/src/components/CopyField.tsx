import { useState } from 'react';

export function CopyField({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 2000); }
    catch { /* user can still select the field */ }
  }
  const id = `cf-${label.replace(/\W/g, '')}`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="copy-row">
        <input id={id} readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn small" onClick={copy}>{done ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}
