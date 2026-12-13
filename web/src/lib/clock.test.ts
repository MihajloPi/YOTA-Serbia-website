import { afterEach, describe, expect, it } from 'vitest';
import { clockOffsetMs, nowMs, resetClock, skewTooBig, syncServerTime } from './clock';

afterEach(resetClock);
describe('server clock offset', () => {
  it('measures the offset from the midpoint of the request', () => {
    const off = syncServerTime('2026-12-10T12:00:10.000Z', Date.parse('2026-12-10T12:00:00Z'), Date.parse('2026-12-10T12:00:02Z'));
    expect(off).toBe(9000);
    expect(clockOffsetMs()).toBe(9000);
    expect(Math.abs(nowMs() - (Date.now() + 9000))).toBeLessThan(50);
  });
  it('ignores a garbage server time and warns only above 2 minutes', () => {
    syncServerTime('nope', 0, 0);
    expect(clockOffsetMs()).toBe(0);
    expect(skewTooBig(119_000)).toBe(false);
    expect(skewTooBig(-121_000)).toBe(true);
  });
});
