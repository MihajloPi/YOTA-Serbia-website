import { useCallback, useEffect, useState } from 'react';

/** Whole seconds left until `until` (epoch ms); 0 when idle. Re-renders every 500 ms while counting. */
export function useCountdown(): { secs: number; start: (seconds: number) => void; clear: () => void } {
  const [until, setUntil] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!until) return;
    const i = setInterval(() => {
      tick((n) => n + 1);
      if (Date.now() >= until) setUntil(0);
    }, 500);
    return () => clearInterval(i);
  }, [until]);
  const start = useCallback((s: number) => setUntil(Date.now() + s * 1000), []);
  const clear = useCallback(() => setUntil(0), []);
  return { secs: until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0, start, clear };
}
