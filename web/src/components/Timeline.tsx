import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp, useNow } from '../lib/state';
import { mergeSpans, layoutLanes, type Span } from '../lib/spans';
import { chipStyle } from '../lib/bands';
import { SLOT_MS, addDays, dayStart, fmtDate, fmtTime, isoDay, fromIsoDay, toIsoUtc } from '../lib/time';

const ROW = 24;

function useColumns(): number {
  const q = '(min-width: 900px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setWide(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return wide ? 7 : 1;
}

export function Timeline({ station, onBook, onCancel }: {
  station: string;
  onBook: (startMs: number, endMs: number) => void;
  onCancel: (s: Span) => void;
}) {
  const { config, bookings, tz, user } = useApp();
  const now = useNow(30000);
  const days = useColumns();
  const startMs = Date.parse(config!.startUtc);
  let endMs = Date.parse(config!.endUtc);
  if (endMs % 60000 === 59000) endMs += 1000;
  const isAdmin = user?.role === 'admin';

  const [focus, setFocus] = useState(() => Math.min(Math.max(Date.now(), startMs), endMs - 1));
  const first = dayStart(focus, tz);
  const minFirst = dayStart(startMs, tz);
  const maxFirst = dayStart(endMs - 1, tz);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // reset selection when switching station
  useEffect(() => { setAnchor(null); setHover(null); setMsg(null); }, [station]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setAnchor(null); setMsg(null); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // scroll to current time on mount / station change
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const t = Math.min(Math.max(Date.now(), startMs), endMs);
    const rows = ((t - dayStart(t, tz)) / SLOT_MS) - 3;
    el.scrollTop = Math.max(0, rows * ROW);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station]);

  const columns = useMemo(() => {
    const cols: number[] = [];
    let d = first;
    for (let i = 0; i < days; i++) { cols.push(d); d = addDays(d, 1, tz); }
    return cols;
  }, [first, days, tz]);

  const spans = useMemo(() => mergeSpans(bookings.filter((b) => b.station === station)), [bookings, station]);

  function go(n: number) {
    const next = addDays(first, n, tz);
    setFocus(Math.min(Math.max(next, minFirst), maxFirst));
  }
  function slotDisabled(s: number) {
    return s < startMs || s + SLOT_MS > endMs || (!isAdmin && s + SLOT_MS <= now);
  }
  function pick(s: number) {
    setMsg(null);
    if (anchor === null) { setAnchor(s); return; }
    const a = Math.min(anchor, s), b = Math.max(anchor, s) + SLOT_MS;
    if ((b - a) / SLOT_MS > 96) { setMsg('That range is longer than 48 hours. Pick a shorter one.'); setAnchor(null); return; }
    // all slots in the range must be bookable (not outside window)
    if (slotDisabled(a) || slotDisabled(b - SLOT_MS)) { setMsg('That range includes times that cannot be booked.'); setAnchor(null); return; }
    setAnchor(null); setHover(null);
    onBook(a, b);
  }
  const selLo = anchor !== null ? Math.min(anchor, hover ?? anchor) : null;
  const selHi = anchor !== null ? Math.max(anchor, hover ?? anchor) : null;

  const lastDay = columns[columns.length - 1];
  const title = days === 1 ? fmtDate(first, tz) : `${fmtDate(first, tz)} - ${fmtDate(lastDay, tz)}`;
  const hours = Array.from({ length: 24 }, (_, h) => h);

  return (
    <section aria-label={`Calendar for ${station}`}>
      <div className="cal-toolbar">
        <button className="btn small" onClick={() => go(-days)} disabled={first <= minFirst} aria-label="Previous">&larr; Prev</button>
        <button className="btn small" onClick={() => setFocus(Math.min(Math.max(Date.now(), startMs), endMs - 1))}>Today</button>
        <button className="btn small" onClick={() => go(days)} disabled={lastDay >= maxFirst} aria-label="Next">Next &rarr;</button>
        <strong aria-live="polite">{title}</strong>
        <span className="grow" />
        <label className="sr-only" htmlFor="jump">Jump to date</label>
        <input id="jump" type="date" style={{ width: 'auto', minHeight: 36 }} value={isoDay(first, tz)}
          min={isoDay(startMs, 'UTC')} max={isoDay(endMs - 1, 'UTC')}
          onChange={(e) => e.target.value && setFocus(fromIsoDay(e.target.value, tz) + 12 * 3600 * 1000)} />
      </div>
      <p className="help" role="status">
        {anchor === null
          ? <>Tap a time to <b>start</b> a booking, then tap the <b>end</b> slot. Outlined blocks are yours; tap one to cancel.</>
          : <>Start set. Tap the last 30-minute slot you want, or press Esc to cancel.</>}
        {msg && <span className="alert error" style={{ display: 'block' }} role="alert">{msg}</span>}
      </p>
      <div className="tl" style={{ ['--row' as string]: `${ROW}px`, ['--days' as string]: days }}>
        <div className="tl-scroll" ref={scroller}>
          <div className="tl-head">
            <div />
            {columns.map((c) => <div key={c} className={now >= c && now < addDays(c, 1, tz) ? 'today' : ''}>{fmtDate(c, tz)}</div>)}
          </div>
          <div className="tl-body">
            <div className="tl-gutter" aria-hidden="true">
              {hours.map((h) => <span key={h} style={{ top: h * 2 * ROW + 1 }}>{fmtTime(first + h * 2 * SLOT_MS, tz)}</span>)}
            </div>
            {columns.map((c) => {
              const cEnd = addDays(c, 1, tz);
              const clipped = spans
                .filter((s) => s.endMs > c && s.startMs < cEnd)
                .map((s) => ({ ...s, startMs: Math.max(s.startMs, c), endMs: Math.min(s.endMs, cEnd), orig: s }));
              const laid = layoutLanes(clipped);
              return (
                <div className="tl-col" key={c} role="group" aria-label={fmtDate(c, tz)}>
                  {Array.from({ length: 48 }, (_, i) => {
                    const s = c + i * SLOT_MS;
                    const dis = slotDisabled(s);
                    const inSel = selLo !== null && selHi !== null && s >= selLo && s <= selHi;
                    return (
                      <button key={i} type="button"
                        className={`tl-slot${i % 2 === 0 ? ' hour' : ''}${inSel ? ' sel' : ''}${anchor === s ? ' anchor' : ''}`}
                        style={{ top: i * ROW }}
                        disabled={dis}
                        aria-label={`${anchor === null ? 'Start booking at' : 'End booking at'} ${fmtDate(s, tz)} ${fmtTime(s, tz)} ${tz === 'UTC' ? 'UTC' : 'local'}, ${toIsoUtc(s)}`}
                        onClick={() => pick(s)}
                        onMouseEnter={() => setHover(s)}
                        onFocus={() => setHover(s)} />
                    );
                  })}
                  {laid.map((l) => {
                    const own = !!user && l.callsign === user.callsign;
                    const style = {
                      ...chipStyle(l.band),
                      top: ((l.startMs - c) / SLOT_MS) * ROW + 1,
                      height: ((l.endMs - l.startMs) / SLOT_MS) * ROW - 2,
                      left: `calc(${(l.lane / l.lanes) * 100}% + 1px)`,
                      width: `calc(${100 / l.lanes}% - 2px)`,
                    };
                    const label = `${l.callsign} ${l.band} ${l.mode}, ${fmtTime(l.orig.startMs, tz)} to ${fmtTime(l.orig.endMs, tz)}${own ? ', yours, activate to cancel' : ''}`;
                    return own ? (
                      <button key={l.key + c} type="button" className="tl-block own" style={style} aria-label={label} onClick={() => onCancel(l.orig)}>
                        {l.callsign}<small>{l.band} {l.mode}</small>
                      </button>
                    ) : (
                      <div key={l.key + c} className="tl-block" style={style} role="img" aria-label={label}>
                        {l.callsign}<small>{l.band} {l.mode}</small>
                      </div>
                    );
                  })}
                  {now >= c && now < cEnd && <div className="tl-now" style={{ top: ((now - c) / SLOT_MS) * ROW }} aria-hidden="true" />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
