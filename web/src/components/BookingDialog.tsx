import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal, ModalActions } from './Modal';
import { BandChip } from './BandChip';
import { api } from '../lib/api';
import { useApp, useNow } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { useBandLabel, useTerm } from '../lib/terms';
import { cancelLocked, fmtSpan, fmtDate, fmtDateTime, fmtLocalRange, fmtTime, fmtUtcRange, fromWall, isoDay, toIsoUtc, toWall, SLOT_MS } from '../lib/time';
import { groupPairs, type Span } from '../lib/spans';
import { useZoneLabel } from '../lib/zone';
import { ModePicker, type PickState } from './ModePicker';
import { BandPicker } from './BandPicker';
import { readPrefs, savePrefs } from '../lib/prefs';
import { nowMs } from '../lib/clock';

const pick = (key: string, valid: string[], fallback: string) => {
  const v = (key === 'lastBand' ? readPrefs().band : undefined) ?? localStorage.getItem(key);
  return v && valid.includes(v) ? v : fallback;
};
/** The bands used last time (settings cookie, else the old single lastBand). */
const pickBands = (valid: string[]): string[] => {
  const raw = readPrefs().bands;
  let saved: unknown = raw;
  if (!saved) { try { saved = JSON.parse(localStorage.getItem('lastBands') ?? 'null'); } catch { saved = null; } }
  const ok = Array.isArray(saved) ? valid.filter((b) => (saved as unknown[]).includes(b)) : [];
  return ok.length ? ok : [pick('lastBand', valid, valid[0])];
};
/** The modes used last time (new key lastModes; the old single lastMode is still understood). */
const pickModes = (valid: string[]): string[] => {
  try {
    const raw = readPrefs().modes ?? JSON.parse(localStorage.getItem('lastModes') ?? 'null');
    if (Array.isArray(raw)) { const ok = valid.filter((m) => raw.includes(m)); if (ok.length) return ok; }
  } catch { /* fall through */ }
  return [pick('lastMode', valid, valid[0])];
};

