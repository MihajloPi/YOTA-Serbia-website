import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp, useNow } from '../lib/state';
import { useI18n } from '../i18n';
import { mergeSpans, layoutLanes, groupPairs, type Span } from '../lib/spans';
import { bandColor, stripeStyle } from '../lib/bands';
import { useBandLabel, useTerm } from '../lib/terms';
import { useZoneLabel } from '../lib/zone';
import { utcOffsetLabel, sameLocalDay } from '../lib/time';
import { eventBounds } from '../lib/eventWindow';
import { SLOT_MS, addDays, cancelLocked, fmtDate, fmtSpan, fmtTime, isoDay, fromIsoDay, dayStart } from '../lib/time';
import { nowMs } from '../lib/clock';

function useMedia(q: string): boolean {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mm = window.matchMedia(q);
    const f = () => setM(mm.matches);
    mm.addEventListener('change', f);
    return () => mm.removeEventListener('change', f);
  }, [q]);
  return m;
}
/** Number of day columns: wide cells keep band + mode legible, so fewer days on narrower screens. */
function useColumns(): number {
  const w1 = useMedia('(min-width: 1280px)');
  const w2 = useMedia('(min-width: 900px)');
  const w3 = useMedia('(min-width: 600px)');
  return w1 ? 4 : w2 ? 3 : w3 ? 2 : 1;
}

const GUTTER = 54;
/** Narrowest a side-by-side booking may get; crowded days become wider and the grid scrolls sideways. */
const LANE_MIN = 72;
/** A mouse/pen press becomes a drag-select only after moving this far (px). */
const DRAG_THRESHOLD = 6;

/** Up to this many band/mode pairs are drawn as one stripe each; more would be hairlines, so the block gets a "multi" fill and counts instead. */
const MAX_STRIPES = 8;
/** The "multi" fill: the first bands' colours side by side under a hatch. Tokens only (band colours, block border). */
function multiFill(bands: string[]): React.CSSProperties {
  const cols = bands.slice(0, 6);
  const grad = cols.map((b, i) => `${bandColor(b)} ${(i * 100) / cols.length}% ${((i + 1) * 100) / cols.length}%`).join(', ');
  return { background: `repeating-linear-gradient(135deg, var(--color-block-border) 0 2px, transparent 2px 9px), linear-gradient(90deg, ${grad})` };
}

