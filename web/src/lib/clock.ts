/**
 * The page's idea of "now" is the SERVER's clock: the offset to the device clock is measured once from /api/config
 * (server `now`, midpoint of the request). Every "now" in the UI (header clock, today line, past-slot greying, the
 * under-12-hour warning) uses nowMs(); a device clock that is far off must not change what is bookable.
 */
let offset = 0;
export const SKEW_WARN_MS = 2 * 60_000;
export const nowMs = (): number => Date.now() + offset;
export const clockOffsetMs = (): number => offset;
/** Returns the measured offset (server minus device) in ms. */
export function syncServerTime(serverIso: string, sentAt: number, receivedAt: number): number {
  const s = Date.parse(serverIso);
  if (Number.isFinite(s)) offset = Math.round(s - (sentAt + receivedAt) / 2);
  return offset;
}
export const skewTooBig = (ms: number): boolean => Math.abs(ms) > SKEW_WARN_MS;
export function resetClock(): void { offset = 0; }
