import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type Booking, type EventConfig, type User } from './api';
import { browserTz, zoneFor, type TzMode } from './time';

interface AppState {
  config: EventConfig | null;
  user: User | null;
  setUser: (u: User | null) => void;
  bookings: Booking[];
  addBookings: (b: Booking[]) => void;
  removeIds: (ids: number[]) => void;
  connected: boolean;
  tzMode: TzMode;
  setTzMode: (m: TzMode) => void;
  tz: string;
  localTz: string;
  ready: boolean;
  error: string | null;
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
  const [tzMode, setTzModeState] = useState<TzMode>(() => (localStorage.getItem('tzMode') === 'local' ? 'local' : 'utc'));
  const localTz = useMemo(() => browserTz(), []);
  const alive = useRef(true);

  const setTzMode = useCallback((m: TzMode) => { localStorage.setItem('tzMode', m); setTzModeState(m); }, []);

  const reload = useCallback(async () => {
    try {
      setBookings((await api.bookings()).bookings);
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [c, m] = await Promise.all([api.config(), api.me()]);
        setConfig(c); setUser(m.user);
        await reload();
      } catch (e) { setError((e as Error).message); }
      setReady(true);
    })();
  }, [reload]);

  // Live updates over WebSocket with auto-reconnect.
  useEffect(() => {
    alive.current = true;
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
        } catch { /* ignore */ }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!alive.current) return;
        timer = window.setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      };
    };
    connect();
    return () => { alive.current = false; window.clearTimeout(timer); ws?.close(); };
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

  const value: AppState = {
    config, user, setUser, bookings, addBookings, removeIds, connected,
    tzMode, setTzMode, tz: zoneFor(tzMode, localTz), localTz, ready, error,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Ticks every `ms` so "now" displays stay current. */
export function useNow(ms = 30000): number {
  const [n, setN] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setN(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return n;
}
