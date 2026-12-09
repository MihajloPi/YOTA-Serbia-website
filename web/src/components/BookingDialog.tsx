import { useState } from 'react';
import { Modal } from './Modal';
import { BandChip } from './BandChip';
import { ApiError, api } from '../lib/api';
import { useApp } from '../lib/state';
import { fmtLocalRange, fmtUtcRange, toIsoUtc, SLOT_MS } from '../lib/time';
import type { Span } from '../lib/spans';

export function BookingDialog({ station, startMs, endMs, onClose }: { station: string; startMs: number; endMs: number; onClose: () => void }) {
  const { config, addBookings, localTz } = useApp();
  const [st, setSt] = useState(station);
  const [band, setBand] = useState(() => { const b = localStorage.getItem('lastBand'); return b && config?.bands.includes(b) ? b : config!.bands[0]; });
  const [mode, setMode] = useState(() => { const m = localStorage.getItem('lastMode'); return m && config?.modes.includes(m) ? m : config!.modes[0]; });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const blocks = (endMs - startMs) / SLOT_MS;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await api.book({ station: st, band, mode, start: toIsoUtc(startMs), end: toIsoUtc(endMs) });
      localStorage.setItem('lastBand', band); localStorage.setItem('lastMode', mode);
      addBookings(r.bookings);
      onClose();
    } catch (ex) {
      setErr(ex instanceof ApiError ? ex.message : 'Could not book. Try again.');
      setBusy(false);
    }
  }

  return (
    <Modal title="Book operating time" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="summary">
          <div className="utc">{fmtUtcRange(startMs, endMs)}</div>
          <div className="muted">Local: {fmtLocalRange(startMs, endMs, localTz)}</div>
          <div className="muted">{blocks} block{blocks > 1 ? 's' : ''} of 30 minutes. Bookings are always in UTC.</div>
        </div>
        <div className="field">
          <label htmlFor="bk-station">Callsign</label>
          <select id="bk-station" value={st} onChange={(e) => setSt(e.target.value)}>
            {config!.callsigns.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="grid two">
          <div className="field">
            <label htmlFor="bk-band">Band</label>
            <select id="bk-band" value={band} onChange={(e) => setBand(e.target.value)}>
              {config!.bands.map((b) => <option key={b}>{b}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bk-mode">Mode</label>
            <select id="bk-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
              {config!.modes.map((m) => <option key={m}>{m}</option>)}
            </select>
          </div>
        </div>
        <p className="hint">Rejected only if {st} is already booked on the same band and mode, or if you already have a booking at that time.</p>
        {err && <div className="alert error" role="alert">{err}</div>}
        <div className="row between">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Booking...' : 'Confirm booking'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function CancelDialog({ span, onClose }: { span: Span; onClose: () => void }) {
  const { bookings, removeIds, localTz, user } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = Date.now();
  const ids = bookings.filter((b) => span.ids.includes(b.id) && (user?.role === 'admin' || Date.parse(b.end) > now)).map((b) => b.id);
  async function go() {
    setBusy(true); setErr(null);
    try { await api.cancel(ids); removeIds(ids); onClose(); }
    catch (ex) { setErr(ex instanceof ApiError ? ex.message : 'Could not cancel.'); setBusy(false); }
  }
  return (
    <Modal title="Cancel booking" onClose={onClose}>
      <div className="summary">
        <div><b className="mono">{span.station}</b> <BandChip band={span.band} mode={span.mode} /> {span.callsign}</div>
        <div className="utc">{fmtUtcRange(span.startMs, span.endMs)}</div>
        <div className="muted">Local: {fmtLocalRange(span.startMs, span.endMs, localTz)}</div>
      </div>
      {ids.length < span.ids.length && <p className="hint">Blocks that have already ended are kept; {ids.length} remaining block(s) will be cancelled.</p>}
      {err && <div className="alert error" role="alert">{err}</div>}
      <div className="row between">
        <button className="btn" onClick={onClose}>Keep it</button>
        <button className="btn danger" onClick={go} disabled={busy || !ids.length}>{busy ? 'Cancelling...' : 'Cancel booking'}</button>
      </div>
    </Modal>
  );
}
