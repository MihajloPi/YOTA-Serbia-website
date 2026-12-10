import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal, ModalActions } from './Modal';
import { BandChip } from './BandChip';
import { api } from '../lib/api';
import { useApp, useNow } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { useTerm } from '../lib/terms';
import { cancelLocked, fmtDate, fmtDateTime, fmtLocalRange, fmtTime, fmtUtcRange, isoDay, toIsoUtc, SLOT_MS } from '../lib/time';
import type { Span } from '../lib/spans';

const pick = (key: string, valid: string[], fallback: string) => {
  const v = localStorage.getItem(key);
  return v && valid.includes(v) ? v : fallback;
};

export function BookingDialog({ station, startMs, endMs, avoid, onClose }: {
  station: string; startMs: number; endMs: number;
  /** a band/mode already taken at this time: start with a different combination */
  avoid?: { band: string; mode: string };
  onClose: () => void;
}) {
  const { config, addBookings, localTz, toast, user } = useApp();
  const needsName = !!user && user.role !== 'admin' && (!user.firstName || !user.lastName);
  const { t, tp } = useI18n();
  const errText = useErrorText();
  const term = useTerm();
  const [st, setSt] = useState(station);
  const [band, setBand] = useState(() => pick('lastBand', config!.bands, config!.bands[0]));
  const [mode, setMode] = useState(() => {
    const m = pick('lastMode', config!.modes, config!.modes[0]);
    const b = pick('lastBand', config!.bands, config!.bands[0]);
    return avoid && avoid.band === b && avoid.mode === m ? config!.modes.find((x) => x !== m) ?? m : m;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const blocks = (endMs - startMs) / SLOT_MS;
  const crosses = isoDay(startMs, 'UTC') !== isoDay(endMs - 1, 'UTC');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.book({ station: st, band, mode, start: toIsoUtc(startMs), end: toIsoUtc(endMs) });
      localStorage.setItem('lastBand', band); localStorage.setItem('lastMode', mode); localStorage.setItem('lastStation', st);
      addBookings(r.bookings);
      toast(t('toast.booked'));
      onClose();
    } catch (ex) {
      setErr(errText(ex));
      setBusy(false);
    }
  }

  return (
    <Modal title={t('book.title')} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="summary">
          <div className="utc">{fmtUtcRange(startMs, endMs)}</div>
          <div className="muted">{t('book.local', { range: fmtLocalRange(startMs, endMs, localTz) })}</div>
          <div className="muted">{tp('book.blocks', blocks)} {t('book.alwaysUtc')}</div>
          {crosses && <div className="notice">{t('book.crossesMidnight', { end: `${fmtDateTime(endMs, 'UTC')} UTC` })}</div>}
        </div>
        <div className="field">
          <label htmlFor="bk-station">{t('book.callsign')}</label>
          <select id="bk-station" value={st} onChange={(e) => setSt(e.target.value)}>
            {config!.callsigns.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="grid two">
          <div className="field">
            <label htmlFor="bk-band">{t('book.band')}</label>
            <select id="bk-band" value={band} onChange={(e) => setBand(e.target.value)}>
              {config!.bands.map((b) => <option key={b} value={b}>{term(b)}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bk-mode">{t('book.mode')}</label>
            <select id="bk-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
              {config!.modes.map((m) => <option key={m} value={m}>{term(m)}</option>)}
            </select>
          </div>
        </div>
        <p className="hint">{t('book.rule', { station: st })}</p>
        <p className="hint">{t('log.rule')}</p>
        {user?.role !== 'admin' && cancelLocked(startMs, Date.now(), config!.cancelLockHours) && (
          <div className="notice" role="status">{t('lock.warn', { hours: config!.cancelLockHours })}</div>
        )}
        {user?.banned && <div className="alert error" role="alert">{t('err.banned')}</div>}
        {needsName && <div className="alert error" role="alert">{t('err.name_required')} <Link to="/my-slots">{t('name.go')}</Link></div>}
        <ModalActions error={err}>
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={busy || user?.banned || needsName}>{busy ? t('book.booking') : t('book.confirm')}</button>
        </ModalActions>
      </form>
    </Modal>
  );
}

/** Cancel all or only some 30-minute blocks of a booking (trim either end, free single blocks). */
export function ManageDialog({ span, onClose }: { span: Span; onClose: () => void }) {
  const { bookings, removeIds, tz, tzMode, localTz, user, toast, config } = useApp();
  const { t, tp } = useI18n();
  const errText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(15000);
  const isAdmin = user?.role === 'admin';
  const blocks = useMemo(
    () => bookings.filter((b) => span.ids.includes(b.id)).map((b) => ({ id: b.id, s: Date.parse(b.start), e: Date.parse(b.end) }))
      .sort((a, b) => a.s - b.s).filter((b) => isAdmin || b.e > now),
    [bookings, span.ids, isAdmin, now],
  );
  const hours = config!.cancelLockHours;
  const locked = (b: { s: number }) => !isAdmin && cancelLocked(b.s, now, hours);
  const free = blocks.filter((b) => !locked(b));
  // never pre-tick several blocks: cancelling must be a deliberate choice (a single block has no list)
  const [sel, setSel] = useState<Set<number>>(() => new Set(blocks.length === 1 && free.length === 1 ? [blocks[0].id] : []));
  const toggle = (id: number) => setSel((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ids = free.filter((b) => sel.has(b.id)).map((b) => b.id);

  async function go() {
    setBusy(true); setErr(null);
    try { await api.cancel(ids); removeIds(ids); toast(t('toast.cancelled')); onClose(); }
    catch (ex) { setErr(errText(ex)); setBusy(false); }
  }
  const suffix = tz === 'UTC' ? 'UTC' : t('tz.local').toLowerCase();
  const spanDay = isoDay(span.startMs, tz);
  return (
    <Modal title={t('manage.title')} onClose={onClose}>
      <div className="summary">
        <div><b className="mono">{span.station}</b> <BandChip band={span.band} mode={span.mode} /> {span.callsign}</div>
        <div className="utc">{fmtUtcRange(span.startMs, span.endMs)}</div>
        {tzMode === 'local' && <div className="muted">{t('book.local', { range: fmtLocalRange(span.startMs, span.endMs, localTz) })}</div>}
        {span.note && <div className="note-text">{t('note.label')}: {span.note}</div>}
      </div>
      {blocks.length === 0 && <p className="hint">{t('manage.nothing')}</p>}
      {free.length < blocks.length && <div className="notice" role="status">{t('lock.rule', { hours })}</div>}
      {blocks.length > 1 && (
        <>
          <p className="hint">{t('manage.pick')}</p>
          <div className="row" style={{ marginBottom: 8 }}>
            <button type="button" className="btn small" onClick={() => setSel(new Set(free.map((b) => b.id)))} disabled={!free.length}>{t('manage.all')}</button>
            <button type="button" className="btn small" onClick={() => setSel(new Set())}>{t('manage.none')}</button>
            <button type="button" className="btn small" onClick={() => setSel(new Set([blocks[0].id]))} disabled={locked(blocks[0])}>{t('manage.first')}</button>
            <button type="button" className="btn small" onClick={() => setSel(new Set([blocks[blocks.length - 1].id]))} disabled={locked(blocks[blocks.length - 1])}>{t('manage.last')}</button>
          </div>
          <ul className="block-picker" aria-label={t('manage.blocks')}>
            {blocks.map((b) => (
              <li key={b.id}>
                <label className={locked(b) ? 'check locked' : 'check'}>
                  <input type="checkbox" checked={sel.has(b.id) && !locked(b)} disabled={locked(b)} onChange={() => toggle(b.id)} />
                  <span className="mono">{fmtTime(b.s, tz)}-{fmtTime(b.e, tz)}</span> <span className="muted">{suffix}</span>
                  {isoDay(b.s, tz) !== spanDay
                    ? <span className="muted">{fmtDate(b.s, tz)}</span>
                    : isoDay(b.e, tz) !== spanDay && <span className="muted">({fmtDate(b.e, tz)})</span>}
                  {locked(b) && <span className="pill">{t('lock.tag')}</span>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="hint" role="status">{tp('manage.summary', ids.length, { total: blocks.length })}</p>
      <ModalActions error={err}>
        <button type="button" className="btn" onClick={onClose}>{t('manage.keep')}</button>
        <button type="button" className="btn danger" onClick={go} disabled={busy || !ids.length}>{busy ? t('manage.cancelling') : t('manage.cancel')}</button>
      </ModalActions>
    </Modal>
  );
}
