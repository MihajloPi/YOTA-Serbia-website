import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AUTH_LOST, api, type Booking, type EventConfig, type User } from './api';
import { browserTz, zoneFor, type TzMode } from './time';
import { readPrefs, savePrefs } from './prefs';
import { nowMs, syncServerTime } from './clock';

interface AppState {
  config: EventConfig | null;
  user: User | null;
  setUser: (u: User | null) => void;
  bookings: Booking[];
  addBookings: (b: Booking[]) => void;
  removeIds: (ids: number[]) => void;
  /** Remove ids and insert-or-replace bookings (admin edits, notes). */
  updateBookings: (removedIds: number[], b: Booking[]) => void;
  /** Short success message at the bottom of the screen. */
  toast: (message: string) => void;
  connected: boolean;
  tzMode: TzMode;
  setTzMode: (m: TzMode) => void;
  tz: string;
  localTz: string;
  ready: boolean;
  error: string | null;
  /** server clock minus device clock, ms (0 until /api/config answered) */
  skewMs: number;
}

const Ctx = createContext<AppState | null>(null);
export function useApp(): AppState {
  const c = useContext(Ctx);
  if (!c) throw new Error('AppProvider missing');
  return c;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<EventConfig | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [connected, setConnected] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skewMs, setSkewMs] = useState(0);
  const [tzMode, setTzModeState] = useState<TzMode>(() => ((readPrefs().tz ?? localStorage.getItem('tzMode')) === 'local' ? 'local' : 'utc'));
  const localTz = useMemo(() => browserTz(), []);
  const [toastText, setToastText] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  const toast = useCallback((m: string) => {
    window.clearTimeout(toastTimer.current);
    setToastText(m);
    toastTimer.current = window.setTimeout(() => setToastText(''), 4000);
  }, []);
  const nav = useNavigate();
  const loc = useLocation();
  const userRef = useRef<User | null>(null);
  userRef.current = user;

  const setTzMode = useCallback((m: TzMode) => { localStorage.setItem('tzMode', m); savePrefs({ tz: m }); setTzModeState(m); }, []);

  const reload = useCallback(async () => {
    try {
      setBookings((await api.bookings()).bookings);
      setError(null);
    } catch (e) { setError('load'); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const sent = Date.now();
        const [c, m] = await Promise.all([api.config(), api.me()]);
        setSkewMs(syncServerTime(c.now, sent, Date.now()));
        setConfig(c); setUser(m.user);
        await reload();
      } catch (e) { setError('load'); }
      setReady(true);
    })();
  }, [reload]);

  // A revoked/expired session sends the user to the login page.
  const lost = useCallback(() => {
    if (!userRef.current) return;
    userRef.current = null;
    nav('/login?expired=1');
    setUser(null);
  }, [nav]);
  const checkSession = useCallback(() => {
    if (userRef.current) void api.me().then((m) => { if (!m.user) lost(); }).catch(() => undefined);
  }, [lost]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') checkSession(); };
    window.addEventListener(AUTH_LOST, lost);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.removeEventListener(AUTH_LOST, lost); document.removeEventListener('visibilitychange', onVisible); };
  }, [lost, checkSession]);
  useEffect(checkSession, [loc.pathname, checkSession]);

  // Live updates over WebSocket with auto-reconnect.
  useEffect(() => {
    // per effect instance: a socket closed by cleanup must never reconnect (one socket per tab)
    let stopped = false;
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let delay = 1000;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/api/live`);
      ws.onopen = () => { setConnected(true); delay = 1000; void reload(); };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.type === 'booking.created') addBookings(m.bookings);
          else if (m.type === 'booking.deleted') removeIds(m.ids);
          else if (m.type === 'booking.updated') updateBookings(m.removedIds, m.bookings);
        } catch { /* ignore */ }
      };
      ws.onclose = () => {
        setConnected(false);
        if (stopped) return;
        timer = window.setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      };
    };
    connect();
    return () => { stopped = true; window.clearTimeout(timer); ws?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addBookings(b: Booking[]) {
    setBookings((cur) => {
      const have = new Set(cur.map((x) => x.id));
      const add = b.filter((x) => !have.has(x.id));
      return add.length ? [...cur, ...add] : cur;
    });
  }
  function removeIds(ids: number[]) {
    const s = new Set(ids);
    setBookings((cur) => (cur.some((x) => s.has(x.id)) ? cur.filter((x) => !s.has(x.id)) : cur));
  }

  function updateBookings(removedIds: number[], b: Booking[]) {
    const gone = new Set([...removedIds, ...b.map((x) => x.id)]);
    setBookings((cur) => [...cur.filter((x) => !gone.has(x.id)), ...b]);
  }

  const value: AppState = {
    config, user, setUser, bookings, addBookings, removeIds, updateBookings, toast, connected,
    tzMode, setTzMode, tz: zoneFor(tzMode, localTz), localTz, ready, error, skewMs,
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">{toastText && <div className="toast">{toastText}</div>}</div>
    </Ctx.Provider>
  );
}

/** Ticks every `ms` so "now" displays stay current. */
export function useNow(ms = 30000): number {
  const [n, setN] = useState(() => nowMs());
  useEffect(() => { const i = setInterval(() => setN(nowMs()), ms); return () => clearInterval(i); }, [ms]);
  return n;
}