export function BookingDialog({ station, startMs: startProp, endMs: endProp, onClose }: {
  station: string; startMs: number; endMs: number;
  /** kept for callers: the dialog greys out whatever is taken, so no hint is needed */
  avoid?: { band: string; modes: string[] };
  onClose: () => void;
}) {
  const { config, addBookings, localTz, toast, user, bookings, tz, tzMode } = useApp();
  // the start and end can be typed (a crowded day makes a drag or two taps hard); they start as the chosen range
  const [startMs, setStartMs] = useState(startProp);
  const [endMs, setEndMs] = useState(endProp);
  const zone = useZoneLabel();
  const zoneName = zone.full;
  const [startText, setStartText] = useState(() => toWall(startProp, tz));
  const [endText, setEndText] = useState(() => toWall(endProp, tz));
  const [timeErr, setTimeErr] = useState<string | null>(null);
  function typed(which: 'start' | 'end', v: string) {
    if (which === 'start') setStartText(v); else setEndText(v);
    const ms = fromWall(v, tz);
    const s = which === 'start' ? ms : fromWall(startText, tz);
    const e = which === 'end' ? ms : fromWall(endText, tz);
    if (s === null || e === null) { setTimeErr(t('book.timeInvalid')); return; }
    if (s % SLOT_MS !== 0 || e % SLOT_MS !== 0) { setTimeErr(t('book.timeAlign')); return; }
    if (e <= s) { setTimeErr(t('book.timeOrder')); return; }
    setTimeErr(null); setStartMs(s); setEndMs(e);
  }
  const needsName = !!user && user.role !== 'admin' && (!user.firstName || !user.lastName);
  const { t, tp, lang } = useI18n();
  const errText = useErrorText();
  const bandLabel = useBandLabel();
  const term = useTerm();
  const [st, setSt] = useState(station);
  // what is booked on this station during the chosen time: by others (grey, "taken") and by you (marked "yours").
  // Live: the bookings list is kept current over the WebSocket.
  const { taken, mine } = useMemo(() => {
    const taken = new Set<string>();
    const mine = new Set<string>();
    for (const b of bookings) {
      if (b.station !== st) continue;
      const s = Date.parse(b.start);
      if (s >= endMs || s + SLOT_MS <= startMs) continue;
      (user && b.callsign === user.callsign ? mine : taken).add(`${b.band}|${b.mode}`);
    }
    return { taken, mine };
  }, [bookings, st, startMs, endMs, user]);
  const blockedBy = (b: string, m: string): PickState => (taken.has(`${b}|${m}`) ? 'taken' : mine.has(`${b}|${m}`) ? 'mine' : null);
  const [init] = useState(() => {
    // start from the last choice when it is free, else the first free band + mode
    const wantB = pickBands(config!.bands);
    const wantM = pickModes(config!.modes);
    if (wantB.every((b) => wantM.every((m) => !blockedBy(b, m)))) return { bands: wantB, modes: wantM };
    for (const b of [...wantB, ...config!.bands]) for (const m of [...wantM, ...config!.modes]) if (!blockedBy(b, m)) return { bands: [b], modes: [m] };
    return { bands: wantB, modes: wantM };
  });
  const [bands, setBands] = useState<string[]>(init.bands);
  const [modes, setModes] = useState<string[]>(init.modes);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const blocks = (endMs - startMs) / SLOT_MS;
  const crosses = isoDay(startMs, 'UTC') !== isoDay(endMs - 1, 'UTC');

  // a band is grey when every mode is taken on it; with modes already chosen, one that clashes is grey too (and the other way round)
  const bandState = (b: string): PickState => {
    if (config!.modes.every((m) => taken.has(`${b}|${m}`))) return 'taken';
    if (config!.modes.every((m) => blockedBy(b, m))) return 'mine';
    return null;
  };
  const modeState = (m: string): PickState => {
    if (config!.bands.every((b) => taken.has(`${b}|${m}`))) return 'taken';
    if (config!.bands.every((b) => blockedBy(b, m))) return 'mine';
    if (bands.some((b) => taken.has(`${b}|${m}`))) return 'taken';
    if (bands.some((b) => mine.has(`${b}|${m}`))) return 'mine';
    return null;
  };
  const combos = bands.length * modes.length;
  // something chosen earlier became unavailable (another operator was faster): say so instead of failing at the server
  const clashes = bands.flatMap((b) => modes.filter((m) => blockedBy(b, m)).map((m) => `${bandLabel(b, true)} ${m}`));

  const what = combos === 0 ? t('book.recapNone') : combos === 1 ? `${bandLabel(bands[0], true)} ${term(modes[0])}` : `${tp('bands.count', bands.length)} × ${tp('modes.count', modes.length)}`;
  const recap = `${st} · ${what} · ${fmtSpan(startMs, endMs, tz, zone.short)}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (timeErr) { setErr(timeErr); return; }
    if (bands.length === 0) { setErr(t('book.pickBand')); return; }
    if (modes.length === 0) { setErr(t('book.pickMode')); return; }
    if (clashes.length) { setErr(t('book.clash', { list: clashes.join(', ') })); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.book({ station: st, bands, modes, start: toIsoUtc(startMs), end: toIsoUtc(endMs), lang });
      localStorage.setItem('lastBand', bands[0]); localStorage.setItem('lastBands', JSON.stringify(bands)); localStorage.setItem('lastModes', JSON.stringify(modes)); localStorage.setItem('lastStation', st);
      savePrefs({ band: bands[0], bands, modes, station: st });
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
        {/* the two rules that cost people their evening are the first thing seen, even on a small phone */}
        {user?.role !== 'admin' && (
          <div className="rules-top" role="note">
            {cancelLocked(startMs, nowMs(), config!.cancelLockHours) && <p className="notice" role="status">{t('lock.warn', { hours: config!.cancelLockHours })}</p>}
            <details><summary>{t('book.rulesTitle')}</summary><p className="hint">{t('log.rule')}</p></details>
          </div>
        )}
        {init.bands.length * init.modes.length > 1 && <p className="notice" role="status">{t('book.remembered')}</p>}
        <div className="summary">
          <div className="utc">{fmtUtcRange(startMs, endMs)}</div>
          <div className="muted">{t('book.local', { range: fmtLocalRange(startMs, endMs, localTz) })}</div>
          <div className="muted">{tp('book.blocks', blocks)} {t('book.alwaysUtc')}</div>
          {crosses && <div className="notice">{t('book.crossesMidnight', { end: `${fmtDateTime(endMs, 'UTC')} UTC` })}</div>}
        </div>
        <div className="time-fields">
          <div className="field">
            <label htmlFor="bk-start">{t('book.startField', { zone: zoneName })}</label>
            <input id="bk-start" type="datetime-local" step={1800} value={startText} onChange={(e) => typed('start', e.target.value)} aria-invalid={!!timeErr} />
          </div>
          <div className="field">
            <label htmlFor="bk-end">{t('book.endField', { zone: zoneName })}</label>
            <input id="bk-end" type="datetime-local" step={1800} value={endText} onChange={(e) => typed('end', e.target.value)} aria-invalid={!!timeErr} />
          </div>
        </div>
        <p className="hint">{t('book.timeHint', { zone: tzMode === 'utc' ? 'UTC' : zoneName })}</p>
        {timeErr && <div className="alert error" role="alert">{timeErr}</div>}
        <div className="field">
          <label htmlFor="bk-station">{t('book.station', { callsigns: config!.callsigns.join(' / ') })}</label>
          <select id="bk-station" value={st} onChange={(e) => setSt(e.target.value)}>
            {config!.callsigns.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <BandPicker value={bands} onChange={setBands} state={bandState} />
        <ModePicker value={modes} onChange={setModes} state={modeState} />
        {combos > 1 && <p className="hint" role="status">{t('book.combos', { bands: bands.length, modes: modes.length, n: combos })}</p>}
        {clashes.length > 0 && <div className="alert error" role="alert">{t('book.clash', { list: clashes.join(', ') })}</div>}
        <p className="hint">{t('book.rule', { station: st })}</p>
        {user?.banned && <div className="alert error" role="alert">{t('err.banned')}</div>}
        {needsName && <div className="alert error" role="alert">{t('err.name_required')} <Link to="/my-slots">{t('name.go')}</Link></div>}
        <ModalActions error={err} recap={recap}>
          <button type="button" className="btn" onClick={onClose}>{t('common.giveUp')}</button>
          <button className="btn primary" disabled={busy || user?.banned || needsName || clashes.length > 0 || !!timeErr}>{busy ? t('book.booking') : t('book.confirm')}</button>
        </ModalActions>
      </form>
    </Modal>
  );
}

/** Cancel all or only some 30-minute blocks of a booking: trim either end with two time pickers, or tick single blocks. */
export function ManageDialog({ span, onClose }: { span: Span; onClose: () => void }) {
  const { bookings, removeIds, tz, tzMode, localTz, user, toast, config } = useApp();
  const { t, tp } = useI18n();
  const errText = useErrorText();
  const term = useTerm();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(15000);
  const isAdmin = user?.role === 'admin';
  // one row per 30-minute SLOT: a slot booked in several modes is one row, and cancelling it removes every mode
  const blocks = useMemo(() => {
    const bySlot = new Map<number, { key: number; ids: number[]; pairs: { band: string; mode: string }[]; s: number; e: number }>();
    for (const b of bookings) {
      if (!span.ids.includes(b.id)) continue;
      const s = Date.parse(b.start);
      const g = bySlot.get(s) ?? { key: s, ids: [], pairs: [], s, e: Date.parse(b.end) };
      g.ids.push(b.id);
      if (!g.pairs.some((p) => p.band === b.band && p.mode === b.mode)) g.pairs.push({ band: b.band, mode: b.mode });
      bySlot.set(s, g);
    }
    return [...bySlot.values()].sort((a, b) => a.s - b.s).filter((b) => isAdmin || b.e > now);
  }, [bookings, span.ids, isAdmin, now]);
  const hours = config!.cancelLockHours;
  const locked = (b: { s: number }) => !isAdmin && cancelLocked(b.s, now, hours);
  const free = blocks.filter((b) => !locked(b));
  // never pre-tick several blocks: cancelling must be a deliberate choice (a single block has no list)
  const [sel, setSel] = useState<Set<number>>(() => new Set(blocks.length === 1 && free.length === 1 ? [blocks[0].key] : []));
  const toggle = (key: number) => setSel((cur) => { const n = new Set(cur); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const isSel = (b: { key: number; s: number }) => sel.has(b.key) && !locked(b);
  const ids = free.filter((b) => sel.has(b.key)).flatMap((b) => b.ids);
  const chosen = free.filter((b) => sel.has(b.key)).length;

  // "start at" / "end at": derived from the ticked blocks (leading and trailing runs), so the pickers and the list never disagree
  const n = blocks.length;
  let lead = 0;
  while (lead < n && isSel(blocks[lead])) lead++;
  let trail = 0;
  while (lead < n && trail < n - lead && isSel(blocks[n - 1 - trail])) trail++;
  const startValue = lead < n ? blocks[lead].s : blocks[0]?.s;
  const endValue = lead < n ? blocks[n - 1 - trail].e : blocks[n - 1]?.e;
  function pickStart(v: number) {
    const i = blocks.findIndex((b) => b.s === v);
    setSel((cur) => {
      const next = new Set(cur);
      for (let k = 0; k < lead; k++) next.delete(blocks[k].key);
      for (let k = 0; k < i; k++) if (!locked(blocks[k])) next.add(blocks[k].key);
      return next;
    });
  }
  function pickEnd(v: number) {
    const i = blocks.findIndex((b) => b.e === v);
    setSel((cur) => {
      const next = new Set(cur);
      for (let k = 0; k < trail; k++) next.delete(blocks[n - 1 - k].key);
      for (let k = i + 1; k < n; k++) if (!locked(blocks[k])) next.add(blocks[k].key);
      return next;
    });
  }

  async function go() {
    setBusy(true); setErr(null);
    try {
      await api.cancel(ids); removeIds(ids);
      // everything that was booked is gone -> "cancelled"; part of it -> "shortened"
      toast(t(chosen === (span.endMs - span.startMs) / SLOT_MS ? 'toast.cancelled' : 'toast.shortened'));
      onClose();
    } catch (ex) { setErr(errText(ex)); setBusy(false); }
  }
  const suffix = useZoneLabel().full;
  const spanDay = isoDay(span.startMs, tz);
  const label = useBandLabel();
  /** One short line per block: "14 bands · 8 modes", or the band and mode itself when there is just one. */
  const summary = (pairs: { band: string; mode: string }[]) => {
    const g = groupPairs(pairs, config!.bands, config!.modes);
    if (g.length !== 1) return t('manage.combos', { n: pairs.length });
    const { bands, modes } = g[0];
    return `${bands.length === 1 ? label(bands[0]) : tp('bands.count', bands.length)} · ${modes.length === 1 ? term(modes[0]) : tp('modes.count', modes.length)}`;
  };
  const when = (ms: number) => `${fmtTime(ms, tz)}${isoDay(ms, tz) !== spanDay ? ` (${fmtDate(ms, tz)})` : ''}`;
  const list = (
    <ul className="block-picker" aria-label={t('manage.blocks')}>
      {blocks.map((b) => (
        <li key={b.key}>
          <label className={locked(b) ? 'check block-row locked' : 'check block-row'}>
            <input type="checkbox" checked={isSel(b)} disabled={locked(b)} onChange={() => toggle(b.key)} />
            <span className="block-time mono">{fmtTime(b.s, tz)}-{fmtTime(b.e, tz)}</span>
            <span className="muted block-zone">{suffix}</span>
            {isoDay(b.s, tz) !== spanDay
              ? <span className="muted block-zone">{fmtDate(b.s, tz)}</span>
              : isoDay(b.e, tz) !== spanDay && <span className="muted block-zone">({fmtDate(b.e, tz)})</span>}
            <span className="block-modes mono">{summary(b.pairs)}</span>
            {locked(b) && <span className="pill lock-pill">{t('lock.tag')}</span>}
          </label>
        </li>
      ))}
    </ul>
  );
  return (
    <Modal title={t('manage.title')} onClose={onClose}>
      <div className="summary">
        <div><b className="mono">{span.station}</b> <BandChip pairs={span.pairs} /> {span.callsign}</div>
        <div className="utc">{fmtUtcRange(span.startMs, span.endMs)}</div>
        {tzMode === 'local' && <div className="muted">{t('book.local', { range: fmtLocalRange(span.startMs, span.endMs, localTz) })}</div>}
        {span.note && <div className="note-text">{t('note.label')}: {span.note}</div>}
      </div>
      {blocks.length === 0 && <p className="hint">{t('manage.nothing')}</p>}
      {free.length < blocks.length && <div className="notice" role="status">{t('lock.rule', { hours })}</div>}
      {blocks.length > 1 && (
        <>
          <p className="hint">{t('manage.trimHint')}</p>
          <div className="time-fields">
            <div className="field">
              <label htmlFor="mg-start">{t('manage.trimStart')} ({suffix})</label>
              <select id="mg-start" value={startValue} onChange={(e) => pickStart(Number(e.target.value))}>
                {blocks.map((b) => <option key={b.key} value={b.s}>{when(b.s)}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="mg-end">{t('manage.trimEnd')} ({suffix})</label>
              <select id="mg-end" value={endValue} onChange={(e) => pickEnd(Number(e.target.value))}>
                {blocks.map((b) => <option key={b.key} value={b.e}>{when(b.e)}</option>)}
              </select>
            </div>
          </div>
          <div className="row" style={{ marginBottom: 8 }}>
            <button type="button" className="btn small" onClick={() => setSel(new Set(free.map((b) => b.key)))} disabled={!free.length}>{t('manage.all')}</button>
            <button type="button" className="btn small" onClick={() => setSel(new Set())}>{t('manage.none')}</button>
          </div>
          {blocks.length > 12
            ? <details className="help-details"><summary>{t('manage.singles')}</summary>{list}</details>
            : <><p className="hint">{t('manage.pick')}</p>{list}</>}
        </>
      )}
      <p className="hint" role="status">{tp('manage.summary', chosen, { total: blocks.length })}</p>
      <ModalActions error={err}>
        <button type="button" className="btn" onClick={onClose}>{t('manage.keep')}</button>
        <button type="button" className="btn danger" onClick={go} disabled={busy || !ids.length}>{busy ? t('manage.cancelling') : t('manage.cancel')}</button>
      </ModalActions>
    </Modal>
  );
}