export function Timeline({ station, initialDay, onBook, onManage, onDetails }: {
  station: string;
  initialDay?: string;
  onBook: (startMs: number, endMs: number) => void;
  onManage: (s: Span) => void;
  onDetails: (s: Span) => void;
}) {
  const { config, bookings, tz, user } = useApp();
  const { t, tp } = useI18n();
  const term = useTerm();
  const bandLabel = useBandLabel();
  const now = useNow(30000);
  const days = useColumns();
  const coarse = useMedia('(pointer: coarse)');
  const narrow = useMedia('(max-width: 599px)');
  const ROW = coarse || narrow ? 48 : 36;
  const startMs = Date.parse(config!.startUtc);
  let endMs = Date.parse(config!.endUtc);
  if (endMs % 60000 === 59000) endMs += 1000;
  const isAdmin = user?.role === 'admin';

  // The viewed date is a calendar date (not an instant), so switching UTC/Local keeps the same date.
  const minDay = isoDay(startMs, tz);
  const maxDay = isoDay(endMs - 1, tz);
  const clampDay = (d: string) => (d < minDay ? minDay : d > maxDay ? maxDay : d);
  const todayDay = () => isoDay(Math.min(Math.max(nowMs(), startMs), endMs - 1), tz);
  const [viewDay, setViewDay] = useState(() => initialDay ?? todayDay());
  const day = clampDay(viewDay);
  const first = fromIsoDay(day, tz);
  // Switching UTC/Local while looking at today must still show today (the date string alone would stay put and may no longer be today)
  const seen = useRef({ tz, today: false });
  if (seen.current.tz === tz) {
    const t0 = nowMs();
    seen.current.today = Array.from({ length: days }).some((_, i) => sameLocalDay(addDays(first, i, tz), t0, tz));
  }
  useEffect(() => {
    if (seen.current.tz === tz) return;
    const wasToday = seen.current.today;
    seen.current = { tz, today: wasToday };
    if (wasToday) setViewDay(todayDay());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tz]);

  const [anchor, setAnchor] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const setDragS = (v: number | null) => { dragRef.current = v; setDrag(v); };
  const [kbSlot, setKbSlot] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const jump = useRef<HTMLInputElement>(null);
  const suppressClick = useRef(false);
  const press = useRef<{ slot: number; x: number; y: number } | null>(null);
  const rowRef = useRef(ROW);
  rowRef.current = ROW;

  const clearSelection = () => { setAnchor(null); setHover(null); setDragS(null); setMsg(null); press.current = null; };
  useEffect(clearSelection, [station]);
  // the floating hint sits at the bottom of the grid: scroll so the chosen slot is never underneath it
  useEffect(() => {
    if (anchor === null || drag !== null) return;
    const box = scroller.current;
    const slot = box?.querySelector<HTMLElement>(`[data-slot="${anchor}"]`);
    const hint = document.querySelector<HTMLElement>('.tl-hint');
    if (!box || !slot || !hint) return;
    const s = slot.getBoundingClientRect(), h = hint.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (s.bottom > h.top - 6 && s.top < h.bottom) box.scrollTop += Math.min(s.bottom - (h.top - 6), Math.max(0, s.top - b.top - 48));
  }, [anchor, drag, msg]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') clearSelection(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // keep the date field in step with the view, without ever overwriting what is being typed
  useEffect(() => {
    if (jump.current && document.activeElement !== jump.current) jump.current.value = day;
  }, [day]);

  const columns = useMemo(() => {
    const cols: number[] = [];
    let d = first;
    for (let i = 0; i < days; i++) { cols.push(d); d = addDays(d, 1, tz); }
    return cols;
  }, [first, days, tz]);

  const spans = useMemo(() => mergeSpans(bookings.filter((b) => b.station === station), config!.modes, config!.bands), [bookings, station, config]);
  const busyOther = useMemo(
    () => (user ? mergeSpans(bookings.filter((b) => b.callsign === user.callsign && b.station !== station), config!.modes, config!.bands) : []),
    [bookings, station, user, config],
  );

  // Scroll the grid (never the page): to now when today is visible, else to the first booking of the day (or 07:00).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const t0 = nowMs();
    let target: number;
    const todayCol = columns.find((c) => sameLocalDay(c, t0, tz));
    if (todayCol !== undefined) target = Math.max(0, (t0 - todayCol) / SLOT_MS) - 2;
    else {
      const c = columns[0];
      const firstBooking = spans.find((s) => s.endMs > c && s.startMs < addDays(c, 1, tz));
      target = firstBooking ? (Math.max(firstBooking.startMs, c) - c) / SLOT_MS - 2 : 14;
    }
    el.scrollTop = Math.max(0, target * ROW);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station, first, ROW, days]);

  function go(n: number) {
    setViewDay(clampDay(isoDay(addDays(first, n, tz), tz)));
  }
  const slotDisabled = useCallback(
    (s: number) => s < startMs || s + SLOT_MS > endMs || (!isAdmin && s + SLOT_MS <= now),
    [startMs, endMs, isAdmin, now],
  );
  const explain = () => setMsg(t('cal.closedSlot', eventBounds(config!)));

  /** Validate a lo..hi (inclusive slot starts) range and open the booking dialog. */
  function finish(a0: number, b0: number) {
    const a = Math.min(a0, b0), b = Math.max(a0, b0) + SLOT_MS;
    setAnchor(null); setDragS(null); setHover(null);
    if (!isAdmin && (b - a) / SLOT_MS > 96) { setMsg(t('cal.tooLong')); return; }
    if (slotDisabled(a) || slotDisabled(b - SLOT_MS)) { setMsg(t('cal.unbookable')); return; }
    setMsg(null);
    onBook(a, b);
  }
  function tap(s: number) {
    setMsg(null);
    if (slotDisabled(s)) { explain(); return; }
    if (anchor === null) { setAnchor(s); setHover(s); setKbSlot(s); return; }
    finish(anchor, s);
  }

  /** The slot under a screen point, by geometry (booking blocks may cover the slot buttons). */
  const slotAt = (x: number, y: number): number | null => {
    for (const col of body.current?.querySelectorAll<HTMLElement>('.tl-col') ?? []) {
      const r = col.getBoundingClientRect();
      if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) continue;
      const i = Math.min(Math.floor((y - r.top) / rowRef.current), Number(col.dataset.count) - 1);
      return Number(col.dataset.start) + i * SLOT_MS;
    }
    return null;
  };
  // window/touch listeners are subscribed once and read the latest closures from here
  const live = useRef({ finish, tap, slotDisabled });
  live.current = { finish, tap, slotDisabled };
  const suppress = (ms: number) => { suppressClick.current = true; window.setTimeout(() => (suppressClick.current = false), ms); };

  // ---- mouse / pen drag-select (plain click still does two-tap) ----
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerType === 'touch') return;
      if (dragRef.current === null) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_THRESHOLD) return;
        setDragS(p.slot); setMsg(null);
      }
      const s = slotAt(e.clientX, e.clientY);
      if (s !== null) setHover(s);
    };
    const up = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerType === 'touch') return;
      press.current = null;
      const dragging = dragRef.current !== null;
      const s = slotAt(e.clientX, e.clientY);
      if (dragging) {
        if (s !== null && s !== p.slot) { suppress(50); live.current.finish(p.slot, s); }
        else setDragS(null); // back where it started: the click handler treats it as a tap
      } else if (s !== null && s !== p.slot && (e.target as HTMLElement).closest('.tl-col')) {
        // a click right on a slot edge that moved a pixel or two: the browser fires no click, so honour the press
        live.current.tap(p.slot);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- touch long-press drag-select: subscribed once so a re-render can never drop an active drag ----
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    let timer: number | undefined;
    let active: number | null = null;
    let start = { x: 0, y: 0 };
    const cancel = () => { window.clearTimeout(timer); timer = undefined; };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || (e.target as HTMLElement).closest('.tl-manage')) return;
      const tch = e.touches[0];
      start = { x: tch.clientX, y: tch.clientY };
      const s = slotAt(tch.clientX, tch.clientY);
      cancel();
      if (s === null || live.current.slotDisabled(s)) return;
      timer = window.setTimeout(() => { active = s; setDragS(s); setHover(s); setMsg(null); navigator.vibrate?.(15); }, 380);
    };
    const onMove = (e: TouchEvent) => {
      const tch = e.touches[0];
      if (active === null) {
        if (Math.hypot(tch.clientX - start.x, tch.clientY - start.y) > 8) cancel();
        return;
      }
      e.preventDefault(); // the user is dragging a selection, not scrolling
      const s = slotAt(tch.clientX, tch.clientY);
      if (s !== null) setHover(s);
    };
    const onEnd = (e: TouchEvent) => {
      cancel();
      if (active === null) return;
      const from = active; active = null;
      suppress(400);
      const tch = e.changedTouches[0];
      const s = slotAt(tch.clientX, tch.clientY);
      if (s !== null && s !== from) live.current.finish(from, s); else { setDragS(null); setAnchor(from); setHover(from); }
    };
    const onCancel = () => { cancel(); active = null; setDragS(null); };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onCancel);
    return () => {
      cancel();
      el.removeEventListener('touchstart', onStart); el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd); el.removeEventListener('touchcancel', onCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- keyboard: one tab stop, arrow keys move between slots ----
  const lastCol = columns[columns.length - 1];
  const gridEnd = addDays(lastCol, 1, tz);
  const defaultSlot = useMemo(() => {
    const nowSlot = Math.floor(now / SLOT_MS) * SLOT_MS;
    if (nowSlot >= first && nowSlot < gridEnd && !slotDisabled(nowSlot)) return nowSlot;
    for (let s = first; s < gridEnd; s += SLOT_MS) if (!slotDisabled(s)) return s;
    return first;
  }, [now, first, gridEnd, slotDisabled]);
  const tabSlot = kbSlot !== null && kbSlot >= first && kbSlot < gridEnd ? kbSlot : defaultSlot;

  /** Focus a slot and bring it into view by scrolling only the grid container. */
  function focusSlot(s: number) {
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>(`[data-slot="${s}"]`);
    if (!box || !el) return;
    el.focus({ preventScroll: true });
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect(), head = 44;
    if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
  }
  function onSlotKey(e: React.KeyboardEvent, s: number) {
    const dayStep = (n: number) => addDays(dayStart(s, tz), n, tz) + (s - dayStart(s, tz));
    const map: Record<string, number> = {
      ArrowDown: s + SLOT_MS, ArrowUp: s - SLOT_MS, ArrowRight: dayStep(1), ArrowLeft: dayStep(-1),
      PageDown: s + 2 * SLOT_MS * 6, PageUp: s - 2 * SLOT_MS * 6,
      Home: dayStart(s, tz), End: addDays(dayStart(s, tz), 1, tz) - SLOT_MS,
    };
    const next = map[e.key];
    if (next === undefined) return;
    e.preventDefault();
    if (next < first || next >= gridEnd || next < startMs || next >= endMs) return;
    setKbSlot(next); setHover(next);
    requestAnimationFrame(() => focusSlot(next));
  }

  const selFrom = drag ?? anchor;
  const selLo = selFrom !== null ? Math.min(selFrom, hover ?? selFrom) : null;
  const selHi = selFrom !== null ? Math.max(selFrom, hover ?? selFrom) : null;
  const title = days === 1 ? fmtDate(first, tz) : `${fmtDate(first, tz)} - ${fmtDate(lastCol, tz)}`;
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const zone = useZoneLabel();
  const tzLabel = zone.short;

  /** Start of a booking: this slot's start. Second tap: the booking ENDS when this slot ends (09:00 slot -> 09:30). No raw timestamps. */
  const slotLabel = (s: number) => {
    const asEnd = anchor !== null && s >= anchor;
    const at = asEnd ? s + SLOT_MS : s;
    return `${asEnd ? t('cal.endAt') : t('cal.startAt')} ${fmtDate(at, tz)} ${fmtTime(at, tz)} ${zone.full}`;
  };
  const perColumn = columns.map((c) => {
    const cEnd = addDays(c, 1, tz);
    const clip = <T extends Span>(list: T[]) => list.filter((s) => s.endMs > c && s.startMs < cEnd)
      .map((s) => ({ ...s, startMs: Math.max(s.startMs, c), endMs: Math.min(s.endMs, cEnd), orig: s }));
    const laid = layoutLanes(clip(spans));
    return { c, cEnd, laid, busy: clip(busyOther), width: LANE_MIN * Math.max(1, ...laid.map((l) => l.lanes)) };
  });
  const template = `${GUTTER}px ${perColumn.map((p) => `minmax(${p.width}px, 1fr)`).join(' ')}`;
  const minWidth = GUTTER + perColumn.reduce((n, p) => n + p.width, 0);

  return (
    <section aria-label={t('cal.sectionFor', { station })} id="calendar-grid">
      <div className="cal-toolbar">
        <button className="btn small" onClick={() => go(-days)} disabled={day <= minDay}>{'←'} {t('cal.prev')}</button>
        <button className="btn small" onClick={() => setViewDay(todayDay())}>{t('cal.today')}</button>
        <button className="btn small" onClick={() => go(days)} disabled={isoDay(lastCol, tz) >= maxDay}>{t('cal.next')} {'→'}</button>
        <strong aria-live="polite">{title}</strong>
        <span className="grow" />
        <label className="sr-only" htmlFor="jump">{t('cal.jump')}</label>
        <input id="jump" ref={jump} type="date" className="date-input" defaultValue={day} min={minDay} max={maxDay}
          onChange={(e) => { const v = e.target.value; if (/^20\d\d-\d\d-\d\d$/.test(v)) setViewDay(clampDay(v)); }}
          onBlur={(e) => { e.target.value = day; }} />
      </div>
      <details className="help-details"><summary>{t('cal.helpTitle')}</summary><p>{t('cal.help')}</p></details>
      {/* fixed height: nothing here may ever move the grid between a press and its release (or between two taps) */}
      <div className="cal-status">
        <span>{t('cal.helpShort')}</span>
      </div>
      <div className={`tl${selFrom !== null ? ' selecting' : ''}`} style={{ ['--row' as string]: `${ROW}px` }}>
        {/* hints and errors sit on the grid itself, so they are on screen whenever the grid is */}
        {(selFrom !== null || msg) && (
          <div className="tl-hint" role="status">
            {selFrom !== null && (
              <>
                <span>
                  {coarse ? t('cal.helpAnchorTouch') : t('cal.helpAnchor')}{' '}
                  <b>{fmtSpan(selLo!, selHi! + SLOT_MS, tz, zone.full)}</b>
                </span>
                <button type="button" className="btn small" onClick={clearSelection}>{t('cal.clearSel')}</button>
              </>
            )}
            {msg && <span className="status-msg" role="alert">{msg}</span>}
          </div>
        )}
        <div className="tl-scroll" ref={scroller} tabIndex={-1}>
          <div className="tl-head" style={{ gridTemplateColumns: template, minWidth }}>
            <div className="tl-corner" title={zone.full}>{tz === 'UTC' ? 'UTC' : utcOffsetLabel(tz, now)}</div>
            {perColumn.map(({ c, cEnd }) => <div key={c} className={sameLocalDay(c, now, tz) ? 'today' : ''}>{fmtDate(c, tz)}</div>)}
          </div>
          <div className="tl-body" ref={body} style={{ gridTemplateColumns: template, minWidth }}
            onContextMenu={(e) => { if (coarse) e.preventDefault(); }}
            onPointerDown={(e) => {
              if (e.pointerType === 'touch' || e.button !== 0 || (e.target as HTMLElement).closest('.tl-manage')) return;
              const s = slotAt(e.clientX, e.clientY);
              if (s !== null && !slotDisabled(s)) { press.current = { slot: s, x: e.clientX, y: e.clientY }; setKbSlot(s); }
            }}>
            <div className="tl-gutter" aria-hidden="true">
              {hours.map((h) => <span key={h} style={{ top: h * 2 * ROW }}>{fmtTime(first + h * 2 * SLOT_MS, tz)}</span>)}
            </div>
            {perColumn.map(({ c, cEnd, laid, busy }) => {
              const count = Math.round((cEnd - c) / SLOT_MS);
              return (
                <div className="tl-col" key={c} role="group" aria-label={fmtDate(c, tz)} data-start={c} data-count={count}>
                  {Array.from({ length: count }, (_, i) => {
                    const s = c + i * SLOT_MS;
                    const dis = slotDisabled(s);
                    const inSel = selLo !== null && selHi !== null && s >= selLo && s <= selHi;
                    return (
                      <button key={s} type="button" data-slot={s}
                        className={`tl-slot${i % 2 === 0 ? ' hour' : ''}${inSel ? ' sel' : ''}${anchor === s ? ' anchor' : ''}${dis ? ' off' : ''}`}
                        style={{ top: i * ROW }}
                        aria-disabled={dis || undefined}
                        tabIndex={s === tabSlot ? 0 : -1}
                        aria-label={slotLabel(s)}
                        onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } tap(s); }}
                        onPointerEnter={() => setHover(s)}
                        onFocus={() => setHover(s)}
                        onKeyDown={(e) => onSlotKey(e, s)} />
                    );
                  })}
                  {busy.map((l) => (
                    <div key={`busy-${l.key}${c}`} className="tl-busy" aria-hidden="true"
                      style={{ top: ((l.startMs - c) / SLOT_MS) * ROW, height: ((l.endMs - l.startMs) / SLOT_MS) * ROW }}>
                      <span>{t('cal.busyOn', { station: l.station })}</span>
                    </div>
                  ))}
                  {laid.map((l) => {
                    const own = !!user && l.callsign === user.callsign;
                    const rows = (l.endMs - l.startMs) / SLOT_MS;
                    const style = {
                      ['--chip' as string]: bandColor(l.band),
                      top: ((l.startMs - c) / SLOT_MS) * ROW + 1,
                      height: rows * ROW - 2,
                      left: `calc(${(l.lane / l.lanes) * 100}% + 1px)`,
                      width: `calc(${100 / l.lanes}% - 2px)`,
                    };
                    const groups = groupPairs(l.pairs, config!.bands, config!.modes);
                    const many = l.pairs.length > MAX_STRIPES;
                    const what = groups.map((g) => `${g.bands.map((b) => bandLabel(b)).join(' + ')} ${g.modes.map(term).join(' + ')}`).join('; ');
                    const locked = own && !isAdmin && cancelLocked(l.orig.endMs - SLOT_MS, nowMs(), config!.cancelLockHours);
                    const label = `${l.callsign} ${what}, ${fmtSpan(l.orig.startMs, l.orig.endMs, tz, zone.full)}${own ? `, ${t('cal.yours')}` : ''}${l.note ? `, ${t('note.label')}: ${l.note}` : ''}`;
                    return (
                      <div key={l.key + c} className={`tl-block${own ? ' own' : ''}${rows === 1 ? ' short' : ''}${l.pairs.length > 1 ? ' multi' : ''}`} style={style} role="group" aria-label={label}>
                        <div className="tl-stripes" aria-hidden="true">
                          {many ? <i className="tl-multi" style={multiFill(l.bands)} /> : l.pairs.map((p) => <i key={`${p.band}-${p.mode}`} style={stripeStyle(p.band, p.mode)} />)}
                        </div>
                        <button type="button" className="tl-hit" aria-label={t('cal.detailsFor', { label })} title={label}
                          onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } onDetails(l.orig); }} />
                        <div className="tl-label">
                          <b className="bm">{many
                            ? <span className="bmode">{groups.length === 1 ? `${tp('bands.count', l.bands.length)} · ${tp('modes.count', l.modes.length)}` : t('cal.combosCount', { n: l.pairs.length })}</span>
                            : groups.map((g, gi) => (
                              <span key={g.bands.join('+')} className="bgroup">
                                {gi > 0 && <span className="msep" aria-hidden="true">{' / '}</span>}
                                <span>{g.bands.length > 2 ? `${g.bands.slice(0, 2).map(term).join('+')} +${g.bands.length - 2}` : g.bands.map(term).join('+')}</span>{' '}
                                {g.modes.length > 3
                                  ? <span className="bmode">{tp('modes.count', g.modes.length)}</span>
                                  : g.modes.map((m, i) => <span key={m} className="bmode">{i > 0 && <span className="msep" aria-hidden="true">{' · '}</span>}{term(m)}</span>)}
                              </span>
                            ))}</b>
                          <span className="cs">{l.note && <span className="tl-note-mark" aria-hidden="true">{'✎ '}</span>}{l.callsign}</span>
                          {l.note && rows > 2 && <span className="nt">{l.note}</span>}
                        </div>
                        {locked && <span className="tl-lock" role="img" aria-label={t('lock.locked')} title={t('lock.locked')}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7zm1.5 0h3V5a1.5 1.5 0 0 0-3 0z" fill="currentColor" /></svg></span>}
                        {own && !locked && (
                          <button type="button" className="tl-manage" aria-label={`${t('cal.manage')}: ${label}`} title={t('cal.manage')} onClick={() => onManage(l.orig)}>
                            <span aria-hidden="true">{'⚙'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {sameLocalDay(c, now, tz) && <div className="tl-now" style={{ top: Math.min(Math.max(0, (now - c) / SLOT_MS), (cEnd - c) / SLOT_MS) * ROW }} aria-hidden="true" />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
